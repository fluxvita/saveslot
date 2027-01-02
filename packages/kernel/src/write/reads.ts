// What the write pipeline reads from the state, in the caller's transaction: the slots and their
// compiled definitions, a row's or entity's events (to rebuild what `judge` needs), the open
// pending items on it, the `ver` / `sv` taken from the caller's own earlier writes, and the request
// key index.

import type {
  CompiledSchema,
  CompiledTable,
  FieldId,
  ItemId,
  JsonValue,
  OpNumber,
  Seq,
  SlotId,
} from "@fluxvita/saveslot-contract-core";
import { SCHEMA_CHANGE_CONFIRM, SELFCHECK_TASK } from "@fluxvita/saveslot-contract-core";
import { slotVersions } from "../apply/shapes.ts";
import { FieldVisibilityNotImplemented, type Visibility, visibleTables } from "../request/index.ts";
import type { ReadTx } from "../store/ports.ts";
import {
  READABLE_CONTENT,
  rawContentOf,
  readableContentOf,
  taskKnown,
  taskOfOperation,
} from "../store/readable-content.ts";
import { rowNamedBy } from "../store/restating.ts";
import { tableIdOf, versionOpsApart } from "../store/version-ops.ts";
import { WriteError } from "./errors.ts";
import { type CreationMark, heldCreation, lastCreation, type StoredEvent } from "./record.ts";

/** The versions of a version-table row `v` (../store/version-ops.ts). */

export interface SlotRow {
  readonly slot: SlotId;
  readonly name: string;
  readonly timezone: string;
  readonly sv: number;
  readonly policyVersion: number;
  /**
   * The current policy's `undo_revoke_others` is `user_confirms` (09 §5.4: a policy without the
   * key is `apply`). A write is judged by the policy in effect when it is written.
   */
  readonly confirmsOthers: boolean;
  /**
   * The current policy's `user_session_only` holds a `schema_change` item's `confirm` (09 §5.4;
   * decision record schema-change-confirm-by-user-session.md §3): only a user session confirms a
   * schema change in this slot. Judged by the policy in effect at the `resolve`.
   */
  readonly schemaConfirmsByUser: boolean;
  readonly compiled: CompiledSchema;
}

/** A slot the caller can see, with the tables of it in range. */
export interface SeenSlot extends SlotRow {
  readonly tables: readonly CompiledTable[];
}

/**
 * The slots with a current definition the caller can see (04-contract §12), each with its tables
 * in range: a write resolves names within these only, as a read does.
 */
export async function visibleSlotRows(tx: ReadTx, visibility: Visibility): Promise<SeenSlot[]> {
  const out: SeenSlot[] = [];
  for (const s of await readSlots(tx)) {
    let tables: readonly CompiledTable[] | undefined;
    try {
      tables = visibleTables(visibility, s.slot, s.compiled.tables);
    } catch (e) {
      if (e instanceof FieldVisibilityNotImplemented) {
        throw new WriteError("internal", e.message, { reason: "not_implemented" });
      }
      throw e;
    }
    if (tables !== undefined) out.push({ ...s, tables });
  }
  return out;
}

/** The slots with a current definition. */
export async function readSlots(tx: ReadTx): Promise<SlotRow[]> {
  const r = await tx.query<{
    id: string;
    name: string;
    timezone: string;
    current_sv: unknown;
    policy_version: unknown;
    body: string | null;
    policy: string | null;
  }>(
    `SELECT s.id, s.name, s.timezone, s.current_sv, s.policy_version, c.body, p.body AS policy
     FROM slots s JOIN schema_versions v ON v.slot_id = s.id AND v.state = 'current'
     JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled'
     LEFT JOIN ${READABLE_CONTENT} p ON p.seq = s.policy_seq AND p.path = 'policy'
     WHERE s.frozen_by IS NULL
     ORDER BY s.id`,
  );
  return r.rows
    .filter((x) => x.body !== null)
    .map((x) => ({
      slot: x.id as SlotId,
      name: x.name,
      timezone: x.timezone,
      sv: Number(x.current_sv),
      policyVersion: Number(x.policy_version ?? 1),
      confirmsOthers:
        x.policy !== null &&
        (JSON.parse(x.policy) as { undo_revoke_others?: string }).undo_revoke_others ===
          "user_confirms",
      schemaConfirmsByUser: x.policy !== null && schemaConfirmsByUser(JSON.parse(x.policy)),
      compiled: JSON.parse(x.body as string) as CompiledSchema,
    }));
}

