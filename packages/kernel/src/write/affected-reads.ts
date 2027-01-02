// The impact query of a write (docs/zh-CN/spec/03-data-model/02-integrity-and-records.md «Querying
// the reads a correction affects»; 04-contract §5.1 `affected_reads`; 07-scope-v1, simplified): once
// an operation's base and item events are applied, the earlier reads that saw a value it showed to
// be wrong, or that it changed on the business time they asked about.
//
// What triggers it, by target:
//
// - an event or timeless table: a `correct` or a `revoke` (an `update` says the value read was
//   right then). A correction reaches the reads of the versions holding the corrected value: on a
//   field it changed, the version read has the value the field had just before it (the value a
//   correction says was wrong; a version with yet another value was right when read). A revoke
//   reaches every read of the row while it was there.
// - a state table: any write that changed a value. A read is reached when on the business time it
//   asked about (none recorded: the whole time line) this operation changed a value, and the value
//   it read there is not the value now. The reason: `correct` or `revoke` by the intent, otherwise
//   `retroactive` for a change before the operation's entry time and `plan_changed` for one from it
//   on (both when it has both).
//
// Which reads: those of `query`, `history` and `sql` that read the target's version (or, a
// table-level record, its table as of their position), not as of a record time, before this
// operation. Not counted: the read the write's own `ver` came from (the same connection and task,
// the latest row by row read of that target and version: 02-integrity «Leave out the corrector's
// own locating read»). A read only "possibly" affected: one by `sql` that kept a table-level
// record, or that matched by the set of versions read (on an event or timeless table). Reads of
// derived values are not covered (`not_covered`).
//
// Values are compared as the premises compare them (`premiseDelta`): a position that does not
// compare (deleted content) counts as changed, preferring to report too much. So does a read whose
// version lies in a stretch of the target's history a deletion carried out erased: what it saw
// cannot be read back, so it is reached where this operation changed what it asked about, and a
// mark on it stays.
//
// Each read reached gets a mark per target (`affected_marks`, storage format 9): on a state table
// one per stretch of business time this operation changed within what the read asked about (cut at
// the entry time into its `retroactive` and `plan_changed` parts), none on an event or timeless
// row. Past `MARK_CAP` marks in one write, they become one table-level mark per (connection
// instance, table), kept until the latest read it stands for ages out.
//
// Every change that reaches a target compares its marks, those set aside included (`compareMarks`:
// a write, a deletion's confirmation or cancellation). Where the value read does not hold the mark
// is in effect; where it holds again the mark goes, or, while a deletion awaiting execution touches
// the target, is set aside for it (`lifted_by`); by target, and on a state table by stretch (a
// stretch that holds in part is split). A mark also goes with its read record (a whole slot's
// deletion, ../apply/apply.ts `purgeReads`). Carrying a deletion out compares nothing: what it set
// aside goes, or waits for another deletion on the target (`releaseMarks`); the marks left on what
// it touched lose their stretches, and those of a target it removed whole go once no other deletion
// pending touches it, which could be cancelled and bring it back
// (../apply/deletion.ts `planDeletionExecuted`, `marks_unspan`).

import type { CompiledBaseTable, OpNumber, TableId } from "@fluxvita/saveslot-contract-core";
import {
  type AffectedReason,
  cutMark,
  deleteMarks,
  firstReason,
  insertMarks,
  liftMarks,
  type StoredMark,
} from "../audit/index.ts";
import { type PremiseScope, premiseDelta, stateAt, type TargetState } from "../delta/index.ts";
import type { NewEvent } from "../log/index.ts";
import { decodeColumns } from "../request/index.ts";
import { erasedStretches, inErasedStretch, touchedByDeletion } from "../store/erased.ts";
import type { ReadTx, Tx } from "../store/ports.ts";
import { restoreAt, restoreHistory, seenOfVer } from "../store/restore-point.ts";
import { readSlots } from "./reads.ts";
import { seenThroughSwitches } from "./seen-state.ts";

export type { AffectedReason } from "../audit/index.ts";

/** One earlier read an operation reached, on one target, for one reason, on one stretch. */
export interface AffectedMark {
  /** The read's order of recording (`read_log.n`). */
  readonly read: number;
  /** Its ID (`read_log.read_id`). */
  readonly readId: string;
  readonly actor: string;
  /** The read's entry time (`read_log.at`): a table-level mark keeps the latest it stands for. */
  readonly readAt: string;
  readonly table: TableId;
  /** The row or entity the operation changed. */
  readonly target: string;
  readonly reason: AffectedReason;
  /** Matched by a table-level record or by the set of versions read. */
  readonly possible: boolean;
  /** A state table's stretch of business time; absent on a row, or where it could not be told. */
  readonly stretch?: { readonly from: string; readonly to: string | null };
}

