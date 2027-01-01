// The detection of premises (docs/zh-CN/spec/03-data-model/02-integrity-and-records.md «The premises of a write»
// «Detection»; 09-event-format §5.10 `premise.changed`): once an operation's base and item events are
// applied, the targets it changed are read from the version table before and after it, and each
// declaration in force on them changes state by the criterion:
//
// - one that is current is marked when this operation made the declared fields (and business
//   time) differ from what they were just before it: `since` is this operation, the reason this
//   operation's on that target. History is not read: a current declaration's range held the value
//   seen up to this operation.
// - one that is changed is taken back to current when the value now on its range is the value at
//   the version it saw again.
//
// The result is at most one `premise.changed`, a block a target, put into the same operation after
// its base and item events and before its derived writes. What a deletion's confirmation
// does to them is ./confirm-premises.ts.

import type {
  BizPoint,
  CompiledBaseTable,
  OpNumber,
  Seq,
  TableId,
} from "@fluxvita/saveslot-contract-core";
import { type PremiseScope, premiseDelta, stateAt } from "../delta/index.ts";
import type { NewEvent } from "../log/index.ts";
import { decodeColumns } from "../request/index.ts";
import { inErasedStretch } from "../store/erased.ts";
import type { ReadTx } from "../store/ports.ts";
import { type RestorePoint, restoreAt, restoreHistory, seenOfVer } from "../store/restore-point.ts";
import { comparable } from "./comparable-premise.ts";
import { stretchesOf } from "./erased-versions.ts";
import { reasonOf } from "./premises.ts";
import { seenThroughSwitches } from "./seen-state.ts";

/** A declaration as `premise_decls` has it. */
export interface StoredDecl {
  readonly op: number;
  readonly op_index: number;
  readonly decl_index: number;
  readonly fields: string | null;
  readonly range_kind: string;
  readonly valid: string | null;
  /** `valid` as stored, whatever a pending deletion lists. */
  readonly own: string | null;
  readonly seen_op: number;
  readonly seen_restore_count: number;
  readonly state: "current" | "changed";
  readonly reason: string | null;
  readonly since: number | null;
}

/**
 * The declarations in force on `target`: some item covered by them, not by a later declaration
 * on the same target (edges are written over) nor cleared after them.
 */
export async function inForce(
  tx: ReadTx,
  targets: readonly string[],
): Promise<Map<string, StoredDecl[]>> {
  // Every target's in one statement, each target's in the order one target's alone is read.
  const out = new Map<string, StoredDecl[]>();
  if (targets.length === 0) return out;
  const r = await tx.query<Record<string, unknown>>(
    `SELECT d.target_row, d.op, d.op_index, d.decl_index, d.fields, d.range_kind, d.valid, d.seen_op,
       d.seen_restore_count, d.state, d.reason, d.since,
       EXISTS (SELECT 1 FROM pending_blocks p WHERE p.seq = d.op
         AND p.path = 'ops/' || d.op_index || '/premise_valid/' || d.decl_index) AS taken
     FROM premise_decls d
     WHERE d.target_row = ANY($1) AND EXISTS (
       SELECT 1 FROM premise_edges e
       WHERE e.target = d.target_row AND e.decl_op = d.op AND e.decl_op_index = d.op_index
         AND e.decl_index = d.decl_index
         AND NOT EXISTS (
           SELECT 1 FROM premise_edges c WHERE c.target = '*' AND c.item_event = e.item_event
             AND c.field_id = e.field_id AND c.k = e.k
             AND (c.decl_op, c.decl_op_index) > (e.decl_op, e.decl_op_index)))
     ORDER BY d.target_row, d.op, d.op_index, d.decl_index`,
    [[...targets]] as never,
  );
  for (const x of r.rows) {
    const row = x["target_row"] as string;
    const list = out.get(row) ?? [];
    out.set(row, list);
    list.push({
      op: Number(x["op"]),
      op_index: Number(x["op_index"]),
      decl_index: Number(x["decl_index"]),
      fields: (x["fields"] as string | null) ?? null,
      range_kind: x["range_kind"] as string,
      // Listed by a pending deletion: read no more, as one carried out leaves it.
      valid: x["taken"] === true ? null : ((x["valid"] as string | null) ?? null),
      own: (x["valid"] as string | null) ?? null,
      seen_op: Number(x["seen_op"]),
      seen_restore_count: Number(x["seen_restore_count"]),
      state: x["state"] as "current" | "changed",
      reason: (x["reason"] as string | null) ?? null,
      since: x["since"] == null ? null : Number(x["since"]),
    });
  }
  return out;
}