/**
 * Whether the `schema_change` item `item` takes away or changes what the user sees in the slot's
 * structure, whether its tables were written or not (decision record
 * schema-change-confirm-by-user-session.md §3, as revised): a change of its draft is `destructive`,
 * or drops a table or a field, or changes a field's type; or the draft's definition, against the
 * slot's current one, lacks a table, lacks a field (a base or linked table's by ID, a derived table's
 * output column by name, as its fields are numbered by position), or gives a field another type. A
 * derived table's rule losing an output column, and a linked table re-pointed to fewer fields, are
 * covered so. What `user_session_only` leaves to the user: agents may add; removing and changing are
 * the user's. Anything it cannot read counts as covered: the check fails closed.
 */
export async function schemaItemRemoves(tx: ReadTx, item: string): Promise<boolean> {
  const r = await tx.query<{ slot: string; changes: string | null; compiled: string | null }>(
    `SELECT p.slot_id AS slot, ch.body AS changes, c.body AS compiled
     FROM pending_items p
     JOIN ${READABLE_CONTENT} t ON t.path = 'target' AND t.body IS NOT NULL AND (t.body::jsonb ->> 'item') = p.id
     JOIN log_events ie ON ie.seq = t.seq AND ie.type = 'item.created'
     JOIN schema_versions v ON v.slot_id = p.slot_id AND v.draft_id = (t.body::jsonb ->> 'draft')
     JOIN ${READABLE_CONTENT} ch ON ch.seq = v.compiled_seq AND ch.path = 'changes'
     JOIN ${READABLE_CONTENT} c ON c.seq = v.compiled_seq AND c.path = 'compiled'
     WHERE p.id = $1`,
    [item],
  );
  const row = r.rows[0];
  if (row === undefined || row.changes === null || row.compiled === null) return true;
  const changes = JSON.parse(row.changes) as unknown;
  if (!Array.isArray(changes)) return true;
  if (
    (changes as { destructive?: unknown; change?: unknown }[]).some(
      (c) => c.destructive === true || TAKES_AWAY.has(String(c.change)),
    )
  )
    return true;
  const now = (await readSlots(tx)).find((s) => s.slot === row.slot)?.compiled;
  const next = JSON.parse(row.compiled) as CompiledSchema;
  if (now === undefined || !Array.isArray(next?.tables)) return true;
  type Field = { readonly id?: string; readonly name?: string; readonly type?: string };
  for (const was of now.tables) {
    const is = next.tables.find((t) => t.id === was.id);
    if (is === undefined) return true;
    const key = (f: Field) => (was.kind === "derived" ? f.name : f.id);
    const after = new Map(((is.fields ?? []) as readonly Field[]).map((f) => [key(f), f]));
    for (const f of (was.fields ?? []) as readonly Field[]) {
      const g = after.get(key(f));
      if (g === undefined || g.type !== f.type) return true;
    }
  }
  return false;
}

/** The change codes that take something away or change it, whatever `destructive` says. */
const TAKES_AWAY: ReadonlySet<string> = new Set(["drop_table", "drop_field", "change_type"]);

/** Whether a policy block's `user_session_only` holds a `schema_change` item's `confirm`. */
export function schemaConfirmsByUser(policy: unknown): boolean {
  const only = (policy as { user_session_only?: unknown } | null)?.user_session_only;
  return (
    Array.isArray(only) &&
    only.some(
      (e) =>
        (e as { type?: unknown }).type === SCHEMA_CHANGE_CONFIRM.type &&
        (e as { decision?: unknown }).decision === SCHEMA_CHANGE_CONFIRM.decision,
    )
  );
}

/** How `rowEvents` reads the log's blocks. */
export interface RowEventsOptions {
  /**
   * Read the blocks pending deletions list, as stored (default: read no more, 09 §5.9). Only a
   * deletion's or a cancellation's replay passes it: it replays the row from every contribution,
   * those other pending deletions list included (each deletion lists its own in full), and a
   * cancellation those of the deletion it cancels. Every call passing it is named in
   * content-readers.test.ts.
   */
  readonly includePendingDeletionBlocks?: boolean;
  /**
   * Of an operation's head event, read only the blocks outside `ops/` and those of the row's own
   * ops (`ops/<i>/…`, `i` from the row's `write.base` of that operation): a row written by a
   * request of many ops does not read every op's blocks (#500). A head with no `write.base` of the
   * row, or with one that has no `op_index` (written by a `resolve`), is read whole. For a caller that reads only its own ops of a head (`decodeRecords`).
   */
  readonly ownOpsOnly?: boolean;
}

/**
 * The blocks of the events given, by their sequence numbers, as everything but a deletion's replay
 * reads them: `log_content`'s primary key `(seq, path)` finds them, so the cost is the events' blocks,
 * not the log's. (Joined with `log_events` on another column instead, the planner scans the whole of
 * `log_content`.) Blocks a deletion cleared, and blocks a pending deletion lists, are left out. In the
 * order of sequence number and path, as the log's own read (../log/log.ts `readEvents`): a receipt
 * takes its objects' key order from its blocks' order, and a replayed receipt gives the first one's
 * (04-contract §14), whatever order the database would scan them in.
 */