/**
 * The most marks one write stores (initial value, 02-integrity «Querying the reads a correction
 * affects»): past it, one table-level mark per (connection instance, table).
 */
export const MARK_CAP = 10_000;

/** The impact of an operation: none when nothing it did triggers the query. */
export interface Impact {
  readonly marks: readonly AffectedMark[];
}

/** 04-contract-types §5.1 `AffectedReads`. */
export interface AffectedReads {
  readonly count: number;
  readonly by_reason: Partial<Record<AffectedReason, number>>;
  readonly covered_since: string;
  readonly possible?: number;
  readonly not_covered: readonly "derived_reads"[];
}

const verTableOf = (t: CompiledBaseTable) => `${t.physical.table}__ver`;

interface Candidate {
  readonly n: number;
  readonly readId: string;
  readonly actor: string;
  readonly at: string;
  readonly operation: string;
  readonly pos: number;
  readonly valid: string | null;
  readonly target: string | null;
  readonly verOp: number | null;
  readonly verRestore: number | null;
}

/** The scope a read asked about on a state table: its business time, none for the whole time line. */
function scopeOfRead(valid: string | null): PremiseScope {
  if (valid === null) return {};
  const v = JSON.parse(valid) as { at?: string; during?: [string, string | null] };
  if (v.at !== undefined) return { range: { at: v.at } };
  if (v.during !== undefined) return { range: { from: v.during[0], to: v.during[1] } };
  return {};
}

/** Stretches as one set: sorted, overlapping and touching ones joined (`to` null: open). */
function union(xs: readonly { from: string; to: string | null }[]) {
  const out: { from: string; to: string | null }[] = [];
  for (const x of [...xs].sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0))) {
    const last = out.at(-1);
    if (last !== undefined && (last.to === null || x.from <= last.to)) {
      if (last.to !== null && (x.to === null || x.to > last.to)) last.to = x.to;
    } else out.push({ from: x.from, to: x.to });
  }
  return out;
}

/** Where two sets of stretches (each sorted and disjoint) meet. */
function intersect(
  xs: readonly { from: string; to: string | null }[],
  ys: readonly { from: string; to: string | null }[],
) {
  const out: { from: string; to: string | null }[] = [];
  for (const x of xs)
    for (const y of ys) {
      // Business time points are texts of one writing, ordered as strings.
      const from = [x.from, y.from].sort()[1] as string;
      const to = x.to === null ? y.to : y.to === null ? x.to : ([x.to, y.to].sort()[0] as string);
      if (to === null || from < to) out.push({ from, to });
    }
  return union(out);
}

/** The part of stretches before `at` and the part from it on. */
function cutAt(xs: readonly { from: string; to: string | null }[], at: string) {
  const before = xs.flatMap((x) =>
    x.from < at ? [{ from: x.from, to: x.to !== null && x.to < at ? x.to : at }] : [],
  );
  const after = xs.flatMap((x) =>
    x.to === null || x.to > at ? [{ from: x.from > at ? x.from : at, to: x.to }] : [],
  );
  return { before, after };
}

/** The fields (not existence) whose value differs between two states of a row. */
function changedFields(before: TargetState, after: TargetState): string[] {
  return premiseDelta(before, after, {})
    .map((d) => d.field as string)
    .filter((f) => f !== "existence");
}

/** A target an operation's base event names, as the event in memory has it. */
interface BaseTarget {
  readonly table: TableId;
  readonly intents: Set<string>;
}

/**
 * The reads operation `op` reached, its base and item events applied; undefined when it triggers
 * no impact query. `events` are the operation's events as appended (its head first): what triggers
 * the query, the write's task, the `ver` each op carried and the entry time are read off them, so a
 * write that triggers nothing sends no statement. `tableOf` gives the slot's base tables.
 */
