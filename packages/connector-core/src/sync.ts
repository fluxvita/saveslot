// Syncing a subscription: the records of its source table that changed after its position go into
// its target table in the service, by source key, through the subscription's own connection.
// A record deleted at the source revokes its row at the version the last sync wrote, or, when
// someone other than a sync changed the row, at the version before that change: a row the user
// changed becomes an item for the user rather than disappearing (03-data-model «Writing by external key»).
// A record deleted and made again before a sync revokes the deleted one's row. The position moves
// on only after the service took a batch; a batch sent again carries the same idempotency key and
// is applied once.
//
// A record the service refuses (a value it does not take, a key it will not give) is set aside
// with the service's reason, where the host sees it (`skipped`), and the others go on: a write
// succeeds or fails as a whole, so one such record would otherwise hold back every later change
// of the table. It is sent again when the source changes it. An error that is not a record's (the
// service down, the connection refused, the target table gone) stops the sync instead, which
// keeps its position and is tried again.

import {
  type Context,
  CoreError,
  canonical,
  isObject,
  ownValue,
  type TableDocument,
} from "./model.ts";
import { digest, newId } from "./seal.ts";

/** Records in one write to the service. */
const BATCH = 100;

export interface SaveslotEndpoint {
  /** The service's base URL, e.g. `https://saveslot.example.com/`. */
  readonly baseUrl: string;
  readonly fetch?: typeof fetch;
}

export interface Subscription {
  id: string;
  account: string;
  source_account_id: string;
  source_slot: string;
  source_table: string;
  fields: string[];
  target_slot: string;
  target_table: string;
  kernel_token: string;
  /** The subscription's connection to the service: what its own writes are by. */
  kernel_connection: string | null;
  position: string;
}

/** The field a target table names its source account by: part of its source key. */
export const ORIGIN_FIELD = "origin";

/** Calls the service with a subscription's connection. */
export async function callService(
  endpoint: SaveslotEndpoint,
  token: string,
  method: "GET" | "POST",
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<Record<string, unknown>> {
  const url = new URL(
    path,
    endpoint.baseUrl.endsWith("/") ? endpoint.baseUrl : `${endpoint.baseUrl}/`,
  );
  const response = await (endpoint.fetch ?? fetch)(url, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/json",
      "x-task-id": "connector-core",
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(30_000),
  });
  const parsed: unknown = await response.json().catch(() => undefined);
  if (!response.ok || !isObject(parsed)) {
    const error = isObject(parsed) && isObject(parsed["error"]) ? parsed["error"] : {};
    throw new CoreError(
      response.status === 401 ? 401 : 502,
      typeof error["code"] === "string" ? error["code"] : "bad_reply",
      `${method} ${url.pathname}: ${typeof error["message"] === "string" ? error["message"] : response.status}`,
      { upstream_status: response.status, upstream: error },
    );
  }
  return parsed;
}

/**
 * The target table a subscription writes: the chosen fields, the source key and the origin. A
 * slot's schema has no labels (the service refuses the key), so the connector's are left out.
 */
export function targetTable(
  source: TableDocument,
  fields: readonly string[],
  name: string,
  labels: { readonly table?: string; readonly fields?: Readonly<Record<string, string>> } = {},
): Record<string, unknown> {
  const keep = new Set([...source.external_key, ...fields]);
  const chosen = source.fields
    .filter((f) => keep.has(f.name))
    .map(({ labels: _, ...f }) => {
      const label = labels.fields && ownValue(labels.fields, f.name);
      return label ? { ...f, description: label } : f;
    });
  const time =
    source.time.type === "event" && source.time.field !== undefined && keep.has(source.time.field)
      ? source.time
      : { type: "none" };
  return {
    name,
    kind: "base",
    description: labels.table ?? source.description ?? name,
    time,
    fields: [
      {
        name: ORIGIN_FIELD,
        type: "text",
        required: true,
        description: labels.fields?.[ORIGIN_FIELD] ?? "The source account the record comes from",
      },
      ...chosen,
    ],
    external_key: [ORIGIN_FIELD, ...source.external_key],
  };
}