export const BLOCKS_OF_EVENTS_SQL = `SELECT seq, path, body FROM ${readableContentOf("$1")} c WHERE body IS NOT NULL ORDER BY seq, path COLLATE "C"`;

/**
 * The events `where` selects, in order, with their blocks. `paths`: read only the blocks outside
 * `ops/` and those whose `<seq>|<path>` is `LIKE` one of them (`RowEventsOptions.ownOpsOnly`).
 */
export async function eventsAt(
  tx: ReadTx,
  where: string,
  args: readonly unknown[],
  o: RowEventsOptions = {},
  paths?: readonly string[],
): Promise<StoredEvent[]> {
  const heads = await tx.query<{ seq: unknown; type: string; op: unknown }>(
    `SELECT seq, type, op FROM log_events WHERE ${where} ORDER BY seq`,
    args as never,
  );
  if (heads.rows.length === 0) return [];
  const seqs = heads.rows.map((h) => Number(h.seq));
  const only =
    paths === undefined
      ? undefined
      : `x.path NOT LIKE 'ops/%' OR (x.seq::text || '|' || x.path) LIKE ANY(CAST($2 AS text[]))`;
  const blocks = await tx.query<{ seq: unknown; path: string; body: string | null }>(
    o.includePendingDeletionBlocks === true
      ? `SELECT seq, path, body FROM ${rawContentOf("$1", only)} c WHERE body IS NOT NULL ORDER BY seq, path COLLATE "C"`
      : only === undefined
        ? BLOCKS_OF_EVENTS_SQL
        : `SELECT seq, path, body FROM ${readableContentOf("$1", only)} c WHERE body IS NOT NULL ORDER BY seq, path COLLATE "C"`,
    (paths === undefined ? [seqs] : [seqs, [...paths]]) as never,
  );
  const by = new Map<number, Record<string, unknown>>();
  for (const b of blocks.rows) {
    const s = Number(b.seq);
    const m = by.get(s) ?? Object.create(null);
    m[b.path] = JSON.parse(b.body as string) as JsonValue;
    by.set(s, m);
  }
  return heads.rows.map((h) => ({
    header: {
      type: h.type,
      seq: Number(h.seq) as Seq,
      op: Number(h.op) as OpNumber,
    },
    blocks: by.get(Number(h.seq)) ?? {},
  }));
}

/**
 * The events `decodeRecords` reads for a row or entity: its `write.base` and pending item events,
 * the head events of those operations, and the `item.resolved` events on its items (a decision
 * that writes nothing has no event on the row).
 */
export async function rowEvents(
  tx: ReadTx,
  table: string,
  row: string,
  o: RowEventsOptions = {},
): Promise<StoredEvent[]> {
  const rowOwn = await eventsAt(
    tx,
    "target_table = $1 AND target_row = $2 AND type IN ('write.base', 'item.created')",
    [table, row],
    o,
  );
  const items = [
    ...new Set(
      rowOwn
        .filter((e) => e.header.type === "item.created")
        .map((e) => (e.blocks["target"] as { item: ItemId }).item),
    ),
  ];
  // Joins and resolutions of the row's items: their target names the item, not the row.
  // TODO(index): a lookup of an item's events without reading their targets.
  // A whole slot's deletion cancelled since closed the slot's open items at its confirmation and
  // its cancellation opened them again by its `restored_items`, no item event (09-event-format
  // «Deleting a whole slot»): the two cancel out, and its `item.superseded` events are none of
  // the row's, as if there had been no such deletion (03-deletion «Deleting a whole slot»). One
  // still pending, or carried out, leaves no slot to read a row of.
  const onItems =
    items.length === 0
      ? []
      : await eventsAt(
          tx,
          `type IN ('item.merged', 'item.refreshed', 'item.superseded', 'item.resolved') AND seq IN (SELECT c.seq FROM log_content c
             WHERE c.path = 'target' AND c.body IS NOT NULL AND (c.body::jsonb ->> 'item') = ANY($1))
             AND NOT EXISTS (SELECT 1 FROM deletions d WHERE d.kind = 'slot' AND d.state = 'cancelled'
               AND d.confirmed_seq = log_events.op)`,
          [items],
          o,
        );
  const ops = [
    ...new Set(
      [...rowOwn, ...onItems]
        .filter(
          (e) =>
            e.header.type === "write.base" ||
            e.header.type === "item.created" ||
            e.header.type === "item.merged",
        )
        .map((e) => e.header.op),
    ),
  ];
  // A head's own ops: the op index of each `write.base` of the row in that operation. One with no
  // `op_index` (a `resolve` writes it, 09 §5.7 `write.base`) names no op: that head is read whole.
  const own = new Map<number, Set<number> | "whole">();
  if (o.ownOpsOnly === true)
    for (const e of rowOwn)
      if (e.header.type === "write.base") {
        const i = (e.blocks["target"] as { op_index?: number } | undefined)?.op_index;
        const op = e.header.op ?? e.header.seq;
        const had = own.get(op);
        if (i === undefined || had === "whole") own.set(op, "whole");
        else own.set(op, (had ?? new Set<number>()).add(i));
      }
  const paths =
    o.ownOpsOnly === true
      ? ops.flatMap((op) => {
          const is = op === undefined ? undefined : own.get(op);
          return is === undefined || is === "whole"
            ? [`${op}|%`]
            : [...is].map((i) => `${op}|ops/${i}/%`);
        })
      : undefined;
  const heads = ops.length === 0 ? [] : await eventsAt(tx, "seq = ANY($1)", [ops], o, paths);
  const all = new Map<number, StoredEvent>();
  for (const e of [...rowOwn, ...onItems, ...heads]) all.set(e.header.seq, e);
  return [...all.values()].sort((a, b) => a.header.seq - b.header.seq);
}