/**
 * Whether a switch has dropped a field the declaration names: what it saw can no longer be read
 * whole, so no write or deletion since takes its mark off or moves it (02-integrity «Detection»).
 */
export const fieldDropped = (d: StoredDecl, t: CompiledBaseTable): boolean =>
  d.fields !== null &&
  (JSON.parse(d.fields) as readonly string[]).some((f) => !t.fields.some((x) => x.id === f));

/** The scope a stored declaration declared: its fields and, on a state table, its business time. */
export async function scopeOf(
  tx: ReadTx,
  d: StoredDecl,
  t: CompiledBaseTable,
): Promise<PremiseScope> {
  const fields = d.fields !== null ? { fields: JSON.parse(d.fields) as never } : {};
  if (t.time.type !== "state") return fields;
  if (d.valid !== null) {
    const v = JSON.parse(d.valid) as
      | { at: BizPoint }
      | { during: { from: BizPoint; to?: BizPoint } };
    if ("at" in v) return { ...fields, range: { at: v.at } };
    return { ...fields, range: { from: v.during.from, to: v.during.to ?? null } };
  }
  // Its business time went with a deletion (09 §5.7): the whole time line, from the confirmation on.
  if (d.range_kind !== "from_now") return fields;
  // From now on: from the declaring operation's entry time (its head's `ctx`), at the table's
  // granularity: on a date table the slot's day (`today`), not the instant, whose UTC date is the
  // day before in a zone east of UTC late in the UTC day: the stretch of that day would count.
  const c = await tx.query<{ body: string | null }>(
    "SELECT body FROM log_content WHERE seq = $1 AND path = 'ctx'",
    [d.op],
  );
  const ctx = JSON.parse(c.rows[0]?.body ?? "{}") as { now?: string; today?: string };
  const from = ((t.time.granularity === "date" ? ctx.today : ctx.now) ?? "") as BizPoint;
  return { ...fields, range: { from, to: null } };
}

/** Tests only: fail as the detection's events are put into the operation. */
let failForTests = false;
export function failPremiseDetectionForTests(on: boolean): void {
  failForTests = on;
}

/**
 * The `premise.changed` of operation `op`, its base and item events applied; none when no
 * declaration changes state. `tableOf` gives the slot's base tables; `restoresRead`, the log's
 * restores and imports when the caller read them in this transaction (`restoreHistory`).
 */