export async function impactOf(
  tx: ReadTx,
  op: OpNumber,
  actor: string,
  events: readonly NewEvent[],
  tableOf: (id: TableId) => CompiledBaseTable | undefined,
): Promise<Impact | undefined> {
  // What triggers it, from the request alone: a `correct` or a `revoke`, or any write on a state
  // table, or a repair of values. An insert or update on an event or timeless table reaches no read.
  const targets = new Map<string, BaseTarget>();
  // A `values.resettled` puts values right: a correction of the rows it lists, on a state table too.
  const resettled: { target_table: string; target_row: string }[] = [];
  for (const e of events) {
    if (e.type === "values.resettled")
      for (const [path, b] of Object.entries(e.blocks)) {
        if (!/^rows\/[0-9]+$/.test(path)) continue;
        const r = b as { table: TableId; row?: string; entity?: string };
        const id = (r.row ?? r.entity) as string;
        targets.set(id, { table: r.table, intents: new Set(["correct"]) });
        resettled.push({ target_table: r.table, target_row: id });
      }
    if (e.type !== "write.base") continue;
    const t = e.blocks["target"] as {
      table: TableId;
      row?: string;
      entity?: string;
      intent: string;
    };
    const id = (t.row ?? t.entity) as string;
    const x = targets.get(id) ?? { table: t.table, intents: new Set<string>() };
    targets.set(id, x);
    x.intents.add(t.intent);
  }
  const mayTrigger = [...targets.values()].some(
    (x) =>
      x.intents.has("correct") ||
      x.intents.has("revoke") ||
      tableOf(x.table)?.time.type === "state",
  );
  if (!mayTrigger) return undefined;
  // The targets the operation changed: one with an item that took effect (as premises detect).
  const bases = await tx.query<{ target_table: string; target_row: string }>(
    `SELECT DISTINCT e.target_table, e.target_row FROM log_events e
     WHERE e.op = $1 AND e.type = 'write.base'
       AND EXISTS (SELECT 1 FROM base_sources b WHERE b.event_seq = e.seq AND b.status = 'applied')`,
    [op],
  );
  const changed = [...bases.rows, ...resettled];
  if (changed.length === 0) return undefined;
  const head = events[0]?.blocks ?? {};
  const ctx = (head["ctx"] ?? {}) as { now?: string; today?: string };
  // Read once, and only when some earlier read is a candidate.
  let restore: ReturnType<typeof restoreAt> | undefined;
  let excluded: Set<string> | undefined;
  let triggered = false;
  const marks: AffectedMark[] = [];
  for (const b of changed) {
    const t = tableOf(b.target_table as TableId);
    if (t === undefined) continue;
    const id = b.target_row;
    const intents = targets.get(id)?.intents ?? new Set<string>();
    const state = t.time.type === "state";
    const correct = intents.has("correct");
    const revoke = intents.has("revoke");
    if (!state && !correct && !revoke) continue;
    const read = (v: number) => stateAt(tx, t, id, v, { decode: decodeColumns });
    const before = await read(op - 1);
    const after = await read(op);
    if (premiseDelta(before, after, {}).length === 0) continue;
    triggered = true;
    // Read lazily: only a target with candidate reads needs its erased stretches.
    let erased: readonly { from: number; to: number }[] | undefined;
    const fields = changedFields(before, after);
    const nowThen =
      (t.time.type === "state" && t.time.granularity === "date" ? ctx.today : ctx.now) ?? "";

    // A read made for an account an Artifact is shared with is recorded under the owner's user, who
    // did not see it (12-artifacts/06-sharing §4): not theirs to be told of.
    const r = await tx.query<Record<string, unknown>>(
      `SELECT l.n, l.read_id, l.actor, l.at, l.operation, l.pos, l.valid, r.target, r.ver_op,
         r.ver_restore_count
       FROM read_log_rows r JOIN read_log l ON l.read_id = r.read_id
       WHERE r.table_id = $1 AND (r.target = $2 OR r.target IS NULL)
         AND NOT l.historical AND l.operation IN ('query', 'history', 'sql')
         AND l.origin->>'share' IS NULL
       ORDER BY l.n, r.k`,
      [t.id, id],
    );
    if (r.rows.length === 0) continue;
    erased ??= (await erasedStretches(tx, t.id, [id])).get(id) ?? [];
    restore ??= restoreAt(await restoreHistory(tx), op);
    excluded ??= await locatingReads(tx, actor, head);
    const seen = new Map<number, TargetState>();
    const stateSeen = async (v: number) => {
      let s = seen.get(v);
      if (s === undefined) {
        s = await read(await seenThroughSwitches(tx, t, id, v, erased ?? []));
        seen.set(v, s);
      }
      return s;
    };
    const done = new Set<string>();
    for (const x of r.rows) {
      const c: Candidate = {
        n: Number(x["n"]),
        readId: x["read_id"] as string,
        actor: x["actor"] as string,
        at: x["at"] as string,
        operation: x["operation"] as string,
        pos: Number(x["pos"]),
        valid: (x["valid"] as string | null) ?? null,
        target: (x["target"] as string | null) ?? null,
        verOp: x["ver_op"] === null ? null : Number(x["ver_op"]),
        verRestore: x["ver_restore_count"] === null ? null : Number(x["ver_restore_count"]),
      };
      if (excluded.has(`${c.n}/${id}`)) continue;
      // A table-level record read the table as of its position; a row its version.
      const at =
        c.target === null
          ? c.pos
          : c.verOp === null
            ? undefined
            : seenOfVer({ op: c.verOp, restoreCount: c.verRestore ?? 0 }, restore)?.seen;
      if (at === undefined || at >= op) continue;
      const possible = c.operation === "sql" && (c.target === null || !state);
      // Seen in an erased stretch: the value read cannot be read back, so it is taken as not the
      // value now (more reported rather than fewer).
      const unreadable = inErasedStretch(erased, at);
      const was = unreadable ? undefined : await stateSeen(at);
      // By reason, the stretches reached (none on a row; `undefined` where they cannot be told).
      const reached = new Map<AffectedReason, { from: string; to: string | null }[] | undefined>();
      if (!state) {
        if (revoke) {
          if (was === undefined || premiseDelta(was, after, {}).length > 0)
            reached.set("revoke", undefined);
        } else if (
          was === undefined ||
          fields.some((f) => premiseDelta(was, before, { fields: [f as never] }).length === 0)
        ) {
          reached.set("correct", undefined);
        }
      } else {
        const scope = scopeOfRead(c.valid);
        const mine = premiseDelta(before, after, scope);
        const fromSeen = was === undefined ? undefined : premiseDelta(was, after, scope);
        if (mine.length === 0 || fromSeen?.length === 0) continue;
        // What this operation changed where the value now is not the one read (a stretch it set
        // back to what the read saw is not marked). A position that does not compare tells no
        // stretch: the whole target, preferring to report too much.
        const told = mine.every((d) => d.comparable);
        const stretchesOf = (ds: typeof mine) =>
          union(ds.flatMap((d) => (d.comparable ? (d.stretches ?? []) : [])));
        let stretches = told ? stretchesOf(mine) : [];
        if (
          stretches.length > 0 &&
          fromSeen !== undefined &&
          fromSeen.every((d) => d.comparable && d.stretches !== undefined)
        ) {
          stretches = intersect(stretches, stretchesOf(fromSeen));
          if (stretches.length === 0) continue;
        }
        const all = told && stretches.length > 0 ? stretches : undefined;
        if (correct) reached.set("correct", all);
        else if (revoke) reached.set("revoke", all);
        else if (all === undefined) reached.set("retroactive", undefined);
        else {
          const { before: past, after: later } = cutAt(all, nowThen);
          // A read of one point asked about one side of the entry time only.
          const at = scope.range !== undefined && "at" in scope.range ? scope.range.at : undefined;
          if (past.length > 0 && (at === undefined || at < nowThen))
            reached.set("retroactive", past);
          if (later.length > 0 && (at === undefined || at >= nowThen))
            reached.set("plan_changed", later);
        }
      }
      for (const [reason, stretches] of reached) {
        // A read with several records on this target (pages, a table-level record) marks it once.
        const k = `${c.n}/${reason}`;
        if (done.has(k)) continue;
        done.add(k);
        const mark = {
          read: c.n,
          readId: c.readId,
          actor: c.actor,
          readAt: c.at,
          table: t.id,
          target: id,
          reason,
          possible,
        };
        if (stretches === undefined) marks.push(mark);
        else for (const stretch of stretches) marks.push({ ...mark, stretch });
      }
    }
  }
  return triggered ? { marks } : undefined;
}