/** Creates the target table in the slot when it is not there; one already there must have the same source key. */
export async function ensureTargetTable(
  endpoint: SaveslotEndpoint,
  token: string,
  slot: string,
  table: Record<string, unknown>,
): Promise<void> {
  const current = await callService(
    endpoint,
    token,
    "GET",
    `v1/slots/${encodeURIComponent(slot)}/schema`,
  );
  const document = current["document"];
  if (!isObject(document) || !Array.isArray(document["tables"])) {
    throw new CoreError(502, "bad_reply", "the slot's schema is not readable");
  }
  const name = String(table["name"]).toLowerCase();
  const existing = document["tables"].find(
    (t) => isObject(t) && String(t["name"]).toLowerCase() === name,
  );
  if (isObject(existing)) {
    const key = Array.isArray(existing["external_key"]) ? existing["external_key"].map(String) : [];
    const want = (table["external_key"] as string[]).map(String);
    if (key.join(",") !== want.join(",")) {
      throw new CoreError(
        409,
        "conflict",
        `the slot already has a table ${String(table["name"])} with another source key`,
        {
          reason: "target_table",
        },
      );
    }
    return;
  }
  const receipt = await callService(endpoint, token, "POST", "v1/drafts", {
    document: {
      slot,
      base_version: current["sv"],
      timezone: document["timezone"],
      tables: [table],
    },
  });
  if (receipt["outcome"] !== "applied") {
    throw new CoreError(409, "conflict", "adding the table waits for the user's confirmation", {
      reason: "schema_pending",
    });
  }
}

/** What one run of a sync did: records sent and taken, records the service refused. */
export interface SyncResult {
  readonly sent: number;
  readonly skipped: number;
}

/** Error codes of the service that name something wrong with a record, not with the sync. */
const RECORD_ERRORS = new Set(["validation_failed", "invalid_argument", "revoked", "too_large"]);

/**
 * The ops a refused write blames, when the refusal is a record's: their indexes (empty when it
 * names none). Undefined when it is not a record's: the sync stops and is tried again.
 */
export function blamedOps(err: unknown, count: number): Set<number> | undefined {
  if (!(err instanceof CoreError)) return undefined;
  const status = err.extra["upstream_status"];
  if (typeof status !== "number" || status < 400 || status > 499) return undefined;
  const upstream = isObject(err.extra["upstream"]) ? err.extra["upstream"] : {};
  if (!RECORD_ERRORS.has(err.code)) return undefined;
  // Not a record's: the key was the request's, and every record would be refused alike.
  if (upstream["reason"] === "idempotency_key_reuse") return undefined;
  const blamed = new Set<number>();
  const add = (v: unknown) => {
    if (typeof v === "number" && Number.isInteger(v) && v >= 0 && v < count) blamed.add(v);
  };
  add(upstream["op"]);
  if (typeof upstream["param"] === "string") {
    const m = /^ops\/(\d+)(?:\/|$)/.exec(upstream["param"]);
    if (m) add(Number(m[1]));
  }
  for (const k of ["ops", "details"] as const) {
    const list = upstream[k];
    if (!Array.isArray(list)) continue;
    for (const d of list) {
      if (isObject(d)) add(d["op"]);
      else add(d);
    }
  }
  return blamed;
}

interface Refused {
  readonly key: string;
  readonly code: string;
  readonly message: string;
}

/**
 * Error codes of the service's `v1/history` that are the row's, when they name the request's `row`:
 * it is not there for this connection (`not_found`), or not a row id (`invalid_argument`). The same
 * codes naming anything else (the table, the slot, a cursor) are the sync's, as are an unknown
 * table, a refused connection and a service that cannot be reached: every deletion would be
 * refused alike, and one set aside is not tried again, so the sync stops as any write's would.
 */
const ROW_HISTORY_ERRORS = new Set(["not_found", "invalid_argument"]);

