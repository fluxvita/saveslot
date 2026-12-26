// Connection instances: issue, rename, change the slot range, revoke
// (docs/zh-CN/spec/04-contract.md §12, §17; docs/zh-CN/spec/04-contract-types.md §8.1;
// docs/zh-CN/spec/09-event-format.md §5.3).
//
// A revocation and a change of range write the connection's state to the anchor store first, under
// the tenant's write lock and before their transaction commits, as a confirmation writes its
// `intent` entry: the anchor is never wider than the committed log, and a restore puts the change
// back (03-data-model/03-deletion.md «Connection state»).
//
// Management operations are for user sessions only; a revocation is also made by the connection
// itself (its OAuth client revoked its grant) or by `system` (a refresh token replayed; 09 §5.3).
// Each entry opens one write transaction,
// appends the operation and applies it in that transaction. Slots are given as slot IDs: names
// are resolved by the service layer.

import {
  type ConnectionId,
  isId,
  type JsonValue,
  type PrincipalId,
  type PrincipalVia,
  SCOPES,
  type Scope,
  type Seq,
  type SlotId,
} from "@fluxvita/saveslot-contract-core";
import { applyEvents, eventsOf } from "../apply/index.ts";
import { appendOperation, type NewEvent, noteEffect, restoresOf } from "../log/index.ts";
import {
  digest,
  limitOf,
  logPosition,
  pageAfter,
  positionOf,
  rangeOf,
  restoreCount,
} from "../read/index.ts";
import { RULESET_VERSION } from "../rules/version.ts";
import type { AnchorStore, PrincipalEntry, TenantId } from "../store/anchor.ts";
import type { ReadTx, TenantStore, Tx } from "../store/ports.ts";
import { WriteError } from "../write/errors.ts";
import type { OpsContext } from "./context.ts";
import { OpsError } from "./errors.ts";
import { type AfterCommit, advanceTo } from "./high-water.ts";
import { newConnectionId } from "./ids.ts";
import { begin, sameTenant } from "./management.ts";

export interface IssueConnectionParams {
  readonly name: string;
  /** Must include saveslot.read. Default: read and write. */
  readonly scopes?: readonly Scope[];
  /** Slot IDs. Absent: all slots, including later ones. */
  readonly slots?: readonly SlotId[];
  /** Filled by the service layer: a local or static token, or an OAuth grant. */
  readonly via: PrincipalVia;
  /** The OAuth client identifier: exactly when `via` is `oauth`. */
  readonly client?: string;
  /**
   * The connection's ID, when the service layer chose it first (to record the token's hash before
   * the registration commits). Absent: a new one.
   */
  readonly id?: ConnectionId;
}

/** A connection instance as `principals` holds it. */
export interface ConnectionRecord {
  readonly id: ConnectionId;
  /** Always given: a connection is registered with a name (09 §5.3), deletion does not take it. */
  readonly name: string;
  readonly scopes: readonly Scope[];
  /** Absent: all slots. */
  readonly slots?: readonly SlotId[];
  readonly via: PrincipalVia;
  readonly client?: string;
  readonly state: "active" | "revoked" | "disabled";
  /** The `principal.registered` event. */
  readonly registered_seq: Seq;
  /** When it was registered: that event's recorded time. */
  readonly created_at: string;
  /** Revoked: when (the `principal.revoked` event's recorded time). */
  readonly revoked_at?: string;
  /**
   * Given by `listConnections` only, when it has been used: the later of the recorded instant of
   * its last operation in the log (not its own revocation) and the instant of its last read record
   * kept in `read_log` (not a self-check).
   */
  readonly last_used_at?: string;
}

/**
 * The scopes of a connection instance issued without any (04-contract-types §8.1): read, write
 * and creating slots. Deleting is never in the default.
 */
const DEFAULT_SCOPES: readonly Scope[] = ["saveslot.read", "saveslot.write", "saveslot.schema"];

interface Row {
  id: string;
  kind: string;
  name: string | null;
  scopes: string | null;
  slots: string | null;
  via: string | null;
  client: string | null;
  state: "active" | "revoked" | "disabled";
  registered_seq: unknown;
  created_at: string;
  revoked_at: string | null;
}