/**
 * Whether operation `op`, as the log has it, triggered the impact query: what a replay leaves out
 * as `affected_reads` (04-contract §14), decided as the first receipt decided it. The intents are
 * read off the version tables, the request not being in memory.
 */
export async function impactTriggered(
  tx: ReadTx,
  op: OpNumber,
  tableOf: (id: TableId) => CompiledBaseTable | undefined,
): Promise<boolean> {
  const bases = await tx.query<{ target_table: string; target_row: string }>(
    `SELECT DISTINCT e.target_table, e.target_row FROM log_events e
     WHERE e.op = $1 AND e.type = 'write.base'
       AND EXISTS (SELECT 1 FROM base_sources b WHERE b.event_seq = e.seq AND b.status = 'applied')`,
    [op],
  );
  for (const b of bases.rows) {
    const t = tableOf(b.target_table as TableId);
    if (t === undefined) continue;
    if (t.time.type !== "state") {
      const intents = await tx.query<{ intent: string }>(
        `SELECT DISTINCT intent FROM "${verTableOf(t)}" WHERE row_id = $1 AND rec_from = $2`,
        [b.target_row, op],
      );
      if (!intents.rows.some((x) => x.intent === "correct" || x.intent === "revoke")) continue;
    }
    const read = (v: number) => stateAt(tx, t, b.target_row, v, { decode: decodeColumns });
    if (premiseDelta(await read(op - 1), await read(op), {}).length > 0) return true;
  }
  return false;
}