export async function detectPremises(
  tx: ReadTx,
  op: OpNumber,
  tableOf: (id: TableId) => CompiledBaseTable | undefined,
  restoresRead?: readonly RestorePoint[],
  /** The rows a `values.resettled` heading the operation lists: it changes them with no base event. */
  resettled: readonly { readonly table: TableId; readonly row: string; readonly seq: Seq }[] = [],
): Promise<NewEvent | undefined> {
  // The targets the operation changed, with the first base event changing each (09 §5.10
  // `by_event`): one with an item that took effect; one whose items all became candidates or wait
  // for confirmation changed nothing.
  const bases = await tx.query<{ seq: unknown; target_table: string; target_row: string }>(
    `SELECT e.seq, e.target_table, e.target_row FROM log_events e
     WHERE e.op = $1 AND e.type = 'write.base'
       AND EXISTS (SELECT 1 FROM base_sources b WHERE b.event_seq = e.seq AND b.status = 'applied')
     ORDER BY e.seq`,
    [op],
  );
  const firsts = new Map<string, { table: TableId; seq: Seq }>();
  for (const b of bases.rows)
    if (!firsts.has(b.target_row))
      firsts.set(b.target_row, { table: b.target_table as TableId, seq: Number(b.seq) as Seq });
  for (const x of resettled) firsts.set(x.row, { table: x.table, seq: x.seq });
  const blocks: Record<string, unknown>[] = [];
  let slot: string | undefined;
  // Where a declaration's seen version reads, as of its declaration (04-contract §15).
  const restores = restoresRead ?? (await restoreHistory(tx));
  const seenAt = (d: StoredDecl) =>
    seenOfVer({ op: d.seen_op, restoreCount: d.seen_restore_count }, restoreAt(restores, d.op))
      ?.seen ?? d.seen_op;
  const declared = await inForce(tx, [...firsts.keys()]);
  for (const [id, { table, seq }] of firsts) {
    const t = tableOf(table);
    if (t === undefined) continue;
    // A declaration of this operation on a row it creates (`same_request`: its seen version is
    // this operation, 08 «as and temporary names») sees the request's end: what the request did to its target,
    // creating it included, is no change of it. One on a row read before (explicit, fallback) sees
    // that version, and a later op of the request changing it is a change, as before.
    const decls = (declared.get(id) ?? []).filter((d) => !(d.op === op && d.seen_op === op));
    if (decls.length === 0) continue;
    const read = (v: number) => stateAt(tx, t, id, v, { decode: decodeColumns });
    const stretches = await stretchesOf(tx, t.id, id);
    // The row as seen, by the version seen: many declarations can have seen the same.
    const seen = new Map<number, { at: number; state: Awaited<ReturnType<typeof read>> }>();
    const asSeen = async (ver: number) => {
      const known = seen.get(ver);
      if (known !== undefined) return known;
      const at = await seenThroughSwitches(tx, t, id, ver, stretches);
      const found = { at, state: await read(at) };
      seen.set(ver, found);
      return found;
    };
    const before = await read(op - 1);
    const after = await read(op);
    const changed: { op: number; i: number; j: number; reason: string }[] = [];
    const matched: { op: number; i: number; j: number }[] = [];
    for (const d of decls) {
      if (d.state === "changed" && fieldDropped(d, t)) continue;
      const scope = await scopeOf(tx, d, t);
      const ref = { op: d.op, i: d.op_index, j: d.decl_index };
      // Only a change on its range bears on it (02-integrity «Detection», step 1).
      if (premiseDelta(before, after, scope).length === 0) continue;
      if (d.state === "current") {
        // Against the state just before this operation, not the version seen: a current
        // declaration's range holds the value seen up to here, so the two give the same answer;
        // this one reads no history.
        changed.push({ ...ref, reason: await reasonOf(tx, t, id, op, before, after, scope) });
      } else if (
        // Taken back only when the value seen can be read to compare: not one deleted or being
        // deleted, nor one seen in an erased stretch of the row (the decision on the version table
        // after erasure, §7, fifth point), even where that value itself was not deleted.
        !inErasedStretch(stretches, seenAt(d)) &&
        premiseDelta((await asSeen(seenAt(d))).state, after, scope).length === 0 &&
        (await comparable(tx, t, id, (await asSeen(seenAt(d))).at, scope))
      ) {
        matched.push(ref);
      }
    }
    if (changed.length === 0 && matched.length === 0) continue;
    blocks.push({
      table,
      ...(t.time.type === "state" ? { entity: id } : { row: id }),
      by_event: seq,
      ...(changed.length > 0 ? { changed } : {}),
      ...(matched.length > 0 ? { matched } : {}),
    });
    slot ??= (await tx.query<{ slot: string }>("SELECT slot FROM log_events WHERE seq = $1", [seq]))
      .rows[0]?.slot;
  }
  if (blocks.length === 0) return undefined;
  if (failForTests) throw new Error("premise detection failed (tests)");
  return {
    type: "premise.changed",
    slot: slot as never,
    blocks: Object.fromEntries(blocks.map((b, k) => [`targets/${k}`, b])) as never,
  };
}