function record(r: Row): ConnectionRecord {
  // The column is shared with the user and system rows, which have no name; a connection's is
  // its registration's `name` block, which privacy deletion does not take (09 §5.3).
  if (r.name === null) throw new OpsError("internal", "a connection without a name");
  return {
    id: r.id as ConnectionId,
    name: r.name,
    scopes: JSON.parse(r.scopes ?? "[]") as Scope[],
    ...(r.slots === null ? {} : { slots: JSON.parse(r.slots) as SlotId[] }),
    via: r.via as PrincipalVia,
    ...(r.client === null ? {} : { client: r.client }),
    state: r.state,
    registered_seq: Number(r.registered_seq),
    created_at: r.created_at,
    ...(r.state === "revoked" && r.revoked_at !== null ? { revoked_at: r.revoked_at } : {}),
  };
}

/** The principals' columns, with the times of their registration and revocation. */
const PRINCIPALS = `SELECT p.*, r.at AS created_at,
  (SELECT e.at FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path = 'principal'
   WHERE e.type = 'principal.revoked' AND c.body IS NOT NULL
     AND (c.body::jsonb ->> 'principal') = p.id
   ORDER BY e.seq DESC LIMIT 1) AS revoked_at
  FROM principals p JOIN log_events r ON r.seq = p.registered_seq`;

async function principal(tx: ReadTx, id: string): Promise<Row | undefined> {
  const r = await tx.query<Row>(`${PRINCIPALS} WHERE p.id = $1`, [id]);
  return r.rows[0];
}

/** Whether another connection already holds `name` (revoked and disabled ones included). */
async function nameTaken(tx: ReadTx, name: string, except?: string): Promise<boolean> {
  // Code point comparison: the column's collation is "C" (UTF-8 bytes order and equality).
  const r = await tx.query(
    "SELECT 1 FROM principals WHERE kind = 'connection' AND name = $1 AND id <> $2",
    [name, except ?? ""],
  );
  return r.rows.length > 0;
}

function duplicateName(): OpsError {
  return new OpsError("invalid_argument", "another connection has this name", {
    reason: "duplicate_name",
    param: "name",
  });
}

/** Appends `event` as an operation of its own; its operation number. */
async function commit(
  tx: Tx,
  ctx: OpsContext,
  actor: PrincipalId,
  event: NewEvent,
): Promise<number> {
  const op = await appendOperation(tx, { actor, now: ctx.now, events: [event] });
  await applyEvents(tx, eventsOf(op));
  return op.op;
}

/** `result`, noted as appending the operation `seq` (log/effect.ts). */
async function appended<T>(store: object, tx: ReadTx, result: T, seq: number): Promise<T> {
  return noteEffect(result, { effect: "appended", seq, restores: await restoresOf(store, tx) });
}

const ctxBlock = (ctx: OpsContext): JsonValue => ({
  now: ctx.now,
  ruleset_version: RULESET_VERSION,
});

function scopesOf(given: readonly Scope[] | undefined): Scope[] {
  const scopes = given ?? DEFAULT_SCOPES;
  for (const s of scopes) {
    // One the event format does not know is refused as any value of no enum's (09 §5.3); a
    // connection holding `saveslot.artifact` is written at event format version 3.
    if (!(SCOPES as readonly string[]).includes(s)) {
      throw new OpsError("invalid_argument", `unknown scope ${s}`, {
        reason: "malformed",
        param: "scopes",
      });
    }
  }
  if (!scopes.includes("saveslot.read")) {
    throw new OpsError("invalid_argument", "a connection must have saveslot.read", {
      reason: "missing_read_scope",
      param: "scopes",
    });
  }
  // Unique, in the order SCOPES lists them (09 §5.3).
  return SCOPES.filter((s) => scopes.includes(s));
}

async function slotsOf(
  tx: ReadTx,
  ctx: OpsContext,
  given: readonly SlotId[] | undefined,
): Promise<SlotId[] | undefined> {
  if (given === undefined) return undefined;
  if (given.length === 0) {
    throw new OpsError("invalid_argument", "slots is empty", {
      reason: "empty_slots",
      param: "slots",
    });
  }
  const unique = [...new Set(given)].sort();
  for (const slot of unique) {
    const visible =
      ctx.visibility.kind === "all" || ctx.visibility.slots.some((s) => s.slot === slot);
    // A slot frozen by a whole slot's deletion is no slot (09 §5.9 «Deleting a whole slot»).
    const exists =
      (await tx.query("SELECT 1 FROM slots WHERE id = $1 AND frozen_by IS NULL", [slot])).rows
        .length > 0;
    if (!visible || !exists) {
      throw new OpsError("not_found", `no slot ${slot}`, { reason: "slot", param: "slots" });
    }
  }
  return unique;
}