/**
 * The heads of the operations that declared a premise for the row and are not among `events`: a
 * restatement of premises writes nothing to its row (09 §5.7), so `rowEvents` has not its head.
 */
export async function declaringHeads(
  tx: ReadTx,
  row: string,
  events: readonly StoredEvent[],
  o: RowEventsOptions = {},
): Promise<StoredEvent[]> {
  return eventsAt(
    tx,
    "seq IN (SELECT op FROM premise_decls WHERE dep_row = $1) AND seq <> ALL($2)",
    [row, events.map((e) => e.header.seq)],
    o,
  );
}

/** The table a row or entity was created in, if it was (`row_origins`). */
export async function rowTable(tx: ReadTx, row: string): Promise<string | undefined> {
  const r = await tx.query<{ table_id: string }>(
    "SELECT table_id FROM row_origins WHERE row_id = $1",
    [row],
  );
  return r.rows[0]?.table_id;
}

/** The table a row or entity was created in, and the write that did, as registered (`row_origins`). */
export async function registeredRow(
  tx: ReadTx,
  row: string,
): Promise<{ readonly table: string; readonly creation: Seq } | undefined> {
  const r = await tx.query<{ table_id: string; origin_seq: unknown }>(
    "SELECT table_id, origin_seq FROM row_origins WHERE row_id = $1",
    [row],
  );
  const x = r.rows[0];
  return x === undefined ? undefined : { table: x.table_id, creation: Number(x.origin_seq) as Seq };
}

/**
 * The write that first created a row or entity by what the log recorded of it, as `apply` registers
 * it: `target.created` of its writes, and `recreated/<k>` of the deletions and cancellations since,
 * one cancelled later included (09-event-format «`recreated/<k>`»). `at`: the event that
 * made it so, 0 when none did. `held`: the same without the marks 0.6.1 gave a second time
 * (`heldCreation`). All of it is metadata, which no deletion clears.
 */
export async function recordedCreation(
  tx: ReadTx,
  table: string,
  row: string,
): Promise<{
  readonly origin: Seq | undefined;
  readonly at: number;
  readonly held: Seq | undefined;
}> {
  const writes = await tx.query<{ seq: unknown; body: string | null }>(
    `SELECT e.seq, c.body FROM log_events e
     LEFT JOIN log_content c ON c.seq = e.seq AND c.path = 'target'
     WHERE e.type = 'write.base' AND e.target_table = $1 AND e.target_row = $2`,
    [table, row],
  );
  const own = new Set(writes.rows.map((x) => Number(x.seq)));
  const marks: CreationMark[] = writes.rows.flatMap((x) =>
    x.body !== null && JSON.parse(x.body).created === true
      ? [{ at: Number(x.seq), event: Number(x.seq), created: true }]
      : [],
  );
  const again = await tx.query<{ seq: unknown; body: string }>(
    `SELECT e.seq, c.body FROM log_events e
     JOIN log_content c ON c.seq = e.seq AND c.path LIKE 'recreated/%' AND c.body IS NOT NULL
     WHERE e.type IN ('deletion.confirmed', 'deletion.cancelled')`,
  );
  for (const x of again.rows) {
    const b = JSON.parse(x.body) as { event: number; created: boolean };
    if (own.has(b.event)) marks.push({ at: Number(x.seq), ...b });
  }
  return { ...lastCreation(marks), held: heldCreation(marks) };
}