/**
 * The read each op's `ver` came from, by `<read n>/<target>`: of the op's connection and task (any
 * task when the write had none), the latest row by row read of that target at that version. The
 * task and the `ver`s are the head event's blocks, as appended.
 */
async function locatingReads(
  tx: ReadTx,
  actor: string,
  head: Readonly<Record<string, unknown>>,
): Promise<Set<string>> {
  const out = new Set<string>();
  const task = typeof head["task"] === "string" ? head["task"] : null;
  const targets: { id: string; op: number; restore: number }[] = [];
  for (const [path, v] of Object.entries(head)) {
    if (!/^ops\/[0-9]+\/target$/.test(path)) continue;
    const t = v as {
      row?: string;
      entity?: string;
      ver?: { op: number; restore_count: number; basis: string };
    };
    const id = t.row ?? t.entity;
    if (id === undefined || t.ver === undefined) continue;
    if (t.ver.basis !== "explicit" && t.ver.basis !== "fallback") continue;
    targets.push({ id, op: t.ver.op, restore: t.ver.restore_count });
  }
  for (const t of targets) {
    const r = await tx.query<{ n: unknown }>(
      `SELECT l.n FROM read_log l JOIN read_log_rows r ON r.read_id = l.read_id
       WHERE l.actor = $1 AND ($2::text IS NULL OR l.task = $2)
         AND l.operation IN ('query', 'history') AND NOT l.historical
         AND r.target = $3 AND r.ver_op = $4 AND r.ver_restore_count = $5
       ORDER BY l.n DESC LIMIT 1`,
      [actor, task, t.id, t.op, t.restore],
    );
    const n = r.rows[0]?.n;
    if (n !== undefined) out.add(`${Number(n)}/${t.id}`);
  }
  return out;
}

/** The receipt's `affected_reads` for an operation's impact (04-contract §5.1). */
export async function affectedReadsOf(tx: ReadTx, impact: Impact): Promise<AffectedReads> {
  const reads = new Set<number>();
  const possible = new Set<number>();
  const byReason = new Map<AffectedReason, Set<number>>();
  for (const m of impact.marks) {
    reads.add(m.read);
    if (m.possible) possible.add(m.read);
    const s = byReason.get(m.reason) ?? new Set<number>();
    byReason.set(m.reason, s);
    s.add(m.read);
  }
  // Reads are kept from the tenant's start, or from the import that began it again (02-integrity
  // «After an import the read record starts from scratch»); no read is purged for age in this version.
  const since = await tx.query<{ at: string }>(
    `SELECT at FROM log_events WHERE type IN ('tenant.genesis', 'tenant.imported')
     ORDER BY seq DESC LIMIT 1`,
  );
  const order: AffectedReason[] = ["correct", "revoke", "retroactive", "plan_changed"];
  return {
    count: reads.size,
    by_reason: Object.fromEntries(
      order.filter((k) => byReason.has(k)).map((k) => [k, byReason.get(k)?.size ?? 0]),
    ),
    covered_since: since.rows[0]?.at ?? "",
    ...(possible.size > 0 ? { possible: possible.size } : {}),
    not_covered: ["derived_reads"],
  };
}

/**
 * Stores an operation's marks (`affected_marks`): one per (read, target, reason, stretch), or past
 * `MARK_CAP` one table-level mark per (connection instance, table), with the first reason by
 * `REASON_ORDER` the operation gave on that table and the latest time of the reads it stands for
 * (more reported rather than fewer). One statement; none for no mark.
 */
export async function recordMarks(tx: Tx, op: OpNumber, impact: Impact): Promise<void> {
  if (impact.marks.length <= MARK_CAP) {
    await insertMarks(
      tx,
      op,
      impact.marks.map((m) => ({
        readId: m.readId,
        table: m.table,
        target: m.target,
        reason: m.reason,
        from: m.stretch?.from ?? null,
        to: m.stretch?.to ?? null,
      })),
    );
    return;
  }
  const reasons = new Map<string, Set<AffectedReason>>();
  for (const m of impact.marks) {
    const s = reasons.get(m.table) ?? new Set<AffectedReason>();
    reasons.set(m.table, s);
    s.add(m.reason);
  }
  const byActor = new Map<string, { actor: string; table: string; readAt: string }>();
  for (const m of impact.marks) {
    const k = `${m.actor}\u0000${m.table}`;
    const was = byActor.get(k);
    if (was === undefined) byActor.set(k, { actor: m.actor, table: m.table, readAt: m.readAt });
    else if (m.readAt > was.readAt) was.readAt = m.readAt;
  }
  await insertMarks(
    tx,
    op,
    [...byActor.values()].map(
      (x): StoredMark => ({
        readId: null,
        table: x.table,
        target: null,
        reason: firstReason(reasons.get(x.table) ?? []) as AffectedReason,
        from: null,
        to: null,
        actor: x.actor,
        readAt: x.readAt,
      }),
    ),
  );
}