/** `connections.issue`: registers a new connection instance. */
export async function issueConnection(
  store: TenantStore,
  ctx: OpsContext,
  params: IssueConnectionParams,
): Promise<ConnectionRecord> {
  if ((params.via === "oauth") !== (params.client !== undefined)) {
    throw new OpsError("internal", "client is given exactly when via is oauth");
  }
  return store.write(async (tx) => {
    const actor = await begin(tx, ctx);
    const scopes = scopesOf(params.scopes);
    const slots = await slotsOf(tx, ctx, params.slots);
    if (await nameTaken(tx, params.name)) throw duplicateName();
    const id = params.id ?? newConnectionId();
    if (!isId("connection", id) || (await principal(tx, id)) !== undefined) {
      throw new OpsError("internal", "the connection ID given is not a new connection ID");
    }
    const seq = await commit(tx, ctx, actor, {
      type: "principal.registered",
      blocks: {
        ctx: ctxBlock(ctx),
        principal: {
          principal: id,
          kind: "connection",
          scopes,
          ...(slots === undefined ? {} : { slots }),
          via: params.via,
          ...(params.client === undefined ? {} : { client: params.client }),
        },
        name: { name: params.name },
      },
    });
    return appended(store, tx, record((await principal(tx, id)) as Row), seq);
  });
}

/**
 * What `issueConnection` would refuse now, judged without issuing: for one recorded to be confirmed
 * later (13-web-viewer/06-reverification «Initiating»). The scopes and slots it would be given.
 */
export async function checkIssue(
  store: TenantStore,
  ctx: OpsContext,
  params: Pick<IssueConnectionParams, "name" | "scopes" | "slots">,
): Promise<{ readonly scopes: readonly Scope[]; readonly slots: readonly SlotId[] | "all" }> {
  return store.read(async (tx) => {
    const scopes = scopesOf(params.scopes);
    const slots = await slotsOf(tx, ctx, params.slots);
    if (await nameTaken(tx, params.name)) throw duplicateName();
    return { scopes, slots: slots ?? "all" };
  });
}

async function connection(tx: ReadTx, id: string): Promise<Row> {
  const row = await principal(tx, id);
  if (row?.kind !== "connection") {
    throw new OpsError("not_found", `no connection ${id}`, { reason: "connection", param: "id" });
  }
  return row;
}

const sameRange = (a: readonly SlotId[] | "all", b: readonly SlotId[] | "all") =>
  a === "all" || b === "all" ? a === b : a.length === b.length && a.every((x) => b.includes(x));

const inactive = (row: Row): OpsError =>
  new OpsError("invalid_argument", `connection ${row.id} is ${row.state}`, {
    reason: "connection_inactive",
    param: "id",
  });

/**
 * What `changeConnectionSlots` would refuse now, judged without changing: the connection as it is,
 * the new range, and whether it takes in a slot the current one does not (all slots takes in those
 * created later, so it is wider than any list). `connection.slots` is what `from` is given.
 */
export async function checkConnectionSlots(
  store: TenantStore,
  ctx: OpsContext,
  params: { readonly id: ConnectionId; readonly slots: readonly SlotId[] | "all" },
): Promise<{
  readonly connection: ConnectionRecord;
  readonly slots: readonly SlotId[] | "all";
  readonly widens: boolean;
}> {
  return store.read(async (tx) => {
    const row = await connection(tx, params.id);
    if (row.state !== "active") throw inactive(row);
    const slots =
      params.slots === "all" ? "all" : ((await slotsOf(tx, ctx, params.slots)) as SlotId[]);
    const now = record(row);
    const from = now.slots;
    const widens =
      from !== undefined && (slots === "all" || slots.some((slot) => !from.includes(slot)));
    return { connection: now, slots, widens };
  });
}

/**
 * `connections.update`: renames a connection instance, revoked and disabled ones included. The
 * same name as now appends nothing.
 */