/** The task a head event recorded (`task`), as SQL on head event `e`: NULL when it has none. */
// The task of the operation `e` heads, as readable (a data block: 09 §5.1).
const taskOf = taskOfOperation("e.seq");

/**
 * The operations of `actor` under the same task as the call (04-contract «Fallback»: a call with a
 * task counts only what it wrote under that task; a call without one only what it wrote without).
 */
const byCaller = (actorArg: string, taskArg: string) =>
  `e.actor = ${actorArg} AND ${taskOf} IS NOT DISTINCT FROM ${taskArg}::text`;

/** What a fallback found: the operation it takes from, or why there is none. */
export type Fallback<T> =
  | { readonly found: T; readonly op: OpNumber }
  | { readonly reason: "no_read" }
  | { readonly reason: "task_mismatch"; readonly readTask: string | null };

/**
 * `ver` taken from the caller's own write receipts (04-write-and-read «The version mark should be passed back»): the latest
 * operation of this connection, under the call's task, that changed the row's version table. Without
 * one, `task_mismatch` when it wrote the row under another task (or without one), `no_read`
 * otherwise; reads would be the other source, not kept in this version.
 */
export async function verFromWrite(
  tx: ReadTx,
  verTable: string,
  row: string,
  actor: string,
  task: string | null,
): Promise<Fallback<OpNumber>> {
  // A deletion the caller confirmed or cancelled is its own write of the row only where it changed
  // the row (`deletionChanges`): a cell it opened otherwise (a giver swapped) is not taken; one that
  // changed it without a cell is among the row's versions all the same (`deletion_versions`), so
  // the fallback takes it before the execution as after. Read a
  // page at a time, in order, until one is taken: a run of such deletions is skipped without
  // reading the caller's whole history on the row.
  const PAGE = 8;
  type Row = { v: unknown; type: string; read_task: string | null; same: boolean };
  let x: Row | undefined;
  for (let offset = 0; x === undefined; offset += PAGE) {
    const r = await tx.query<Row>(
      `SELECT DISTINCT x.v, e.type, ${taskOf} AS read_task, (${byCaller("$2", "$3")}) AS same
       FROM (SELECT v.rec_from AS v FROM "${verTable}" v
              WHERE v.row_id = $1 AND v.intent <> 'schema_switch'
             UNION SELECT d.op FROM deletion_versions d
              WHERE d.table_id = '${tableIdOf(verTable)}' AND d.row_id = $1) x
       JOIN log_events e ON e.seq = x.v
       WHERE e.actor = $2 AND ${taskKnown("e.seq")}
       ORDER BY same DESC, x.v DESC LIMIT ${PAGE} OFFSET ${offset}`,
      [row, actor, task],
    );
    for (const y of r.rows) {
      if (y.type === "deletion.confirmed" || y.type === "deletion.cancelled") {
        const v = Number(y.v);
        if ((await deletionChanges(tx, row, v - 1, v + 1)).length === 0) continue;
      }
      x = y;
      break;
    }
    if (r.rows.length < PAGE) break;
  }
  if (x === undefined) return { reason: "no_read" };
  if (!x.same) return { reason: "task_mismatch", readTask: x.read_task };
  return { found: Number(x.v) as OpNumber, op: Number(x.v) as OpNumber };
}

/** `sv` taken from the caller's own latest write on the slot, as for `ver`. */
export async function svFromWrite(
  tx: ReadTx,
  slot: string,
  actor: string,
  task: string | null,
): Promise<Fallback<number>> {
  const r = await tx.query<{
    seq: unknown;
    body: string | null;
    read_task: string | null;
    same: boolean;
  }>(
    `SELECT e.seq, c.body, ${taskOf} AS read_task, (${byCaller("$2", "$3")}) AS same
     FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path = 'request'
     -- A write head's request is metadata no deletion lists (09 §5.9: only a source's is).
     WHERE e.type = 'write.head' AND e.slot = $1 AND e.actor = $2
       AND ${taskKnown("e.seq")}
     ORDER BY (${byCaller("$2", "$3")}) DESC, e.seq DESC LIMIT 1`,
    [slot, actor, task],
  );
  const x = r.rows[0];
  if (x === undefined || x.body === null) return { reason: "no_read" };
  if (!x.same) return { reason: "task_mismatch", readTask: x.read_task };
  return { found: (JSON.parse(x.body) as { sv: number }).sv, op: Number(x.seq) as OpNumber };
}

/**
 * A read of the target by `actor` under another task than `task` (or without one when it has
 * one), for `read_first`'s `task_mismatch`: the latest such read (04-contract-types `read_first`). The buffered reads were written at the start of the
 * write operation, so the stored ones are all there are. The `catalog` that `saveslot connect`
 * makes with a new token (`SELFCHECK_TASK`) is not the agent's read (06-cli §3 step 7): it does
 * not count, so a connection's first write without a read is `no_read`.
 */
