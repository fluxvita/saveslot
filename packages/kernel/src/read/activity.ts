// `activity` (04-contract section 10 `activity`; 04-contract-types §4.11; 02-architecture §8 «The
// index columns of `log_events`», «The current state» `table_activity`): which operations happened
// after a position, by whom, touching which tables; or which tables of one slot changed after a
// position. It reads no row, entity version or source's original text, and gives no value: it is
// not recorded in the read record (K10), and the ops layer writes no read for it.
//
// `feed` merges, in order of `seq`, the head events of the sources the caller can see (the
// `(slot, seq)` ranges of its visible slots; the heads with no slot, for a user session; a
// connection's latest range change; the deletion heads of slots frozen or deleted whole, for their
// readers), at most 1,000 heads a read, so it walks no sub-event and no head of a slot it cannot
// see. Each head becomes an entry as the table of types §4.11 says. `tables` reads `table_activity`.

import {
  byPrincipalKind,
  type CompiledSchema,
  hasPhysicalTable,
  isId,
  type Seq,
  wholeSlotTarget,
} from "@fluxvita/saveslot-contract-core";
import { fold, get, has, isObj, keysOf, type Visibility } from "../request/index.ts";
import type { ReadTx } from "../store/ports.ts";
import { type ActivityEvent, activityBlocksOf, tableActivityOf } from "../store/table-activity.ts";
import { restoreCount } from "./select.ts";
import { invalid, ReadError } from "./types.ts";

export interface ActivityPosition {
  readonly seq: number;
  readonly restore_count: number;
}

export type ActivityKind =
  | "write"
  | "resolve"
  | "schema_change"
  | "slot"
  | "deletion"
  | "principal"
  | "tenant";

export interface ActivityEntry {
  readonly seq: number;
  readonly at: string;
  readonly slot_id: string | null;
  readonly slot?: string;
  readonly actor: {
    readonly id: string;
    readonly kind: "user" | "connection" | "member" | "system";
    readonly name?: string;
  };
  readonly kind: ActivityKind;
  readonly event_type: string;
  readonly tables: readonly { readonly table_id: string; readonly name?: string }[];
  readonly item_count?: number;
  readonly item_kinds?: readonly string[];
}

export interface ActivityFeedResult {
  readonly mode: "feed";
  readonly restore_count: number;
  readonly head_seq: number;
  readonly entries: readonly ActivityEntry[];
  readonly next_position: ActivityPosition;
  readonly has_more: boolean;
}

export interface ActivityTablesResult {
  readonly mode: "tables";
  readonly slot: string;
  readonly slot_id: string;
  readonly restore_count: number;
  readonly head_seq: number;
  readonly sv: number;
  readonly tables: readonly {
    readonly table_id: string;
    readonly table: string;
    readonly kind: "base" | "derived";
    readonly last_op: number;
    readonly last_at: string;
    readonly last_actor: string;
  }[];
}

/** How many head events one read scans at most (04-contract section 10 `activity`). */
export const ACTIVITY_SCAN = 1_000;
const LIMIT_DEFAULT = 50;
const LIMIT_MAX = 200;
const WAIT_MAX = 30_000;

const FEED_KEYS = new Set([
  "mode",
  "slot",
  "order",
  "after",
  "before",
  "exclude_actor",
  "include_principals",
  "limit",
  "wait_ms",
  "task",
]);
const TABLES_KEYS = new Set(["mode", "slot", "after", "task"]);

const DELETION_TYPES = ["deletion.confirmed", "deletion.cancelled", "deletion.executed"] as const;

/** The head event types an entry can be made of (types §4.11); any other head is no entry. */
const KIND_OF: Readonly<Record<string, ActivityKind>> = {
  "write.head": "write",
  "values.resettled": "write",
  "item.resolved": "resolve",
  "schema.draft_submitted": "schema_change",
  "schema.switched": "schema_change",
  "schema.migration_failed": "schema_change",
  "slot.policy_set": "slot",
  "slot.removed": "slot",
  "deletion.confirmed": "deletion",
  "deletion.cancelled": "deletion",
  "deletion.executed": "deletion",
  "principal.registered": "principal",
  "principal.renamed": "principal",
  "principal.revoked": "principal",
  "principal.scope_changed": "principal",
  "tenant.genesis": "tenant",
  "tenant.restored": "tenant",
  "tenant.imported": "tenant",
};