/** A read's business time and a mark's stretch together: what the mark is checked on. */
function markScope(
  valid: string | null,
  from: string | null,
  to: string | null,
): PremiseScope | undefined {
  const read = scopeOfRead(valid).range;
  if (from === null) return read === undefined ? {} : { range: read };
  if (read !== undefined && "at" in read) return { range: read };
  const lo = read === undefined || from > read.from ? from : read.from;
  const hi =
    read === undefined || read.to === null ? to : to === null || read.to < to ? read.to : to;
  return hi === null || lo < hi ? { range: { from: lo as never, to: hi as never } } : undefined;
}

/** A stored mark on a target, with what its read saw. */
interface MarkOnTarget {
  readonly id: number;
  readonly table: string;
  readonly target: string;
  readonly from: string | null;
  readonly to: string | null;
  readonly pos: number;
  readonly valid: string | null;
  readonly ver: string | null;
}

const MARKS_ON_TARGETS = `SELECT m.id, m.table_id, m.target, m.valid_from, m.valid_to, m.lifted_by, l.pos, l.valid,
    (SELECT row(x.ver_op, x.ver_restore_count)::text FROM read_log_rows x
     WHERE x.read_id = m.read_id AND x.table_id = m.table_id AND x.target = m.target
     ORDER BY x.k DESC LIMIT 1) AS ver
  FROM affected_marks m JOIN read_log l ON l.read_id = m.read_id`;

const markOf = (x: Record<string, unknown>): MarkOnTarget => ({
  id: Number(x["id"]),
  table: x["table_id"] as string,
  target: x["target"] as string,
  from: (x["valid_from"] as string | null) ?? null,
  to: (x["valid_to"] as string | null) ?? null,
  pos: Number(x["pos"]),
  valid: (x["valid"] as string | null) ?? null,
  ver: (x["ver"] as string | null) ?? null,
});

/**
 * Whether the value a mark says changed holds again after operation `op`: on what the read asked
 * about (every field, its business time within the mark's stretch). `held`: all of it; `left`: a
 * state table's stretch restored in part, cut to the stretches that still differ; `differs`: none
 * of it, or a position that no longer compares (the read's version, or the value, in deleted
 * content, or the read's version in a stretch of history a deletion carried out erased: a mark is
 * only taken off what can be compared).
 */
type Verdict =
  | { readonly kind: "held" }
  | { readonly kind: "differs" }
  | { readonly kind: "left"; readonly left: readonly { from: string; to: string | null }[] };