export async function readUnderAnotherTask(
  tx: ReadTx,
  actor: string,
  task: string | null,
  kind: "ver" | "sv" | "item",
  target: string,
): Promise<{ readonly task: string | null } | undefined> {
  const r = await tx.query<{ task: string }>(
    // Read under several other tasks: the latest of those reads, then the least task by code
    // point (two reads of one position), never whichever row the plan meets first.
    `SELECT task FROM last_read WHERE actor = $1 AND kind = $2 AND target = $3 AND task <> $4 AND task <> $5
     ORDER BY op DESC, task COLLATE "C" LIMIT 1`,
    [actor, kind, target, task ?? "", SELFCHECK_TASK],
  );
  const x = r.rows[0];
  return x === undefined ? undefined : { task: x.task === "" ? null : x.task };
}

/** The operations of the row's versions (01-objects «Version mark»: not `schema_switch`). */
export async function rowVersions(tx: ReadTx, verTable: string, row: string): Promise<Set<number>> {
  const r = await tx.query<{ v: unknown }>(
    `SELECT v.rec_from AS v FROM "${verTable}" v WHERE v.row_id = $1 AND ${versionOpsApart("v", verTable).opened.where}
     UNION SELECT v.rec_to FROM "${verTable}" v WHERE v.row_id = $1 AND ${versionOpsApart("v", verTable).closed.where}
     UNION SELECT x.op FROM deletion_versions x WHERE x.table_id = '${tableIdOf(verTable)}' AND x.row_id = $1`,
    [row],
  );
  return new Set(r.rows.map((x) => Number(x.v)));
}

/**
 * The operations of the row's versions in every physical table its table has had (01-objects
 * «Version mark»: not `schema_switch`): whether a `ver` is one of the row's. A switch that drops a field
 * leaves the versions only that field's cells made in the retired tables, and a `ver` given from
 * before it is still the row's (04-contract §2). Which one is current is the current table's.
 */
export async function rowVersionsEver(
  tx: ReadTx,
  table: string,
  row: string,
): Promise<Set<number>> {
  const slot = (
    await tx.query<{ slot_id: string }>("SELECT slot_id FROM catalog WHERE table_id = $1 LIMIT 1", [
      table,
    ])
  ).rows[0]?.slot_id;
  const tables = new Set<string>();
  for (const v of slot === undefined ? [] : await slotVersions(tx, slot)) {
    const t = v.compiled.tables.find((x) => x.id === table);
    if (t?.kind === "base") tables.add(t.physical.table);
  }
  const out = new Set<number>();
  for (const name of tables) for (const v of await rowVersions(tx, `${name}__ver`, row)) out.add(v);
  return out;
}

/**
 * The deletion confirmations and cancellations after operation `after` and before `before` that
 * changed the row or entity, with their deletion IDs, by operation (01-objects «The version mark ver»):
 * those whose `results/<k>/target` lists it with an outcome other than `sources_changed`. The other
 * four outcomes each change a given field's giver or interval; `sources_changed` is either a giver
 * swapped or a restatement as it was, the value the same either way. Read from metadata only (a
 * `results` target block), so it is the same before and after the deletion is carried out. On an
 * event or timeless table a row revoked before and after a deletion is not listed: such a
 * confirmation does not count, though `apply` may change the values left on the row.
 *
 * `listed`: every one whose results list the row, `sources_changed` included: whether an operation
 * in an erased stretch is one of the row's versions (01-objects «The version mark ver», a `ver` inside the
 * stretch), not whether it changed the row.
 */