interface Head {
  readonly seq: number;
  readonly type: string;
  readonly at: string;
  readonly actor: string;
  readonly slot: string | null;
  readonly v: number;
}

/** What the caller is and sees. */
interface Caller {
  readonly actor: string;
  readonly user: boolean;
  /** Slots whose heads it reads, not frozen: removed ones included for a range of all slots. */
  readonly readable: readonly string[];
  /** Slots frozen by a whole slot's deletion and covered by its range: their deletion heads. */
  readonly frozen: readonly string[];
  /** Slots deleted whole, for a user session: their deletion heads. */
  readonly deleted: readonly string[];
  /** A connection's latest range change, its seq. */
  readonly scopeSeq: number | undefined;
  /** Live slots by ID: name, frozen or not, current version. */
  readonly live: ReadonlyMap<string, { name: string; frozen: boolean; sv: number }>;
  /** Whether its range covers a slot (all slots, or a range listing its ID). */
  readonly covers: (slot: string) => boolean;
}

async function callerOf(tx: ReadTx, actor: string, visibility: Visibility): Promise<Caller> {
  const user = isId("user", actor);
  const live = new Map<string, { name: string; frozen: boolean; sv: number }>();
  for (const r of (
    await tx.query<{ id: string; name: string; frozen_by: string | null; current_sv: unknown }>(
      "SELECT id, name, frozen_by, current_sv FROM slots",
    )
  ).rows)
    live.set(r.id, { name: r.name, frozen: r.frozen_by !== null, sv: Number(r.current_sv) });
  const known = (
    await tx.query<{ slot_id: string }>("SELECT DISTINCT slot_id FROM schema_versions")
  ).rows.map((r) => r.slot_id);
  // Permissions stop at the slot (04-contract section 10 `activity`): a range that names tables
  // within a slot is read as the whole slot here. No credential carries such a range in this
  // version; one that does is to be looked at again then.
  const listed =
    visibility.kind === "scoped"
      ? new Set(visibility.slots.map((s) => s.slot as string))
      : undefined;
  const covers = (slot: string) => listed === undefined || listed.has(slot);
  // A range of all slots reads removed slots too; a listed range reads only live listed slots.
  const readable = known.filter((s) => {
    const l = live.get(s);
    if (l?.frozen === true) return false;
    if (listed === undefined) return true;
    return l !== undefined && listed.has(s);
  });
  const frozen = [...live].filter(([s, l]) => l.frozen && covers(s)).map(([s]) => s);
  const deleted = user
    ? (await tx.query<{ slot_id: string }>("SELECT slot_id FROM deleted_slot_ids")).rows.map(
        (r) => r.slot_id,
      )
    : [];
  let scopeSeq: number | undefined;
  if (!user) {
    const r = await tx.query<{ scope_seq: unknown }>(
      "SELECT scope_seq FROM principals WHERE id = $1",
      [actor],
    );
    const v = r.rows[0]?.scope_seq;
    scopeSeq = v === null || v === undefined ? undefined : Number(v);
  }
  return { actor, user, readable, frozen, deleted, scopeSeq, live, covers };
}

/** The deletions by confirmation seq and by ID: whether each is a whole slot's. */
async function deletionKinds(
  tx: ReadTx,
): Promise<{ bySeq: Map<number, boolean>; byId: Map<string, boolean> }> {
  const r = await tx.query<{ id: string; confirmed_seq: unknown; kind: string }>(
    "SELECT id, confirmed_seq, kind FROM deletions",
  );
  const bySeq = new Map<number, boolean>();
  const byId = new Map<string, boolean>();
  for (const d of r.rows) {
    bySeq.set(Number(d.confirmed_seq), d.kind === "slot");
    byId.set(d.id, d.kind === "slot");
  }
  return { bySeq, byId };
}