/** The reason a deletion's record is set aside when the row's history cannot be read; undefined when it is not the row's. */
export function historyRefusal(err: unknown): { code: string; message: string } | undefined {
  if (!(err instanceof CoreError)) return undefined;
  const status = err.extra["upstream_status"];
  if (typeof status !== "number" || status < 400 || status > 499) return undefined;
  if (!ROW_HISTORY_ERRORS.has(err.code)) return undefined;
  const upstream = isObject(err.extra["upstream"]) ? err.extra["upstream"] : {};
  if (upstream["param"] !== "row") return undefined;
  return { code: err.code, message: err.message };
}

/**
 * Sends `ops` (one per record of `keys`) in one write; a refusal that is a record's sets that
 * record aside and sends the rest, one at a time when the refusal names no op. Gives each taken
 * record's result, and the records set aside.
 */
async function sendOps(
  send: (ops: readonly Record<string, unknown>[]) => Promise<Record<string, unknown>>,
  ops: readonly Record<string, unknown>[],
  keys: readonly string[],
): Promise<{ taken: { key: string; result: unknown }[]; refused: Refused[] }> {
  try {
    const receipt = await send(ops);
    const results = Array.isArray(receipt["ops"]) ? receipt["ops"] : [];
    return {
      taken: keys.map((key, i) => ({ key, result: results[i] })),
      refused: [],
    };
  } catch (err) {
    const blamed = blamedOps(err, ops.length);
    if (blamed === undefined) throw err;
    const reason = (key: string): Refused => ({
      key,
      code: (err as CoreError).code,
      message: (err as CoreError).message,
    });
    if (ops.length === 1) return { taken: [], refused: [reason(keys[0] as string)] };
    if (blamed.size === 0) {
      // Which record it is, the service did not say: each on its own.
      const out: { taken: { key: string; result: unknown }[]; refused: Refused[] } = {
        taken: [],
        refused: [],
      };
      for (const [i, op] of ops.entries()) {
        const one = await sendOps(send, [op], [keys[i] as string]);
        out.taken.push(...one.taken);
        out.refused.push(...one.refused);
      }
      return out;
    }
    const refused = [...blamed].sort((a, b) => a - b).map((i) => reason(keys[i] as string));
    const rest = ops.flatMap((op, i) => (blamed.has(i) ? [] : [{ op, key: keys[i] as string }]));
    if (rest.length === 0) return { taken: [], refused };
    const after = await sendOps(
      send,
      rest.map((r) => r.op),
      rest.map((r) => r.key),
    );
    return { taken: after.taken, refused: [...refused, ...after.refused] };
  }
}

/** A result that says what it wrote to, rather than only its op's index. */
function hasTarget(result: unknown): boolean {
  return isObject(result) && isObject(result["target"]);
}

/** A result that names the row a record was written to, and its version. */
function rowOf(result: unknown): { row: string; ver: string } | undefined {
  if (!isObject(result) || !isObject(result["target"])) return undefined;
  const row = result["target"]["row"];
  const ver = result["ver"];
  return typeof row === "string" && typeof ver === "string" ? { row, ver } : undefined;
}

/**
 * Writes by source key the service took without naming their row: a batch sent again after its
 * reply was lost is answered from its first receipt, which gives only `{ op_index }` for a write
 * by key that changed nothing (04-contract-types §5.1 `unrecorded_ops`). Without its row, a
 * record deleted at the source later could not be revoked. Those writes are sent again on their
 * own, under a key of their own: a write that changes nothing is not deduplicated, so its receipt
 * is a first one and names the row and its version. One still without a row is set aside, where
 * the host sees it.
 */
async function askForRows(
  sent: { taken: { key: string; result: unknown }[]; refused: Refused[] },
  ops: readonly Record<string, unknown>[],
  keys: readonly string[],
  send: (ops: readonly Record<string, unknown>[]) => Promise<Record<string, unknown>>,
): Promise<{ taken: { key: string; result: unknown }[]; refused: Refused[] }> {
  const opOf = new Map(keys.map((k, i) => [k, ops[i] as Record<string, unknown>]));
  const unnamed = sent.taken.filter(
    (t) => opOf.get(t.key)?.["intent"] === "update" && !hasTarget(t.result),
  );
  if (unnamed.length === 0) return sent;
  const again = await sendOps(
    send,
    unnamed.map((t) => opOf.get(t.key) as Record<string, unknown>),
    unnamed.map((t) => t.key),
  );
  const answered = new Map(again.taken.map((t) => [t.key, t.result]));
  const taken: { key: string; result: unknown }[] = [];
  const refused = [...sent.refused, ...again.refused];
  const refusedAgain = new Set(again.refused.map((r) => r.key));
  for (const t of sent.taken) {
    if (!unnamed.includes(t)) {
      taken.push(t);
      continue;
    }
    if (refusedAgain.has(t.key)) continue;
    const result = answered.get(t.key);
    if (hasTarget(result)) taken.push({ key: t.key, result });
    else
      refused.push({
        key: t.key,
        code: "no_row",
        message: "the service took the record without naming its row",
      });
  }
  return { taken, refused };
}