export async function renameConnection(
  store: TenantStore,
  ctx: OpsContext,
  params: { readonly id: ConnectionId; readonly name: string },
): Promise<ConnectionRecord> {
  return store.write(async (tx) => {
    const actor = await begin(tx, ctx);
    const row = await connection(tx, params.id);
    // The same name: nothing appended.
    if (row.name === params.name) return noteEffect(record(row), { effect: "none" });
    if (await nameTaken(tx, params.name, params.id)) throw duplicateName();
    const seq = await commit(tx, ctx, actor, {
      type: "principal.renamed",
      blocks: {
        ctx: ctxBlock(ctx),
        principal: { principal: params.id },
        name: { name: params.name },
      },
    });
    return appended(store, tx, record((await principal(tx, params.id)) as Row), seq);
  });
}

/**
 * `connections.update` with `slots`: changes a connection instance's slot range (04-contract §12;
 * 09-event-format §5.3 `principal.scope_changed`). Its scopes stay as they are. In order: a
 * connection that does not exist, `not_found`; a revoked or disabled one, `connection_inactive`;
 * an empty list, `empty_slots`; a slot that does not exist or is out of the caller's range,
 * `not_found` (`slot`). The same range as now appends nothing. Applies from the connection's next
 * request: its range is read when a request authenticates.
 *
 * With `widerRefused`, a caller that may only narrow: a range that is not within the stored one is
 * refused with what it gives, and nothing is written. Judged here, in the write transaction, so that
 * another change of the range cannot come between. A list is never as wide as all, whatever it
 * lists: all includes the slots created later.
 *
 * `o.from`: the range a person confirmed the change from (13-web-viewer/06-reverification), as
 * `checkConnectionSlots` gave it. A stored range other than it is `confirmation_mismatch`
 * (`changed`), judged in the write transaction too.
 */
export async function changeConnectionSlots(
  store: TenantStore,
  anchor: AnchorStore,
  ctx: OpsContext,
  params: { readonly id: ConnectionId; readonly slots: readonly SlotId[] | "all" },
  o: AfterCommit & {
    readonly widerRefused?: () => Error;
    readonly from?: readonly SlotId[] | "all";
  } = {},
): Promise<ConnectionRecord> {
  let committed: Seq | undefined;
  const out = await store.write(async (tx) => {
    const actor = await begin(tx, ctx);
    const row = await connection(tx, params.id);
    if (row.state !== "active") throw inactive(row);
    if (o.from !== undefined && !sameRange(record(row).slots ?? "all", o.from)) {
      throw new WriteError("confirmation_mismatch", "the range changed since this was asked for", {
        reason: "changed",
      });
    }
    const slots = params.slots === "all" ? undefined : await slotsOf(tx, ctx, params.slots);
    // "The same as now": the stored range without the slots removed since, against the new one; both
    // all is the same too (04-contract-types §8.1). A slot frozen by its deletion, which
    // `connections.list` leaves out, counts: taken out now, it is not back after a cancellation.
    const now = row.slots === null ? undefined : (JSON.parse(row.slots) as SlotId[]);
    const kept = now === undefined ? undefined : await notRemoved(tx, now);
    const same =
      kept === undefined || slots === undefined
        ? kept === slots
        : kept.length === slots.length && kept.every((s, i) => s === slots[i]);
    if (same) return noteEffect(record(row), { effect: "none" });
    if (
      o.widerRefused !== undefined &&
      now !== undefined &&
      (slots === undefined || slots.some((s) => !now.includes(s)))
    )
      throw o.widerRefused();
    // At `v` = 2, or 3 with `saveslot.artifact` (09 §5.3 «Versions»), the scopes stay: the current
    // ones, written in full.
    const scopes = JSON.parse(row.scopes ?? "[]") as Scope[];
    await anchor.putPrincipal(
      ctx.tenant as TenantId,
      stateEntry(params.id, "active", scopes, slots),
    );
    const seq = await commit(tx, ctx, actor, {
      type: "principal.scope_changed",
      blocks: {
        ctx: ctxBlock(ctx),
        principal: {
          principal: params.id,
          scopes,
          ...(slots === undefined ? {} : { slots }),
        },
      },
    });
    committed = seq;
    return appended(store, tx, record((await principal(tx, params.id)) as Row), seq);
  });
  await advanceTo(anchor, ctx.tenant as TenantId, committed, o);
  return out;
}