/** The deletion a deletion head belongs to, by its own seq or its `target.deletion`. */
async function wholeSlotHead(
  tx: ReadTx,
  h: Head,
  kinds: { bySeq: Map<number, boolean>; byId: Map<string, boolean> },
): Promise<boolean> {
  if (h.type === "deletion.confirmed") return kinds.bySeq.get(h.seq) === true;
  const t = await tx.query<{ body: string }>(
    "SELECT body FROM log_content WHERE seq = $1 AND path = 'target'",
    [h.seq],
  );
  const target = JSON.parse(t.rows[0]?.body ?? "{}") as Record<string, unknown>;
  if (h.type === "deletion.executed" && wholeSlotTarget(h.type, target as never)) return true;
  const id = target["deletion"];
  return typeof id === "string" && kinds.byId.get(id) === true;
}

/** One source of heads, read in pages by its own index (02-architecture §8). */
interface Source {
  readonly where: string;
  readonly params: readonly unknown[];
}

const HEAD_COLUMNS = "seq, type, at, actor, slot, (header::jsonb ->> 'v')::int AS v";
const DELETIONS = `type IN ('${DELETION_TYPES.join("', '")}')`;

/**
 * The sources of `c`'s heads: each readable slot's `(slot, seq)` range; each frozen slot's and
 * each slot deleted whole's deletion heads; the heads with no slot, for a user session; a
 * connection's latest range change. Each is read by an index of its own, so a read costs by the
 * heads it takes and the number of sources, not by the length of the log.
 */
function sourcesOf(
  c: Caller,
  slots: { readable: readonly string[]; frozen: readonly string[]; deleted: readonly string[] },
): Source[] {
  const out: Source[] = slots.readable.map((s) => ({
    where: "slot = $1 AND seq = op",
    params: [s],
  }));
  for (const s of [...slots.frozen, ...slots.deleted])
    out.push({ where: `slot = $1 AND seq = op AND ${DELETIONS}`, params: [s] });
  if (c.user) out.push({ where: "slot IS NULL AND seq = op", params: [] });
  if (!c.user && c.scopeSeq !== undefined)
    out.push({ where: "seq = $1 AND seq = op", params: [c.scopeSeq] });
  return out;
}

const toHead = (h: {
  seq: unknown;
  type: string;
  at: string;
  actor: string;
  slot: string | null;
  v: unknown;
}): Head => ({
  seq: Number(h.seq),
  type: h.type,
  at: h.at,
  actor: h.actor,
  slot: h.slot,
  v: Number(h.v ?? 1),
});

/**
 * The heads of `sources`, merged in order of `seq` (`asc`: above `bound` and at most `upto`;
 * `desc`: below `bound`), taken one at a time: each source is read a page at a time as it is used.
 */
async function* merged(
  tx: ReadTx,
  sources: readonly Source[],
  order: "asc" | "desc",
  bound: number,
  upto = Number.MAX_SAFE_INTEGER,
  PAGE = 100,
): AsyncGenerator<Head> {
  const asc = order === "asc";
  const cursors = sources.map((src) => ({ src, buf: [] as Head[], from: bound, done: false }));
  const fill = async (c: (typeof cursors)[number]) => {
    const n = c.src.params.length;
    const r = await tx.query<Parameters<typeof toHead>[0]>(
      `SELECT ${HEAD_COLUMNS} FROM log_events
        WHERE ${c.src.where} AND seq ${asc ? ">" : "<"} $${n + 1}${asc ? ` AND seq <= $${n + 2}` : ""}
        ORDER BY seq ${asc ? "ASC" : "DESC"} LIMIT ${PAGE}`,
      [...c.src.params, c.from, ...(asc ? [upto] : [])] as never,
    );
    c.buf = r.rows.map(toHead);
    if (c.buf.length < PAGE) c.done = true;
    const last = c.buf.at(-1);
    if (last !== undefined) c.from = last.seq;
  };
  for (const c of cursors) await fill(c);
  let previous: number | undefined;
  for (;;) {
    let best: (typeof cursors)[number] | undefined;
    for (const c of cursors) {
      const h = c.buf[0];
      if (h === undefined) continue;
      const b = best?.buf[0];
      if (b === undefined || (asc ? h.seq < b.seq : h.seq > b.seq)) best = c;
    }
    if (best === undefined) return;
    const h = best.buf.shift() as Head;
    if (best.buf.length === 0 && !best.done) await fill(best);
    // A head found in two sources is taken once.
    if (h.seq === previous) continue;
    previous = h.seq;
    yield h;
  }
}