/** A row a subscription wrote: its row, and the version the last sync wrote. */
interface Mapped {
  record_key: string;
  row_id: string;
  ver: string;
  made_seq: string | null;
}

/**
 * The version a row is revoked at. A sync's write by key answers with the row's version after it,
 * which has in it whatever the user changed before, even when the write itself changed nothing; a
 * subscription made again into the same table answers so from its first write. Revoking at that
 * version would take a corrected row away. So the row's history says where the first change by
 * anyone but a sync (the account's subscriptions, now or before; the service's schema backfills
 * aside) is, and the revoke is at the version just before it, and waits for the user. With no such
 * change, it is at the version the last sync wrote. A subscription made by a build that recorded
 * no connection cannot tell its writes from others', and revokes at that version too. A row someone
 * else made (its oldest version is theirs, and a sync took it over by key later) is not revoked:
 * a source does not take away a row a person made without them, so there is no version, and the
 * deletion is set aside as `made_by_other`.
 */
async function revokeVersion(
  endpoint: SaveslotEndpoint,
  token: string,
  syncs: ReadonlySet<string>,
  target: string,
  m: Mapped,
): Promise<string | undefined> {
  if (syncs.size === 0) return m.ver;
  /** Its versions, newest first, and whether each was a change by someone else. */
  const versions: { seq: string; other: boolean }[] = [];
  let current: unknown;
  let cursor: unknown;
  do {
    const page = await callService(endpoint, token, "POST", "v1/history", {
      table: target,
      row: m.row_id,
      limit: 200,
      ...(cursor === undefined ? {} : { cursor }),
    });
    current ??= page["ver"];
    for (const e of Array.isArray(page["entries"]) ? page["entries"] : []) {
      if (!isObject(e)) continue;
      const actor = isObject(e["actor"]) ? e["actor"] : undefined;
      const sync =
        actor?.["kind"] === "system" ||
        (actor?.["kind"] === "connection" && syncs.has(String(actor["id"])));
      versions.push({ seq: String(e["seq"]), other: !sync });
    }
    cursor = page["next_cursor"];
  } while (cursor !== undefined && cursor !== null);
  // The first such change (the versions are newest first), not the latest. Before the first,
  // every sync's write was taken. After it, a sync's write can be held as a candidate for the
  // user, which is not a version of the row: a revoke at it is refused, and the deletion is set
  // aside instead of reaching the user.
  const first = versions.findLastIndex((v) => v.other);
  if (first === -1) return m.ver;
  // The row's oldest version is someone else's: they made it.
  const before = versions[first + 1];
  if (before === undefined) return undefined;
  // `ver` is `v<operation>.<restores>` (04-contract-types «Sequence numbers and version tokens»); an older one is the same row's.
  const restores = /^v\d+\.(\d+)$/.exec(String(current ?? m.ver))?.[1] ?? "0";
  return `v${before.seq}.${restores}`;
}

/**
 * The service connections the account's subscriptions wrote with, this one's among them; none for
 * a subscription that recorded no connection.
 */
async function syncConnections(ctx: Context, sub: Subscription): Promise<ReadonlySet<string>> {
  if (sub.kernel_connection === null) return new Set();
  const { rows } = await ctx.db.query<{ connection: string }>(
    `select connection from ${ctx.s}.sync_connections where account = $1`,
    [sub.account],
  );
  return new Set([sub.kernel_connection, ...rows.map((r) => r.connection)]);
}