/** Compares marks on their targets as of `op`; states read once each. */
function judge(tx: ReadTx, op: OpNumber) {
  let restore: ReturnType<typeof restoreAt> | undefined;
  const states = new Map<string, TargetState>();
  const erased = new Map<string, readonly { from: number; to: number }[]>();
  const erasedOf = async (t: CompiledBaseTable, id: string) => {
    const k = `${t.id}/${id}`;
    let s = erased.get(k);
    if (s === undefined) {
      s = (await erasedStretches(tx, t.id, [id])).get(id) ?? [];
      erased.set(k, s);
    }
    return s;
  };
  const stateOf = async (t: CompiledBaseTable, id: string, v: number) => {
    const k = `${t.id}/${id}@${v}`;
    let s = states.get(k);
    if (s === undefined) {
      s = await stateAt(tx, t, id, v, { decode: decodeColumns });
      states.set(k, s);
    }
    return s;
  };
  const saws = new Map<string, number>();
  const sawAt = async (t: CompiledBaseTable, id: string, at: number) => {
    const k = `${t.id}/${id}@${at}`;
    let v = saws.get(k);
    if (v === undefined) {
      v = await seenThroughSwitches(tx, t, id, at, await erasedOf(t, id));
      saws.set(k, v);
    }
    return v;
  };
  return async (t: CompiledBaseTable, m: MarkOnTarget): Promise<Verdict> => {
    restore ??= restoreAt(await restoreHistory(tx), op);
    // The version the read saw: its record of the target, else its table-level record's position.
    const parts = m.ver?.match(/^\((\d+),(\d+)\)$/);
    const at =
      parts !== undefined && parts !== null
        ? seenOfVer({ op: Number(parts[1]), restoreCount: Number(parts[2]) }, restore)?.seen
        : m.pos;
    if (at === undefined) return { kind: "differs" };
    // Seen in a stretch of history a deletion carried out erased: nothing to compare with, so the
    // mark stays (an absent row there is not what the read saw).
    if (inErasedStretch(await erasedOf(t, m.target), at)) return { kind: "differs" };
    const state = t.time.type === "state";
    const scope = state ? markScope(m.valid, m.from, m.to) : {};
    if (scope === undefined) return { kind: "differs" };
    const saw = await sawAt(t, m.target, at);
    const ds = premiseDelta(await stateOf(t, m.target, saw), await stateOf(t, m.target, op), scope);
    if (ds.length === 0) return { kind: "held" };
    // A stretch restored in part: what still differs, where every difference tells its stretches.
    if (!state || m.from === null) return { kind: "differs" };
    if (!ds.every((d) => d.comparable && d.stretches !== undefined)) return { kind: "differs" };
    const left = union(ds.flatMap((d) => (d.comparable ? (d.stretches ?? []) : [])));
    const whole = left.length === 1 && left[0]?.from === m.from && left[0]?.to === m.to;
    return whole ? { kind: "differs" } : { kind: "left", left };
  };
}

/** The part of stretch `[from, to)` outside `xs` (sorted, disjoint). */
function minus(
  from: string,
  to: string | null,
  xs: readonly { from: string; to: string | null }[],
): { from: string; to: string | null }[] {
  const out: { from: string; to: string | null }[] = [];
  let at: string | null = from;
  for (const x of xs) {
    if (at === null) break;
    if (x.from > at) out.push({ from: at, to: to !== null && to < x.from ? to : x.from });
    if (x.to === null) at = null;
    else if (x.to > at) at = x.to;
  }
  if (at !== null && (to === null || at < to)) out.push({ from: at, to });
  return out.filter((x) => x.to === null || x.from < x.to);
}

/**
 * The deletions awaiting execution, latest confirmed first, and the rows and entities each touches
 * (`<table>/<row>`); read once, and only when asked.
 */
function pendingDeletions(tx: ReadTx, except?: string) {
  let out: Promise<{ id: string; on: Set<string> }[]> | undefined;
  return () => {
    out ??= (async () => {
      const r = await tx.query<{ id: string; confirmed_seq: unknown }>(
        `SELECT id, confirmed_seq FROM deletions
         WHERE state = 'pending' AND kind <> 'slot' AND ($1::text IS NULL OR id <> $1)
         ORDER BY confirmed_seq DESC`,
        [except ?? null],
      );
      const xs: { id: string; on: Set<string> }[] = [];
      for (const d of r.rows) {
        const { rows } = await touchedByDeletion(tx, Number(d.confirmed_seq) as never);
        xs.push({ id: d.id, on: new Set(rows.map((x) => `${x.table}/${x.row}`)) });
      }
      return xs;
    })();
    return out;
  };
}

/**
 * The deletion a mark set aside waits for: the one it names while that one still awaits execution
 * and touches the target, else the latest confirmed of those that do; none, and the mark goes.
 */
function waitingOn(
  pending: readonly { id: string; on: Set<string> }[],
  key: string,
  was: string | null,
): string | undefined {
  const touching = pending.filter((d) => d.on.has(key));
  return touching.find((d) => d.id === was)?.id ?? touching[0]?.id;
}

/**
 * Compares the marks on the targets operation `op` reached, those set aside included
 * (02-integrity «Querying the reads a correction affects»: every change that reaches a target
 * compares its marks — a write, and the confirmation or cancellation of any deletion). Where the
 * value the read saw does not hold, the mark is in effect; where it holds, the mark is set aside
 * (`lifted_by`) while a deletion awaiting execution touches the target, and goes otherwise; on a
 * state table a stretch that holds in part is split, the part that holds treated so and the rest in
 * effect. A table-level mark is not compared here, nor one whose read saw a position that no longer
 * compares (it stays as it is: in effect). One statement when no target has a mark.
 */