/**
 * Whether head `h` is an entry for `c` (types §4.11), from the source it came by: a deletion head
 * of a slot frozen or deleted whole is one only when it is that whole slot's deletion's own.
 */
async function isEntry(
  tx: ReadTx,
  c: Caller,
  h: Head,
  includePrincipals: boolean,
  kinds: { bySeq: Map<number, boolean>; byId: Map<string, boolean> },
): Promise<boolean> {
  const kind = KIND_OF[h.type];
  if (kind === undefined) return false;
  if (h.type === "slot.policy_set" && h.v < 2) return false;
  if (h.slot === null) {
    if (h.type === "principal.scope_changed" && !c.user) return h.seq === c.scopeSeq;
    return c.user && includePrincipals;
  }
  const frozen = c.frozen.includes(h.slot);
  const deleted = c.deleted.includes(h.slot);
  if (frozen || deleted) {
    if (!(DELETION_TYPES as readonly string[]).includes(h.type)) return false;
    if (!(await wholeSlotHead(tx, h, kinds))) return false;
    // Once carried out, a whole slot's deletion entries are a user session's only.
    if (deleted) return c.user;
    return h.type !== "deletion.executed" || c.user;
  }
  return true;
}

/** The caller's end: the log's last event for a user session; its visible end for a connection. */
async function endOf(
  tx: ReadTx,
  c: Caller,
  kinds: { bySeq: Map<number, boolean>; byId: Map<string, boolean> },
): Promise<number> {
  if (c.user) {
    const r = await tx.query<{ n: unknown }>("SELECT max(seq) AS n FROM log_events");
    return Number(r.rows[0]?.n ?? 0);
  }
  let end = c.scopeSeq ?? 0;
  // The latest entry among the heads of its readable slots and the frozen slots' deletion heads,
  // walked back from the newest (most heads there are entries).
  const sources = sourcesOf(
    { ...c, scopeSeq: undefined },
    { readable: c.readable, frozen: c.frozen, deleted: [] },
  );
  for await (const h of merged(tx, sources, "desc", Number.MAX_SAFE_INTEGER)) {
    if (h.seq <= end) break;
    if (await isEntry(tx, c, h, false, kinds)) {
      end = h.seq;
      break;
    }
  }
  return end;
}

function activityPositionOf(v: unknown, param: string): ActivityPosition {
  if (!isObj(v)) throw invalid("malformed", param);
  for (const k of keysOf(v))
    if (k !== "seq" && k !== "restore_count") throw invalid("malformed", param);
  const seq = get(v, "seq");
  const rc = get(v, "restore_count");
  if (typeof seq !== "number" || !Number.isSafeInteger(seq) || seq < 0)
    throw invalid("malformed", `${param}.seq`);
  if (typeof rc !== "number" || !Number.isSafeInteger(rc) || rc < 0)
    throw invalid("malformed", `${param}.restore_count`);
  return { seq, restore_count: rc };
}

/** A slot's current compiled definition. */
async function compiledNow(tx: ReadTx, slot: string): Promise<CompiledSchema | undefined> {
  const r = await tx.query<{ body: string }>(
    `SELECT c.body FROM schema_versions v JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled'
      WHERE v.slot_id = $1 AND v.state = 'current'`,
    [slot],
  );
  const body = r.rows[0]?.body;
  return body === undefined ? undefined : (JSON.parse(body) as CompiledSchema);
}

/** The event types other than writes whose blocks tell the tables an operation touches. */
const TABLE_TYPES = new Set([
  "item.resolved",
  "schema.switched",
  "deletion.confirmed",
  "deletion.cancelled",
  "deletion.executed",
  "slot.removed",
  "values.resettled",
]);