/** Syncs one subscription until it has caught up; returns the records it sent. */
export async function syncSubscription(
  ctx: Context,
  endpoint: SaveslotEndpoint,
  sub: Subscription,
): Promise<SyncResult> {
  const token = ctx.sealer.open(sub.kernel_token, `subscription:${sub.id}`);
  const { rows: declared } = await ctx.db.query<{ definition: TableDocument }>(
    `select definition from ${ctx.s}.layout_tables where source_account_id = $1 and slot = $2 and name = $3`,
    [sub.source_account_id, sub.source_slot, sub.source_table],
  );
  const source = declared[0]?.definition;
  if (!source)
    throw new CoreError(404, "not_found", "the subscribed table is gone", {
      reason: "source_table",
    });
  const keyFields = source.external_key;
  const chosen = sub.fields.filter((f) => !keyFields.includes(f));
  const target = `${sub.target_slot}.${sub.target_table}`;
  // A write without `sv` is read at the version this connection last read (04-contract «sv»): read
  // the target table first, so a table added since is seen.
  const tables = await callService(
    endpoint,
    token,
    "GET",
    `v1/slots/${encodeURIComponent(sub.target_slot)}/tables?${new URLSearchParams({ tables: sub.target_table })}`,
  );
  const read = Array.isArray(tables["tables"]) ? tables["tables"][0] : undefined;
  if (!isObject(read) || typeof read["sv"] !== "number") {
    throw new CoreError(404, "not_found", `the slot has no table ${sub.target_table}`, {
      reason: "target_table",
    });
  }
  const sv = read["sv"];
  let position = Number(sub.position);
  /** The connections whose writes are syncs, read at the first deletion. */
  let syncs: ReadonlySet<string> | undefined;
  let sent = 0;
  let skipped = 0;
  for (;;) {
    const { rows } = await ctx.db.query<{
      record_key: string;
      data: Record<string, unknown> | null;
      deleted: boolean;
      seq: string;
      made_seq: string;
    }>(
      // By the number, `r.seq`: the output column `seq` is text, and would order 10 before 9.
      `select record_key, data, deleted, seq::text as seq, made_seq::text as made_seq from ${ctx.s}.records r
       where source_account_id = $1 and slot = $2 and table_name = $3 and r.seq > $4
       order by r.seq limit ${BATCH}`,
      [sub.source_account_id, sub.source_slot, sub.source_table, position],
    );
    if (rows.length === 0) return { sent, skipped };
    const last = Number(rows.at(-1)?.seq);
    const { rows: mapped } = await ctx.db.query<Mapped>(
      `select record_key, row_id, ver, made_seq::text as made_seq from ${ctx.s}.row_map
       where subscription_id = $1 and record_key = any($2)`,
      [sub.id, rows.map((r) => r.record_key)],
    );
    const map = new Map(mapped.map((m) => [m.record_key, m]));
    const ops: Record<string, unknown>[] = [];
    const keys: string[] = [];
    /** Records whose row this batch revokes for a deletion: the row stands for no record after. */
    const revoked = new Set<string>();
    /** Deletions set aside, as refused records: the row's history the service would not give, or a row someone else made. */
    const unread: Refused[] = [];
    for (const r of rows) {
      const m = map.get(r.record_key);
      // A row of a record deleted since: by a deletion seen as one, or by the record made again
      // after it, which is a new record and not a change of the deleted one. A row already revoked
      // for a deletion (`made_seq` null) is not revoked again.
      const gone =
        r.deleted || (m !== undefined && m.made_seq !== null && m.made_seq !== r.made_seq);
      if (gone) {
        // Never synced, or already taken back: nothing to take back.
        if (!m || m.made_seq === null) continue;
        syncs ??= await syncConnections(ctx, sub);
        let ver: string | undefined;
        try {
          ver = await revokeVersion(endpoint, token, syncs, target, m);
        } catch (err) {
          // Not at the version the sync holds: that could take a corrected row away.
          const reason = historyRefusal(err);
          if (reason === undefined) throw err;
          unread.push({ key: r.record_key, ...reason });
          continue;
        }
        if (ver === undefined) {
          unread.push({
            key: r.record_key,
            code: "made_by_other",
            message: "someone else made the row; a deletion at the source does not take it away",
          });
          continue;
        }
        ops.push({ intent: "revoke", table: target, row: m.row_id, ver });
        keys.push(r.record_key);
        revoked.add(r.record_key);
        continue;
      }
      const data = r.data ?? {};
      const set: Record<string, unknown> = {};
      for (const f of chosen) {
        const v = ownValue(data, f);
        if (v !== undefined) set[f] = v;
      }
      // A record with none of the chosen fields has nothing to write.
      if (Object.keys(set).length === 0) continue;
      const external_key: Record<string, unknown> = { [ORIGIN_FIELD]: sub.source_account_id };
      for (const f of keyFields) external_key[f] = ownValue(data, f);
      ops.push({ intent: "update", table: target, external_key, set });
      keys.push(r.record_key);
    }
    // The key names this request's content, from this position: a batch sent again after its
    // reply was lost carries the same key while its records are unchanged, and another key once
    // one of them changed (its body is then another request, which the service must apply).
    const from = position;
    const send = (batch: readonly Record<string, unknown>[]) =>
      callService(
        endpoint,
        token,
        "POST",
        "v1/writes",
        { sv, ops: batch },
        { "idempotency-key": `${sub.id}.${from}.${digest(canonical({ sv, ops: batch }))}` },
      );
    const first = ops.length > 0 ? await sendOps(send, ops, keys) : { taken: [], refused: [] };
    const { taken, refused: refusedOps } = await askForRows(first, ops, keys, (batch) =>
      callService(
        endpoint,
        token,
        "POST",
        "v1/writes",
        { sv, ops: batch },
        // A key of its own each time: the first one's replay is what left the rows out.
        { "idempotency-key": `${sub.id}.${from}.row.${newId("k")}` },
      ),
    );
    const refused = [...unread, ...refusedOps];
    const refusedKeys = new Set(refused.map((r) => r.key));
    const now = ctx.now();
    await ctx.db.transaction(async (tx) => {
      const madeOf = new Map(rows.map((r) => [r.record_key, r.made_seq]));
      for (const { key, result } of taken) {
        // The record the row stands for now: none after a revoke for a deletion.
        const made = revoked.has(key) ? null : (madeOf.get(key) ?? null);
        // A write by key skipped on a row the user revoked names no version: nothing to take back.
        const named = rowOf(result);
        if (!named) continue;
        const { row, ver } = named;
        await tx.query(
          `insert into ${ctx.s}.row_map (subscription_id, record_key, row_id, ver, made_seq)
           values ($1, $2, $3, $4, $5)
           on conflict (subscription_id, record_key) do update set row_id = excluded.row_id, ver = excluded.ver,
             made_seq = excluded.made_seq`,
          [sub.id, key, row, ver, made],
        );
      }
      // A record of this batch not refused this time is no longer set aside.
      await tx.query(
        `delete from ${ctx.s}.skipped where subscription_id = $1 and record_key = any($2)`,
        [sub.id, rows.map((r) => r.record_key).filter((k) => !refusedKeys.has(k))],
      );
      for (const r of refused) {
        const seq = rows.find((x) => x.record_key === r.key)?.seq;
        await tx.query(
          `insert into ${ctx.s}.skipped (subscription_id, record_key, seq, code, message, at) values ($1, $2, $3, $4, $5, $6)
           on conflict (subscription_id, record_key) do update
             set seq = excluded.seq, code = excluded.code, message = excluded.message, at = excluded.at`,
          [sub.id, r.key, seq, r.code, r.message, now],
        );
      }
    });
    sent += taken.length;
    skipped += refused.length;
    // Moved on only from where this run started: another process that got there first is not undone.
    const { rows: moved } = await ctx.db.query(
      `update ${ctx.s}.subscriptions set position = $3, last_sync_at = $4, last_error = null
       where id = $1 and position = $2 returning id`,
      [sub.id, position, last, ctx.now()],
    );
    if (moved.length === 0) return { sent, skipped };
    position = last;
  }
}