/** A connection's state as the anchor store keeps it (`slots` ascending; absent: all). */
export function stateEntry(
  id: string,
  state: PrincipalEntry["state"],
  scopes: readonly string[],
  slots: readonly string[] | undefined,
): PrincipalEntry {
  return {
    principal: id,
    state,
    scopes: [...scopes],
    ...(slots === undefined ? {} : { slots: [...new Set(slots)].sort() }),
  };
}

/** The slots of `ids` that are not removed, ascending; one frozen by a whole slot's deletion is not. */
async function notRemoved(tx: ReadTx, ids: readonly SlotId[]): Promise<SlotId[]> {
  const out: SlotId[] = [];
  for (const id of [...ids].sort()) {
    const r = await tx.query("SELECT 1 FROM slots WHERE id = $1", [id]);
    if (r.rows.length > 0) out.push(id);
  }
  return out;
}

/**
 * Who revokes (09 §5.3): an active user session (`connections.revoke`); the connection itself,
 * and no other (its OAuth client revoked its grant); or `system`, in the internal operation
 * `revokeOnRefreshReplay` only.
 */
async function revoker(tx: ReadTx, ctx: OpsContext, id: ConnectionId): Promise<PrincipalId> {
  if (ctx.actor === "system") {
    if (ctx.trigger !== "revokeOnRefreshReplay") {
      throw new OpsError(
        "internal",
        "system revokes a connection only for a replayed refresh token",
      );
    }
    await sameTenant(tx, ctx);
    return "system";
  }
  if (isId("connection", ctx.actor)) {
    await sameTenant(tx, ctx);
    if (ctx.actor !== id) {
      throw new OpsError("insufficient_scope", "a connection revokes only itself", {
        required_scope: "user_session",
      });
    }
    return ctx.actor;
  }
  return begin(tx, ctx);
}

/**
 * Revokes a connection: `connections.revoke` by a user session, or the connection revoking itself,
 * or `system` for a replayed refresh token. Revoking a connection that is already revoked or
 * disabled appends nothing, whoever asks, and returns it as it is: a revoked connection writes
 * nothing more.
 */
export async function revokeConnection(
  store: TenantStore,
  anchor: AnchorStore,
  ctx: OpsContext,
  params: { readonly id: ConnectionId },
  o: AfterCommit = {},
): Promise<ConnectionRecord> {
  let committed: Seq | undefined;
  const out = await store.write(async (tx) => {
    const actor = await revoker(tx, ctx, params.id);
    const row = await connection(tx, params.id);
    // Revoked or disabled already: nothing appended.
    if (row.state !== "active") return noteEffect(record(row), { effect: "none" });
    await anchor.putPrincipal(
      ctx.tenant as TenantId,
      stateEntry(
        params.id,
        "revoked",
        JSON.parse(row.scopes ?? "[]") as Scope[],
        row.slots === null ? undefined : (JSON.parse(row.slots) as SlotId[]),
      ),
    );
    const seq = await commit(tx, ctx, actor, {
      type: "principal.revoked",
      ...(actor === "system" ? { trigger: "oauth_refresh_replay" as const } : {}),
      blocks: { ctx: ctxBlock(ctx), principal: { principal: params.id } },
    });
    committed = seq;
    return appended(store, tx, record((await principal(tx, params.id)) as Row), seq);
  });
  await advanceTo(anchor, ctx.tenant as TenantId, committed, o);
  return out;
}

/** `connections.list` parameters (04-contract-types §8.1); `position` is the service's unsigned page. */
export interface ListConnectionsParams {
  /** Revoked and disabled ones too. Default: active ones only. */
  readonly include_revoked?: boolean;
  readonly limit?: number;
  readonly position?: string;
}

export interface ListConnectionsResult {
  readonly total: number;
  readonly connections: readonly ConnectionRecord[];
  /** The next page's position, unsigned (the service layer wraps it as `next_cursor`). */
  readonly next_position?: string;
}

/**
 * `connections.list`, for a user session (04-contract §17): the connection instances in the order
 * they were registered; tokens and their hashes are not stored here, so never listed.
 */