/** An entry's details from its operation's events. */
async function entryOf(
  tx: ReadTx,
  c: Caller,
  h: Head,
  names: Map<string, string | null>,
  tableNames: (slot: string) => Promise<Map<string, string>>,
): Promise<ActivityEntry> {
  const kind = KIND_OF[h.type] as ActivityKind;
  const events = (
    await tx.query<{
      seq: unknown;
      type: string;
      op: unknown;
      at: string;
      actor: string;
      slot: string | null;
    }>(
      `SELECT seq, type, op, at, actor, slot FROM log_events
        WHERE op = $1 AND type IN ('${[...TABLE_TYPES].join("', '")}') ORDER BY seq`,
      [h.seq],
    )
  ).rows;
  const touched = new Set<string>();
  // The writes' target tables: an index column of their events, distinct, no block read.
  for (const r of (
    await tx.query<{ t: string }>(
      `SELECT DISTINCT target_table AS t FROM log_events
        WHERE op = $1 AND type IN ('write.base', 'write.derived') AND target_table IS NOT NULL`,
      [h.seq],
    )
  ).rows)
    touched.add(r.t);
  // The other events that touch tables: a switch, a deletion, a resolution, a slot's removal.
  for (const e of events) {
    if (!TABLE_TYPES.has(e.type)) continue;
    const ev: ActivityEvent = {
      type: e.type,
      seq: Number(e.seq) as Seq,
      op: Number(e.op) as Seq,
      at: e.at,
      actor: e.actor,
      slot: e.slot ?? undefined,
      present: await activityBlocksOf(tx, Number(e.seq) as Seq),
    };
    const ch = await tableActivityOf(tx, ev, { entry: true });
    for (const t of [...ch.touch, ...ch.drop]) touched.add(t);
  }
  // The items the operation created, merged into or closed: their `target.item`, in one read.
  const itemIds = (
    await tx.query<{ item: string | null }>(
      `SELECT c.body::jsonb ->> 'item' AS item FROM log_events e
         JOIN log_content c ON c.seq = e.seq AND c.path = 'target'
        WHERE e.op = $1 AND e.type IN ('item.created', 'item.merged', 'item.resolved', 'item.superseded')`,
      [h.seq],
    )
  ).rows.flatMap((r) => (typeof r.item === "string" ? [r.item] : []));
  const tables: { table_id: string; name?: string }[] = [];
  const now = h.slot === null ? new Map<string, string>() : await tableNames(h.slot);
  for (const t of [...touched].sort()) {
    const name = now.get(t);
    tables.push(name === undefined ? { table_id: t } : { table_id: t, name });
  }
  let itemCount: number | undefined;
  if (h.type === "write.head") {
    // The ops that went into the event: one `ops/<i>/target` each (metadata, never cleared); an
    // op unchanged or skipped by its external key has none, though `request.op_count` counts it.
    const r = await tx.query<{ n: unknown }>(
      "SELECT count(*) AS n FROM log_content WHERE seq = $1 AND path ~ '^ops/[0-9]+/target$'",
      [h.seq],
    );
    itemCount = Number(r.rows[0]?.n ?? 0);
  } else if (h.type === "values.resettled") {
    // The rows it lists; one that settles derived partitions only lists none.
    const r = await tx.query<{ n: unknown }>(
      "SELECT count(*) AS n FROM log_content WHERE seq = $1 AND path LIKE 'rows/%'",
      [h.seq],
    );
    itemCount = Number(r.rows[0]?.n ?? 0);
  } else if (h.type === "item.resolved") itemCount = 1;
  else if (h.type === "deletion.confirmed" || h.type === "deletion.cancelled") {
    const r = await tx.query<{ n: unknown }>(
      "SELECT count(*) AS n FROM log_content WHERE seq = $1 AND path ~ '^results/[0-9]+/target$'",
      [h.seq],
    );
    const n = Number(r.rows[0]?.n ?? 0);
    if (n > 0 || !(await isWholeSlotConfirmation(tx, h))) itemCount = n;
  }
  let itemKinds: string[] | undefined;
  if (itemIds.length > 0) {
    const r = await tx.query<{ type: string }>(
      "SELECT DISTINCT type FROM pending_items WHERE id = ANY($1) ORDER BY type",
      [itemIds] as never,
    );
    if (r.rows.length > 0) itemKinds = r.rows.map((x) => x.type);
  }
  const { kind: actorKind, named } = byPrincipalKind(h.actor, {
    user: { kind: "user", named: false },
    connection: { kind: "connection", named: true },
    member: { kind: "member", named: true },
    system: { kind: "system", named: false },
  } as const);
  if (named && !names.has(h.actor)) {
    const r = await tx.query<{ name: string | null }>("SELECT name FROM principals WHERE id = $1", [
      h.actor,
    ]);
    names.set(h.actor, r.rows[0]?.name ?? null);
  }
  const name = named ? names.get(h.actor) : null;
  const live = h.slot === null ? undefined : c.live.get(h.slot);
  return {
    seq: h.seq,
    at: h.at,
    slot_id: h.slot,
    ...(live !== undefined && !live.frozen ? { slot: live.name } : {}),
    actor: {
      id: h.actor,
      kind: actorKind,
      ...(typeof name === "string" ? { name } : {}),
    },
    kind,
    event_type: h.type,
    tables,
    ...(itemCount !== undefined ? { item_count: itemCount } : {}),
    ...(itemKinds !== undefined ? { item_kinds: itemKinds } : {}),
  };
}