export async function deletionChanges(
  tx: ReadTx,
  row: string,
  after: number,
  before: number,
  listed = false,
): Promise<{ op: number; deletion: string }[]> {
  // The deletion events in the range first, by `log_events`' key; then, by `log_content`'s key
  // (`rawContentOf`), only the result targets naming this row, filtered in the query: a deletion
  // may list many rows, and only this one's is read. They are metadata, read from `log_content` itself:
  // a slot frozen by a whole-slot deletion has every block of its events pending
  // (`READABLE_CONTENT`), its deletions' metadata included, and they are still the log's. A result
  // target that cannot be read is met as well: a damaged log, as a deletion's own target.
  const deletions = await tx.query<{ seq: unknown }>(
    `SELECT seq FROM log_events WHERE seq > $1 AND seq < $2 AND type IN ('deletion.confirmed', 'deletion.cancelled')`,
    [after, before],
  );
  if (deletions.rows.length === 0) return [];
  const seqs = deletions.rows.map((x) => Number(x.seq));
  const r = await tx.query<{ seq: unknown; body: string | null }>(
    `SELECT seq, body FROM ${rawContentOf(
      "$1",
      `x.path LIKE 'results/%/target' AND (x.body IS NULL
         OR x.body::jsonb ->> 'row' = $2 OR x.body::jsonb ->> 'entity' = $2)`,
    )} c ORDER BY seq`,
    [seqs, row] as never,
  );
  const changed = new Set<number>();
  for (const x of r.rows) {
    if (x.body === null) {
      throw new WriteError("internal", "a deletion's result target that cannot be read", {
        reason: "inconsistent",
      });
    }
    const t = JSON.parse(x.body) as Record<string, unknown>;
    if (listed || t["outcome"] !== "sources_changed") changed.add(Number(x.seq));
  }
  if (changed.size === 0) return [];
  // The deletion IDs of those that changed it, from their own targets.
  const ids = new Map<number, string>();
  const t = await tx.query<{ seq: unknown; body: string | null }>(
    `SELECT seq, body FROM ${rawContentOf("$1", "x.path = 'target'")} c`,
    [[...changed]] as never,
  );
  for (const x of t.rows) {
    const b = x.body === null ? undefined : (JSON.parse(x.body) as Record<string, unknown>);
    if (typeof b?.["deletion"] !== "string") {
      throw new WriteError("internal", "a deletion event without its deletion ID", {
        reason: "inconsistent",
      });
    }
    ids.set(Number(x.seq), b["deletion"]);
  }
  return [...changed].sort((x, y) => x - y).map((op) => ({ op, deletion: ids.get(op) as string }));
}

/**
 * The deletions a write refused under 07-scope-v1 §3.4 names (04-contract-types, `deletions`): every
 * one with a confirmation or a cancellation after operation `after` and before `before` whose
 * per-row results list the row, whatever the outcome, by the operation number of its first such
 * event. One list for every case of the refusal.
 */
export async function missedDeletions(
  tx: ReadTx,
  row: string,
  after: number,
  before: number,
): Promise<string[]> {
  // `deletionChanges` gives them by operation number; a Set keeps each at its first.
  return [...new Set((await deletionChanges(tx, row, after, before, true)).map((x) => x.deletion))];
}

/**
 * The `values.resettled` operations on row `row` after `after` and before `before` (09-event-format
 * §5.14), with the fields each settled again: metadata, read off the content table itself. Each
 * changed the row, whatever its values were: the event does not say, and a replay may have had
 * other ones.
 */
export async function resettledOn(
  tx: ReadTx,
  row: string,
  after: number,
  before: number,
): Promise<{ op: number; fields: readonly FieldId[] }[]> {
  const events = await tx.query<{ seq: unknown }>(
    "SELECT seq FROM log_events WHERE seq > $1 AND seq < $2 AND type = 'values.resettled'",
    [after, before],
  );
  if (events.rows.length === 0) return [];
  const r = await tx.query<{ seq: unknown; body: string }>(
    `SELECT seq, body FROM ${rawContentOf(
      "$1",
      `x.path LIKE 'rows/%' AND ${rowNamedBy("x")} = $2`,
    )} c ORDER BY seq`,
    [events.rows.map((x) => Number(x.seq)), row] as never,
  );
  return r.rows.map((x) => ({
    op: Number(x.seq),
    fields: (JSON.parse(x.body) as { fields: FieldId[] }).fields,
  }));
}

/**
 * Whether the row or entity changed after operation `seen` (01-objects «The version mark ver»: a `ver` is
 * current when nothing changed the row after it): one of its versions after `seen` that is not a
 * deletion confirmation or cancellation, or a deletion confirmation or cancellation after `seen`
 * that changed it (`deletionChanges`), a version or not. A deletion that did not change it may
 * still have closed or opened its cells (a giver swapped): its operation is a version a read gives,
 * and a `ver` before it is current all the same.
 */
export async function rowChangedSince(
  tx: ReadTx,
  versions: ReadonlySet<number>,
  row: string,
  seen: number,
): Promise<boolean> {
  const after = [...versions].filter((v) => v > seen);
  // A deletion that changed it counts whether or not it opened cells: a confirmation in its grace
  // period leaves the version table as it was, and whether it changed the row is read from its
  // metadata alone, the same before and after its execution (01-objects «The version mark ver»).
  if (after.length === 0)
    return (await deletionChanges(tx, row, seen, Number.MAX_SAFE_INTEGER)).length > 0;
  const deletions = new Set(
    (
      await tx.query<{ seq: unknown }>(
        `SELECT seq FROM log_events WHERE seq = ANY($1) AND type IN ('deletion.confirmed', 'deletion.cancelled')`,
        [after] as never,
      )
    ).rows.map((x) => Number(x.seq)),
  );
  if (after.some((v) => !deletions.has(v))) return true;
  return (await deletionChanges(tx, row, seen, Number.MAX_SAFE_INTEGER)).length > 0;
}