export async function listConnections(
  store: TenantStore,
  ctx: OpsContext,
  params: ListConnectionsParams = {},
): Promise<ListConnectionsResult> {
  return store.read(async (tx) => {
    await begin(tx, ctx);
    const p = params as unknown as Readonly<Record<string, unknown>>;
    for (const k of Object.keys(p)) {
      if (!["include_revoked", "limit", "position"].includes(k)) {
        throw new OpsError("invalid_argument", `unknown parameter ${k}`, {
          reason: "malformed",
          param: k,
        });
      }
    }
    if (p["include_revoked"] !== undefined && typeof p["include_revoked"] !== "boolean") {
      throw new OpsError("invalid_argument", "include_revoked is a boolean", {
        reason: "malformed",
        param: "include_revoked",
      });
    }
    const all = params.include_revoked === true;
    const rows = await tx.query<Row>(
      `${PRINCIPALS} WHERE p.kind = 'connection' ${all ? "" : "AND p.state = 'active'"}
       ORDER BY p.registered_seq`,
    );
    const limit = limitOf(p as never);
    const specs = [{ type: "count", dir: "asc" }] as const;
    const identity = digest({ op: "connections.list", include_revoked: all });
    const restore = await restoreCount(tx);
    const latest = await logPosition(tx);
    const position = await positionOf(tx, p as never, {
      identity,
      specs: specs as never,
      restoreCount: restore,
      range: rangeOf(ctx.visibility),
      latest,
    });
    const { page, next } = pageAfter(
      rows.rows.map((r) => ({ item: record(r), keys: [Number(r.registered_seq)] })),
      {
        specs: specs as never,
        identity,
        position,
        seq: position?.seq ?? latest,
        at: position?.at ?? ctx.now,
        restoreCount: restore,
        range: rangeOf(ctx.visibility),
        limit,
      },
    );
    const used = await lastUsedOf(
      tx,
      page.map((c) => c.id),
    );
    return {
      total: rows.rows.length,
      connections: page.map((c) => {
        const at = used.get(c.id);
        return at === undefined ? c : { ...c, last_used_at: at };
      }),
      ...(next !== undefined ? { next_position: next } : {}),
    };
  });
}

/** Past every `seq` and every `n`: BIGINT's largest value. */
const LAST = "9223372036854775807";

/**
 * When each of `ids` was last used (04-contract «Administrative operations», `last_used_at`), in
 * one statement, reading only the log and the read records: the recorded instant of its latest
 * operation, its own revocation left out (an operation's events share their head's actor and
 * instant, and the instants of the log do not go back in order of `seq`: 02-architecture «The
 * recorded instant»), and the instant of the read recorded last among those kept in `read_log`,
 * the self-check of `saveslot connect` left out (reads still in the local mode's buffer are not
 * there yet: 02-architecture «Durability of read_log»); the later of the two. Both are instants in
 * the event format's fixed form, which under "C" sort as they are compared in time. Not in the
 * map: no operation, and no read record kept.
 *
 * Each half takes one step down its index, `log_events_head_actor` and `read_log_actor`, from the
 * connection's last possible entry, and is used only when the entry found is the connection's. By
 * the index's own order and not `actor = p.id`: with that the planner may walk another index
 * (`read_log_at`, `read_log_n_key`), all of it for a connection that has no read.
 */
async function lastUsedOf(
  tx: ReadTx,
  ids: readonly ConnectionId[],
): Promise<ReadonlyMap<string, string>> {
  if (ids.length === 0) return new Map();
  const r = await tx.query<{ id: string; at: string | null }>(
    `SELECT p.id, GREATEST(
              (SELECT CASE WHEN x.actor = p.id THEN x.at END FROM (
                SELECT e.actor, e.at FROM log_events e
                 WHERE (e.actor, e.seq) <= (p.id, ${LAST}) AND e.seq = e.op
                   AND e.type <> 'principal.revoked'
                 ORDER BY e.actor DESC, e.seq DESC LIMIT 1) x),
              (SELECT CASE WHEN x.actor = p.id THEN x.at END FROM (
                SELECT r.actor, r.at FROM read_log r
                 WHERE (r.actor, r.n) <= (p.id, ${LAST}) AND NOT r.selfcheck
                 ORDER BY r.actor DESC, r.n DESC LIMIT 1) x)) AS at
       FROM principals p WHERE p.id = ANY($1)`,
    [[...ids]] as never,
  );
  return new Map(r.rows.flatMap((x) => (x.at === null ? [] : [[x.id, x.at] as const])));
}