/** A whole slot's deletion head: its count is not given (types §4.11). */
async function isWholeSlotConfirmation(tx: ReadTx, h: Head): Promise<boolean> {
  const r = await tx.query<{ kind: string }>(
    h.type === "deletion.confirmed"
      ? "SELECT kind FROM deletions WHERE confirmed_seq = $1"
      : `SELECT d.kind FROM deletions d JOIN log_content c ON c.seq = $1 AND c.path = 'target'
          WHERE d.id = (c.body::jsonb ->> 'deletion')`,
    [h.seq],
  );
  return r.rows[0]?.kind === "slot";
}

/**
 * When each table of `slot` last changed, by table ID: the `last_at` that the `tables` mode gives
 * (12-artifacts/03-evaluation «Results», `tables_changed_at`). A table that never changed, and a
 * linked one, has none. The caller has checked that the slot may be read.
 */
export async function tablesChangedAt(
  tx: ReadTx,
  slot: string,
): Promise<ReadonlyMap<string, string>> {
  const { rows } = await tx.query<{ table_id: string; at: string }>(
    "SELECT table_id, at FROM table_activity WHERE slot_id = $1",
    [slot],
  );
  return new Map(rows.map((r) => [r.table_id, r.at]));
}

/** `activity` as `actor`, seeing `visibility` (04-contract section 10). */
export async function activityInTx(
  tx: ReadTx,
  input: {
    readonly actor: string;
    readonly visibility: Visibility;
    readonly params: unknown;
    /** Tests only: the heads one read scans at most, and the rows a source is read by at a time. */
    readonly tuning?: { readonly scan?: number; readonly page?: number };
  },
): Promise<ActivityFeedResult | ActivityTablesResult> {
  const SCAN = input.tuning?.scan ?? ACTIVITY_SCAN;
  const params = input.params ?? {};
  if (!isObj(params)) throw invalid("malformed", "");
  const mode = has(params, "mode") ? get(params, "mode") : "feed";
  if (mode !== "feed" && mode !== "tables") throw invalid("malformed", "mode");
  const keys = mode === "feed" ? FEED_KEYS : TABLES_KEYS;
  for (const k of keysOf(params)) if (!keys.has(k)) throw invalid("malformed", k);
  const c = await callerOf(tx, input.actor, input.visibility);
  const kinds = await deletionKinds(tx);
  const rc = await restoreCount(tx);
  const end = await endOf(tx, c, kinds);
  const checkRestore = (p: ActivityPosition) => {
    if (p.restore_count !== rc)
      throw new ReadError("handle_expired", "the position is of another restore", {
        reason: "restored",
        current: { seq: end, restore_count: rc },
      } as never);
  };
  // The restore count of a position is checked first (04-contract section 10 `activity`).
  for (const k of ["after", "before"])
    if (has(params, k) && get(params, k) !== "end")
      checkRestore(activityPositionOf(get(params, k), k));
  /** A slot named by the caller: live, and its ID. */
  const slotNamed = (v: unknown): { id: string; frozen: boolean } => {
    if (typeof v !== "string" || v === "") throw invalid("malformed", "slot");
    // A string of the shape of a slot ID is one, never a name (04-contract «slot»).
    const asId = isId("slot", v);
    // A frozen slot by its ID only: by its name it is as a slot that does not exist (03-deletion
    // «During the grace period»).
    for (const [id, l] of c.live)
      if ((asId ? id === v : !l.frozen && fold(l.name) === fold(v)) && c.covers(id))
        return { id, frozen: l.frozen };
    throw new ReadError("not_found", "no such slot", { reason: "slot", param: "slot" });
  };

  if (mode === "tables") {
    if (!has(params, "slot")) throw invalid("missing", "slot");
    const s = slotNamed(get(params, "slot"));
    if (s.frozen)
      throw new ReadError("not_found", "no such slot", { reason: "slot", param: "slot" });
    const after = has(params, "after")
      ? activityPositionOf(get(params, "after"), "after")
      : undefined;
    if (after !== undefined) checkRestore(after);
    const live = c.live.get(s.id) as { name: string; sv: number };
    const base = {
      mode: "tables" as const,
      slot: live.name,
      slot_id: s.id,
      restore_count: rc,
      head_seq: end,
      sv: live.sv,
    };
    if (after !== undefined && after.seq > end) {
      if (c.user) throw invalid("malformed", "after");
      return { ...base, tables: [] };
    }
    const compiled = await compiledNow(tx, s.id);
    const byId = new Map(
      (compiled?.tables ?? []).filter(hasPhysicalTable).map((t) => [t.id, t] as const),
    );
    const rows = (
      await tx.query<{ table_id: string; last_op: unknown; at: string; actor: string }>(
        `SELECT table_id, last_op, at, actor FROM table_activity
          WHERE slot_id = $1 AND last_op > $2 ORDER BY last_op DESC, table_id`,
        [s.id, after?.seq ?? 0],
      )
    ).rows;
    return {
      ...base,
      tables: rows.flatMap((r) => {
        const t = byId.get(r.table_id as never);
        if (t === undefined) return [];
        return [
          {
            table_id: r.table_id,
            table: t.name,
            kind: t.kind === "derived" ? ("derived" as const) : ("base" as const),
            last_op: Number(r.last_op),
            last_at: r.at,
            last_actor: r.actor,
          },
        ];
      }),
    };
  }

  // feed
  const order = has(params, "order") ? get(params, "order") : "asc";
  if (order !== "asc" && order !== "desc") throw invalid("malformed", "order");
  if (order === "desc" && has(params, "after")) throw invalid("mutually_exclusive", "after");
  if (order === "asc" && has(params, "before")) throw invalid("mutually_exclusive", "before");
  let limit = LIMIT_DEFAULT;
  if (has(params, "limit")) {
    const v = get(params, "limit");
    if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 1 || v > LIMIT_MAX)
      throw invalid("malformed", "limit");
    limit = v;
  }
  if (has(params, "wait_ms")) {
    const v = get(params, "wait_ms");
    if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 0 || v > WAIT_MAX)
      throw invalid("malformed", "wait_ms");
    if (v > 0 && order === "desc") throw invalid("mutually_exclusive", "wait_ms");
    // The wait is the surfaces' (05-surfaces section 14): a read here is one read.
  }
  let includePrincipals = false;
  if (has(params, "include_principals")) {
    const v = get(params, "include_principals");
    if (typeof v !== "boolean") throw invalid("malformed", "include_principals");
    if (v && !c.user)
      throw new ReadError("insufficient_scope", "include_principals is for user sessions", {
        required_scope: "user_session",
      } as never);
    includePrincipals = v;
  }
  let exclude: string | undefined;
  if (has(params, "exclude_actor")) {
    const v = get(params, "exclude_actor");
    if (v === "self") exclude = c.actor;
    else if (typeof v === "string" && (isId("user", v) || isId("connection", v) || v === "system"))
      exclude = v;
    else throw invalid("malformed", "exclude_actor");
  }
  // The slots scanned: the caller's, or the one it names.
  let slots = { readable: c.readable, frozen: c.frozen, deleted: c.deleted };
  let caller = c;
  if (has(params, "slot")) {
    const s = slotNamed(get(params, "slot"));
    if (!s.frozen && !c.readable.includes(s.id))
      throw new ReadError("not_found", "no such slot", { reason: "slot", param: "slot" });
    // Only that slot: a frozen one's deletion heads, or a visible one's heads. A user session's
    // heads with no slot are left out; a connection's own range change is not.
    slots = s.frozen
      ? { readable: [], frozen: [s.id], deleted: [] }
      : { readable: [s.id], frozen: [], deleted: [] };
    caller = { ...c, user: false, scopeSeq: c.user ? undefined : c.scopeSeq };
  }

  let from: number;
  let readFrom: ActivityPosition;
  if (order === "asc") {
    const a = has(params, "after") ? get(params, "after") : undefined;
    if (a === "end") from = end;
    else if (a === undefined) from = 0;
    else {
      const p = activityPositionOf(a, "after");
      checkRestore(p);
      if (p.seq > end) {
        if (c.user) throw invalid("malformed", "after");
        // A connection's position beyond its visible end reads as empty and is echoed back.
        return {
          mode: "feed",
          restore_count: rc,
          head_seq: end,
          entries: [],
          next_position: p,
          has_more: false,
        };
      }
      from = p.seq;
    }
    readFrom = { seq: a === undefined ? end : from, restore_count: rc };
  } else {
    const b = has(params, "before")
      ? activityPositionOf(get(params, "before"), "before")
      : undefined;
    if (b !== undefined) checkRestore(b);
    from = b === undefined || b.seq > end ? end + 1 : b.seq;
    readFrom = { seq: b === undefined ? 0 : Math.min(b.seq, end), restore_count: rc };
  }

  // A connection reads no head beyond its visible end: what it cannot see stays unseen. In the
  // logs the kernel writes today every head a connection scans is an entry for it, so this bound
  // changes nothing yet. It is kept for the clean-up's tombstone of #1114 (`deletion.executed`,
  // reason `left_in_entries`, a user session's only, with no tables): a head in a readable slot
  // that is no entry for a connection, which would otherwise carry its next_position and
  // has_more past its visible end. The first of the two to be merged adds the test pinning it.
  const heads = merged(
    tx,
    sourcesOf(caller, slots),
    order,
    from,
    c.user ? Number.MAX_SAFE_INTEGER : end,
    input.tuning?.page,
  );
  const entries: ActivityEntry[] = [];
  const names = new Map<string, string | null>();
  const tableNameCache = new Map<string, Map<string, string>>();
  const tableNames = async (slot: string) => {
    let m = tableNameCache.get(slot);
    if (m === undefined) {
      // A table's name only while it exists: in a live slot that is not frozen.
      const live = c.live.get(slot);
      const compiled = live === undefined || live.frozen ? undefined : await compiledNow(tx, slot);
      m = new Map((compiled?.tables ?? []).map((t) => [t.id, t.name] as const));
      tableNameCache.set(slot, m);
    }
    return m;
  };
  let last: Head | undefined;
  let stopped = false;
  let scanned = 0;
  for await (const h of heads) {
    if (scanned === SCAN || entries.length === limit) {
      // One more head there: the scan stopped before the end.
      stopped = true;
      break;
    }
    scanned++;
    last = h;
    if (!(await isEntry(tx, c, h, includePrincipals, kinds))) continue;
    // What asks for a new baseline is never left out: a connection's own range change, and a
    // whole slot's deletion confirmed or cancelled.
    const baseline =
      (!c.user && h.type === "principal.scope_changed" && h.slot === null) ||
      ((h.type === "deletion.confirmed" || h.type === "deletion.cancelled") &&
        (await wholeSlotHead(tx, h, kinds)));
    if (exclude !== undefined && h.actor === exclude && !baseline) continue;
    entries.push(await entryOf(tx, c, h, names, tableNames));
  }
  let next: ActivityPosition = last === undefined ? readFrom : { seq: last.seq, restore_count: rc };
  // A connection that got no entry learns no position beyond its visible end.
  if (!c.user && entries.length === 0 && next.seq > end) next = { seq: end, restore_count: rc };
  return {
    mode: "feed",
    restore_count: rc,
    head_seq: end,
    entries,
    next_position: next,
    has_more: stopped,
  };
}