/** The current restore count: taken where every path takes it (store/restore-point.ts). */
export { restoreCount } from "../store/restore-point.ts";

/** A request key recorded at or after `since`. */
export async function requestKeyHit(
  tx: ReadTx,
  key: string,
  since: string,
): Promise<{ op: OpNumber; fingerprint: string | null } | undefined> {
  const r = await tx.query<{ op: unknown; fingerprint: string | null }>(
    // The key's latest operation: one used again past its window keeps a row for each.
    "SELECT op, fingerprint FROM request_keys WHERE key = $1 AND at >= $2 ORDER BY op DESC LIMIT 1",
    [key, since],
  );
  const x = r.rows[0];
  return x === undefined ? undefined : { op: Number(x.op) as OpNumber, fingerprint: x.fingerprint };
}

/** The open items of a row or entity (`pending_items`), by ID. */
export async function openItems(tx: ReadTx, table: string, row: string): Promise<Set<string>> {
  const r = await tx.query<{ id: string }>(
    "SELECT id FROM pending_items WHERE target_table = $1 AND target_row = $2 AND state = 'open'",
    [table, row],
  );
  return new Set(r.rows.map((x) => x.id));
}

/**
 * Whether any slot policy the slot `slot` has had set `undo_revoke_others` to `user_confirms` (09
 * §5.4): if none did, no item on it was proposed under the key and none is confirmed by it now.
 */
export async function everConfirmsOthers(tx: ReadTx, slot: string): Promise<boolean> {
  const r = await tx.query<{ n: unknown }>(
    `SELECT count(*) AS n FROM log_events e JOIN ${READABLE_CONTENT} c ON c.seq = e.seq AND c.path = 'policy'
     WHERE e.type = 'slot.policy_set' AND e.slot = $1
       AND (c.body::jsonb ->> 'undo_revoke_others') = 'user_confirms'`,
    [slot],
  );
  return Number(r.rows[0]?.n ?? 0) > 0;
}

/**
 * For each proposing event in `origins`: the actor of its operation's head event, and whether the
 * slot policy that operation was judged by (`ctx.policy_version`) had `undo_revoke_others` at
 * `user_confirms` (decision record undo-of-another-writer-by-policy.md §2.3: an item goes by the
 * version of the write that opened it). A missing key is `apply` (09 §5.4).
 */
export async function proposalPolicies(
  tx: ReadTx,
  origins: readonly number[],
): Promise<Map<number, { readonly actor: string; readonly confirmsOthers: boolean }>> {
  const out = new Map<number, { actor: string; confirmsOthers: boolean }>();
  if (origins.length === 0) return out;
  const heads = await tx.query<{ seq: unknown; slot: string; actor: string; ctx: string | null }>(
    `SELECT o.seq, o.slot, h.actor, c.body AS ctx FROM log_events o JOIN log_events h ON h.seq = COALESCE(o.op, o.seq)
     LEFT JOIN ${READABLE_CONTENT} c ON c.seq = h.seq AND c.path = 'ctx'
     WHERE o.seq = ANY($1)`,
    [origins] as never,
  );
  const slots = [...new Set(heads.rows.map((h) => h.slot))];
  const policies = await tx.query<{ slot: string; body: string }>(
    `SELECT e.slot, c.body FROM log_events e JOIN ${READABLE_CONTENT} c ON c.seq = e.seq AND c.path = 'policy'
     WHERE e.type = 'slot.policy_set' AND e.slot = ANY($1)`,
    [slots] as never,
  );
  // "<slot>/<policy version>" of each policy that has the key.
  const confirming = new Set(
    policies.rows.flatMap((p) => {
      const b = JSON.parse(p.body) as { policy_version?: number; undo_revoke_others?: string };
      return b.undo_revoke_others === "user_confirms" ? [`${p.slot}/${b.policy_version}`] : [];
    }),
  );
  for (const h of heads.rows) {
    const version =
      h.ctx === null
        ? undefined
        : (JSON.parse(h.ctx) as { policy_version?: number }).policy_version;
    out.set(Number(h.seq), {
      actor: h.actor,
      confirmsOthers: version !== undefined && confirming.has(`${h.slot}/${version}`),
    });
  }
  return out;
}

/** The actors of operations. */
export async function actorsOf(tx: ReadTx, ops: readonly number[]): Promise<Map<number, string>> {
  if (ops.length === 0) return new Map();
  const r = await tx.query<{ seq: unknown; actor: string }>(
    "SELECT seq, actor FROM log_events WHERE seq = ANY($1)",
    [ops] as never,
  );
  return new Map(r.rows.map((x) => [Number(x.seq), x.actor]));
}