export async function compareMarks(
  tx: Tx,
  op: OpNumber,
  targets: readonly { readonly table: CompiledBaseTable; readonly id: string }[],
): Promise<void> {
  if (targets.length === 0) return;
  const byKey = new Map(targets.map((t) => [`${t.table.id}/${t.id}`, t.table]));
  const r = await tx.query<Record<string, unknown> & { lifted_by: string | null }>(
    `${MARKS_ON_TARGETS} WHERE m.table_id = ANY($1) AND m.target = ANY($2)`,
    [[...new Set(targets.map((t) => t.table.id))], [...new Set(targets.map((t) => t.id))]] as never,
  );
  if (r.rows.length === 0) return;
  const verdictOf = judge(tx, op);
  const pending = pendingDeletions(tx);
  const back: number[] = [];
  const gone: number[] = [];
  const aside = new Map<string, number[]>();
  for (const x of r.rows) {
    const m = markOf(x);
    const key = `${m.table}/${m.target}`;
    const t = byKey.get(key);
    if (t === undefined) continue;
    const was = x.lifted_by ?? null;
    const v = await verdictOf(t, m);
    if (v.kind === "differs") {
      if (was !== null) back.push(m.id);
      continue;
    }
    const by = waitingOn(await pending(), key, was);
    if (v.kind === "held") {
      if (by === undefined) gone.push(m.id);
      else if (by !== was) aside.set(by, [...(aside.get(by) ?? []), m.id]);
      continue;
    }
    // What still differs is in effect; the part that holds is set aside, or goes.
    await cutMark(tx, m.id, [
      ...v.left.map((s) => ({ ...s, liftedBy: null })),
      ...(by === undefined
        ? []
        : minus(m.from as string, m.to, v.left).map((s) => ({ ...s, liftedBy: by }))),
    ]);
  }
  await liftMarks(tx, back, null);
  for (const [by, ids] of aside) await liftMarks(tx, ids, by);
  await deleteMarks(tx, gone);
}

/**
 * The marks deletion `id` set aside, the deletion carried out (02-integrity «Querying the reads a
 * correction affects»): it changes no value a reader sees, so nothing is compared. A mark set aside
 * waits for another deletion awaiting execution that touches its target, the latest confirmed of
 * them, and goes when there is none. Called before the tombstone is applied, which then drops the
 * stretches of the marks left on what it touched. One statement when the deletion set nothing aside.
 */
export async function releaseMarks(tx: Tx, id: string): Promise<void> {
  const r = await tx.query<{ id: unknown; table_id: string; target: string }>(
    "SELECT id, table_id, target FROM affected_marks WHERE lifted_by = $1",
    [id],
  );
  if (r.rows.length === 0) return;
  const pending = await pendingDeletions(tx, id)();
  const gone: number[] = [];
  const moved = new Map<string, number[]>();
  for (const x of r.rows) {
    const by = waitingOn(pending, `${x.table_id}/${x.target}`, null);
    if (by === undefined) gone.push(Number(x.id));
    else moved.set(by, [...(moved.get(by) ?? []), Number(x.id)]);
  }
  for (const [by, ids] of moved) await liftMarks(tx, ids, by);
  await deleteMarks(tx, gone);
}

/**
 * The rows and entities whose marks deletion `id` set aside, with their tables: on a cancellation
 * they are compared with the rows it touches. A table the slot no longer has: nothing to compare,
 * the mark back in effect.
 */
export async function liftedTargets(
  tx: Tx,
  id: string,
): Promise<{ table: CompiledBaseTable; id: string }[]> {
  const r = await tx.query<{ id: unknown; table_id: string; target: string }>(
    "SELECT id, table_id, target FROM affected_marks WHERE lifted_by = $1",
    [id],
  );
  if (r.rows.length === 0) return [];
  const tables = new Map<string, CompiledBaseTable>();
  for (const s of await readSlots(tx))
    for (const t of s.compiled.tables)
      if (t.kind === "base") tables.set(t.id, t as unknown as CompiledBaseTable);
  const out: { table: CompiledBaseTable; id: string }[] = [];
  const orphans: number[] = [];
  for (const x of r.rows) {
    const t = tables.get(x.table_id);
    if (t === undefined) orphans.push(Number(x.id));
    else out.push({ table: t, id: x.target });
  }
  await liftMarks(tx, orphans, null);
  return out;
}

/** The base rows and entities of a schema a deletion's rows name, for `compareMarks`. */
export function baseTargetsOf(
  schema: { readonly tables: readonly { readonly id: string; readonly kind: string }[] },
  rows: readonly { readonly table: { readonly id: string }; readonly id: string }[],
): { table: CompiledBaseTable; id: string }[] {
  return rows.flatMap((r) => {
    const t = schema.tables.find((x) => x.id === r.table.id && x.kind === "base");
    return t === undefined ? [] : [{ table: t as unknown as CompiledBaseTable, id: r.id }];
  });
}
