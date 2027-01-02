// What a cancelled deletion does to the declarations of premises (09-event-format §5.10
// `premise.changed`; the decision record premises-under-deletion.md §2): the marks are what they
// would be had the deletions cancelled so far, this one included, never been confirmed. A deletion
// in effect on the version a declaration saw is the exception: the declaration is about what that
// one had left, so for it the deletion counts until its cancellation, which is then an operation
// like another. For each declaration in force on a row this deletion touched, or whose business
// time it listed:
//
// 1. where to start: the mark the log gave it before the first of the cancelled deletions pending
//    together with this one that touch its target or list its time (no other bears on it). Declared
//    after that, the mark its own request left it with, unless one of them was confirmed between
//    the version it saw and the declaration: then what it would have been written with otherwise,
//    by the values alone, as a declaration is judged when written.
// 2. every operation from there on, judged in turn as it was when it came, over the range the
//    declaration then had.
// 3. the outcome held to the values now: where they are not those of step 2's end, by the values
//    now and the values seen, a change being since this cancellation.
//
// The values walked over are the version table's, but for where a cancelled deletion of the target
// that does not count was in effect: there it holds what that one left, and the replay without it
// gives them (./replayed-state.ts). Where a switch since has rounded or otherwise changed what was
// declared, a step is judged by the values as they were then, which the replay gives too: rounded,
// two values that differed can be the same.
//
// What cannot be told so is never guessed, nor does it stop the cancellation, which gives content
// back: a target the replay does not read, a step that needs values a deletion carried out erased,
// and a declaration whose field or table a switch dropped, once anything else happened to its target
// between (`Untold`). Such a declaration keeps the mark it has where that one is still true to the
// log, and is otherwise changed since this cancellation (`untold`): marked for nothing at worst,
// never unmarked though changed.
//
// A declaration is written with a mark by the same walk (`markWhenDeclared`), so that it is never
// since a deletion cancelled by then.

import type {
  CompiledBaseTable,
  FieldId,
  OpNumber,
  Seq,
  TableId,
} from "@fluxvita/saveslot-contract-core";
import { deletionMetadata, PREMISE_TIME, rowsTouched } from "../apply/deletion-version.ts";
import { fillingSwitches } from "../apply/fills.ts";
import { mapsBetween, slotVersions } from "../apply/shapes.ts";
import { type PremiseScope, premiseDelta, stateAt, type TargetState } from "../delta/index.ts";
import type { RowState } from "../judge/state.ts";
import type { NewEvent } from "../log/index.ts";
import { decodeColumns } from "../request/index.ts";
import { inErasedStretch } from "../store/erased.ts";
import type { ReadTx } from "../store/ports.ts";
import { restoreAt, restoreHistory, seenOfVer } from "../store/restore-point.ts";
import { comparable, holds, meets } from "./comparable-premise.ts";
import { repeats, sinceGone, writesOn } from "./confirm-premises.ts";
import { inForce, type StoredDecl, scopeOf } from "./detect-premises.ts";
import { stretchesOf } from "./erased-versions.ts";
import { changedSince, reasonOf } from "./premises.ts";
import { rowVersions, rowVersionsEver } from "./reads.ts";
import { replayedReader, targetStateOf } from "./replayed-state.ts";
import { ownChanges } from "./seen-state.ts";

/** The cancelled deletions that count until their cancellation. */
type World = ReadonlySet<Cancelled>;

/** A mark: `null` for a declaration not changed. */
type Mark = { readonly reason: string; readonly since: number } | null;

interface Deletion {
  readonly confirmed: number;
  /** The operation cancelling it; none while it is not cancelled. */
  readonly cancelled: number | undefined;
  readonly executed: boolean;
  readonly rows: ReadonlySet<string>;
  /** The declarations whose business time it lists: `op/i/j`. */
  readonly times: ReadonlySet<string>;
}

interface Cancelled extends Deletion {
  readonly cancelled: number;
}

const keyOf = (d: { op: number; op_index: number; decl_index: number }) =>
  `${d.op}/${d.op_index}/${d.decl_index}`;

/** What a premise would be cannot be told: the values it goes by are erased, dropped or not replayed. */
class Untold extends Error {}

/** Every deletion by source confirmed so far, in order. */
async function deletionsOf(tx: ReadTx): Promise<Deletion[]> {
  const r = await tx.query<{ confirmed_seq: unknown; state: string; cancelled: unknown }>(
    `SELECT d.confirmed_seq, d.state, (
       SELECT min(e.seq) FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path = 'target'
       WHERE e.type = 'deletion.cancelled' AND c.body::jsonb ->> 'deletion' = d.id) AS cancelled
     FROM deletions d WHERE d.kind = 'privacy' ORDER BY d.confirmed_seq`,
  );
  const out: Deletion[] = [];
  for (const x of r.rows) {
    const confirmed = Number(x.confirmed_seq);
    const metadata = await deletionMetadata(tx, confirmed as Seq);
    const listed = (metadata["positions"] ?? []) as unknown as readonly {
      seq: number;
      path: string;
    }[];
    out.push({
      confirmed,
      cancelled: x.cancelled == null ? undefined : Number(x.cancelled),
      executed: x.state === "executed",
      rows: new Set((await rowsTouched(tx, [metadata])).keys()),
      times: new Set(
        listed.flatMap((p) => {
          const m = PREMISE_TIME.exec(p.path);
          return m === null ? [] : [`${p.seq}/${Number(m[1])}/${Number(m[2])}`];
        }),
      ),
    });
  }
  return out;
}

/** The mark of declaration `d` before operation `at`, as its declaration and the log gave it. */
async function markBefore(tx: ReadTx, d: StoredDecl, at: number): Promise<Mark> {
  const own = await tx.query<{ body: string }>(
    "SELECT body FROM log_content WHERE seq = $1 AND path = $2",
    [d.op, `ops/${d.op_index}/premises/${d.decl_index}`],
  );
  const b = JSON.parse(own.rows[0]?.body ?? "{}") as {
    state?: string;
    reason?: string;
    since?: number;
  };
  let mark: Mark =
    b.state === "changed" ? { reason: b.reason as string, since: b.since as number } : null;
  const events = await tx.query<{ op: unknown; body: string }>(
    `SELECT e.op, c.body FROM log_events e JOIN log_content c ON c.seq = e.seq
     WHERE e.type = 'premise.changed' AND e.op >= $1 AND e.op < $2 AND c.path LIKE 'targets/%'
     ORDER BY e.seq`,
    [d.op, at],
  );
  type Ref = { op: number; i: number; j: number; reason?: string; since?: number };
  for (const e of events.rows) {
    const t = JSON.parse(e.body) as { changed?: Ref[]; matched?: Ref[]; repointed?: Ref[] };
    const mine = (x: Ref) => x.op === d.op && x.i === d.op_index && x.j === d.decl_index;
    const to = [...(t.changed ?? []), ...(t.repointed ?? [])].find(mine);
    if (to !== undefined)
      mark = { reason: to.reason ?? "deleted", since: to.since ?? Number(e.op) };
    else if ((t.matched ?? []).some(mine)) mark = null;
  }
  return mark;
}

/**
 * The `premise.changed` of the cancellation at `seq` of the deletion confirmed at `confirmed`, its
 * events applied; none when every mark is what it should be.
 */
export async function premisesOfCancellation(
  tx: ReadTx,
  seq: Seq,
  confirmed: Seq,
  slot: string,
  tableOf: (id: TableId) => CompiledBaseTable | undefined,
): Promise<NewEvent | undefined> {
  const mine = await rowsTouched(tx, [
    await deletionMetadata(tx, confirmed),
    await deletionMetadata(tx, seq),
  ]);
  const deletions = await deletionsOf(tx);
  const self = deletions.find((d) => d.confirmed === confirmed) as Deletion;
  const targets = new Map(mine);
  if (self.times.size > 0) {
    const r = await tx.query<{ target_row: string; target_table: string }>(
      `SELECT DISTINCT target_row, target_table FROM premise_decls
       WHERE op || '/' || op_index || '/' || decl_index = ANY($1)`,
      [[...self.times]] as never,
    );
    for (const x of r.rows) targets.set(x.target_row, x.target_table);
  }
  const declared = await inForce(tx, [...targets.keys()]);
  if (declared.size === 0) return undefined;

  const skipped = deletions.filter((d) => d.cancelled !== undefined) as Cancelled[];
  const others = deletions.filter((d) => d.cancelled === undefined);
  const restores = await restoreHistory(tx);
  const versions = await slotVersions(tx, slot);
  /**
   * Whether a mark can be since operation `op`, as the log is read (09-event-format §5.10): of a
   * cancellation, only where it touched the target. One that gave back a premise's days alone did
   * not, and a mark left since it (`untold`) is given back as since this one.
   */
  const touchedAt = async (op: number, id: string): Promise<boolean> => {
    const x = skipped.find((y) => y.cancelled === op);
    if (x === undefined || x.rows.has(id)) return true;
    return (await rowsTouched(tx, [await deletionMetadata(tx, op as Seq)])).has(id);
  };
  const blocks: Record<string, unknown>[] = [];
  for (const [id, table] of [...targets].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const t = tableOf(table as TableId);
    // On a row there only for a date it listed, no other declaration is judged.
    const decls = (declared.get(id) ?? []).filter((d) => mine.has(id) || self.times.has(keyOf(d)));
    if (decls.length === 0) continue;
    const onRow = skipped.filter((d) => d.rows.has(id));
    const { walk, untold } = await targetWalk(tx, {
      seq,
      slot,
      id,
      table,
      t,
      versions,
      restores,
      others,
      onRow,
    });
    const changed: Record<string, unknown>[] = [];
    const matched: Record<string, unknown>[] = [];
    const repointed: Record<string, unknown>[] = [];
    for (const d of decls) {
      const ref = { op: d.op, i: d.op_index, j: d.decl_index };
      // Back to where no cancelled deletion that bears on it was pending.
      let start: number = confirmed;
      for (;;) {
        const earlier = skipped.find(
          (x) =>
            (x.rows.has(id) || x.times.has(keyOf(d))) && x.confirmed < start && x.cancelled > start,
        )?.confirmed;
        if (earlier === undefined) break;
        start = earlier;
      }
      const mark = await walk(d, start).catch((e: unknown) => {
        if (e instanceof Untold) return untold(d, skipped);
        throw e;
      });
      if (mark === null) {
        if (d.state === "changed") matched.push(ref);
        continue;
      }
      if (d.state === "changed" && d.since === mark.since && d.reason === mark.reason) continue;
      const here = mark.since === seq || !(await touchedAt(mark.since, id));
      const given = here ? {} : { since: mark.since };
      if (d.state === "current") changed.push({ ...ref, ...given, reason: mark.reason });
      else repointed.push({ ...ref, ...given, ...(here ? {} : { reason: mark.reason }) });
    }
    if (changed.length + matched.length + repointed.length === 0) continue;
    const isState = versions.some((v) =>
      v.compiled.tables.some((x) => x.id === table && x.kind === "base" && x.time.type === "state"),
    );
    blocks.push({
      table,
      ...(isState ? { entity: id } : { row: id }),
      by_event: seq,
      ...(changed.length > 0 ? { changed } : {}),
      ...(matched.length > 0 ? { matched } : {}),
      ...(repointed.length > 0 ? { repointed } : {}),
    });
  }
  if (blocks.length === 0) return undefined;
  return {
    type: "premise.changed",
    slot: slot as never,
    blocks: Object.fromEntries(blocks.map((b, k) => [`targets/${k}`, b])) as never,
  };
}

/**
 * The mark a declaration is written with (09-event-format §5.7 `since`), given the one its target's
 * recorded versions give: since the first operation that counts of those that all left it different.
 * A deletion cancelled by then does not count, nor its cancellation, unless it was in effect on the
 * version seen. Where a deletion carried out has erased versions of the row, what it held without
 * the cancelled one is not worked out: a mark since that one is since its cancellation. None: no
 * operation that counts left it different (a constant a switch filled in after the cancelled one is
 * of the version seen without it), and it is current.
 */
export async function markWhenDeclared(
  tx: ReadTx,
  o: {
    readonly op: OpNumber;
    readonly slot: string;
    readonly t: CompiledBaseTable;
    readonly id: string;
    /** The version seen, as the declaration has it, and the operation it reads at. */
    readonly ver: { readonly op: number; readonly restore_count: number };
    readonly seen: number;
    readonly scope: PremiseScope;
    readonly mark: { readonly reason: string; readonly since: OpNumber };
  },
): Promise<{ readonly reason: string; readonly since: OpNumber } | undefined> {
  const { op, slot, t, id, ver, seen, scope, mark } = o;
  const any = await tx.query(
    "SELECT 1 FROM log_events WHERE type = 'deletion.cancelled' AND seq > $1 LIMIT 1",
    [seen],
  );
  if (any.rows.length === 0) return mark;
  const deletions = (await deletionsOf(tx)).filter((x) => x.rows.has(id));
  const onRow = deletions.filter((x) => x.cancelled !== undefined) as Cancelled[];
  const left = onRow.filter((x) => x.confirmed > seen);
  if (left.length === 0) return mark;
  const asCancelled = () => {
    const its = left.find((x) => x.confirmed === mark.since);
    return its === undefined ? mark : { reason: "deleted", since: its.cancelled as OpNumber };
  };
  if (deletions.some((x) => x.executed)) return asCancelled();
  const { written } = await targetWalk(tx, {
    seq: op as unknown as Seq,
    slot,
    id,
    table: t.id,
    t,
    versions: await slotVersions(tx, slot),
    restores: await restoreHistory(tx),
    others: deletions.filter((x) => x.cancelled === undefined),
    onRow,
  });
  const range = scope.range;
  const valid =
    range === undefined
      ? null
      : JSON.stringify(
          "at" in range
            ? range
            : { during: { from: range.from, ...(range.to === null ? {} : { to: range.to }) } },
        );
  const found = await written({
    op,
    op_index: -1,
    decl_index: -1,
    fields: scope.fields === undefined ? null : JSON.stringify(scope.fields),
    range_kind: "given",
    valid,
    own: valid,
    seen_op: ver.op,
    seen_restore_count: ver.restore_count,
    state: "current",
    reason: null,
    since: null,
  }).catch((e: unknown) => {
    if (e instanceof Untold) return asCancelled();
    throw e;
  });
  return found === null ? undefined : { reason: found.reason, since: found.since as OpNumber };
}

const operationOf = async (tx: ReadTx, seq: number): Promise<number> =>
  Number(
    (await tx.query<{ op: unknown }>("SELECT op FROM log_events WHERE seq = $1", [seq])).rows[0]
      ?.op,
  );

/** An operation walked over. */
interface Step {
  readonly op: number;
  readonly kind: "values" | "deletion" | "cancellation" | "switch";
  /** The version it switched to. */
  readonly to?: number;
}

/**
 * Walks the declarations on target `id`: `walk` (the steps 1 to 3 above), given one and where to
 * start, gives its mark after the cancellation at `seq`; `written`, the one it is written with. Both
 * throw `Untold` where it cannot be told, and `untold` gives the mark it has after the cancellation then.
 */
async function targetWalk(
  tx: ReadTx,
  o: {
    readonly seq: Seq;
    readonly slot: string;
    readonly id: string;
    readonly table: string;
    readonly t: CompiledBaseTable | undefined;
    readonly versions: Awaited<ReturnType<typeof slotVersions>>;
    readonly restores: Awaited<ReturnType<typeof restoreHistory>>;
    /** The deletions never cancelled. */
    readonly others: readonly Deletion[];
    /** The cancelled ones that touched the target. */
    readonly onRow: readonly Cancelled[];
  },
): Promise<{
  readonly walk: (d: StoredDecl, start: number) => Promise<Mark>;
  readonly written: (d: StoredDecl) => Promise<Mark>;
  readonly untold: (d: StoredDecl, cancelled: readonly Cancelled[]) => Promise<Mark>;
}> {
  const { seq, slot, id, table, versions, restores, others, onRow } = o;
  const t = o.t as CompiledBaseTable;
  const gone = o.t === undefined;
  const stretches = gone ? [] : await stretchesOf(tx, t.id, id);
  /** When the content of the version `v`, in a stretch, was erased. */
  const erasedAt = async (v: number): Promise<number> => {
    const ends = stretches.filter((s) => s.from <= v && v < s.to).map((s) => s.to);
    const r = await tx.query<{ seq: unknown }>(
      `SELECT min(e.seq) AS seq FROM log_events e
       JOIN log_content c ON c.seq = e.seq AND c.path = 'target'
       JOIN deletions d ON d.id = c.body::jsonb ->> 'deletion'
       WHERE e.type = 'deletion.executed' AND d.confirmed_seq = ANY($1)`,
      [ends] as never,
    );
    return Number(r.rows[0]?.seq);
  };
  const stored = kept((v: number) => {
    if (inErasedStretch(stretches, v)) throw new Untold();
    return stateAt(tx, t, id, v, { decode: decodeColumns });
  });
  const readers = new Map<number, ReturnType<typeof replayedReader>>();
  const replays = new Map<string, Promise<RowState>>();
  /** The row replayed, in the shape the first `n` of the slot's versions leave it in. */
  const replayed = (
    v: number,
    counted: readonly number[],
    n = versions.length,
    upTo = v,
  ): Promise<RowState> => {
    const key = `${v} ${counted.join()} ${n} ${upTo}`;
    const known =
      replays.get(key) ??
      (async () => {
        const then = versions.slice(0, n);
        const def =
          n === versions.length ? t : then.at(-1)?.compiled.tables.find((x) => x.id === table);
        if (def?.kind !== "base") throw new Untold();
        const reader = readers.get(n) ?? replayedReader(tx, slot, def, id, then, restores);
        readers.set(n, reader);
        const state = await (await reader)(v, new Set(counted), upTo);
        if (state === undefined) throw new Untold();
        return state;
      })();
    replays.set(key, known);
    return known;
  };
  /** The cancelled deletions in effect at `v`, those of `world` alone when given. */
  const inEffect = (v: number, world?: World) =>
    onRow
      .filter((x) => x.confirmed <= v && x.cancelled > v && (world?.has(x) ?? true))
      .map((x) => x.confirmed);
  /**
   * How many versions had taken effect by operation `by`, where one since has changed values of
   * `fields` (all of them when undefined): rounded, in another unit, or the field dropped. The
   * version table has them as they are now, by which two that differed can be the same.
   */
  const convertedSince = (
    by: number,
    fields: readonly FieldId[] | undefined,
  ): number | undefined => {
    const n = versions.filter((v, k) => k === 0 || v.switchedSeq <= by).length;
    if (gone || n === versions.length) return undefined;
    const sv = (k: number) => (versions.at(k) as (typeof versions)[number]).sv;
    return mapsBetween(versions, table, sv(n - 1), sv(-1)).some((m) =>
      [...m.fields].some(
        ([f, x]) => x.op !== "keep" && (fields === undefined || fields.includes(f)),
      ),
    )
      ? n
      : undefined;
  };
  /**
   * The target after operation `v`, of the cancelled deletions those of `world` counting; as the
   * first `n` versions have its values when given.
   */
  const read = async (v: number, world: World, n?: number): Promise<TargetState> => {
    if (inErasedStretch(stretches, v)) throw new Untold();
    const counted = inEffect(v, world);
    if (n !== undefined) return targetStateOf(await replayed(v, counted, n));
    return counted.length === inEffect(v).length
      ? stored(v)
      : targetStateOf(await replayed(v, counted));
  };
  /** Whether the write at `since` changes nothing on the scope any more after operation `v`. */
  const changesNothing = async (
    since: number,
    scope: PremiseScope,
    v: number,
    world: World,
    n?: number,
  ) => {
    if (!(await writesOn(tx, id, since))) return false;
    if (await nothingInEffect(since, scope, v, world)) return true;
    return repeats(since, scope, async (op) =>
      targetStateOf(await replayed(v, inEffect(v, world), n, op)),
    );
  };
  /** Whether it has nothing in effect there, or only as a corroboration (`sinceGone`). */
  const nothingInEffect = async (
    since: number,
    scope: PremiseScope,
    v: number,
    world: World,
  ): Promise<boolean> => {
    // The sources table is as it is now: of a deletion or a cancellation since, it is not `v`'s.
    const after = [
      ...others.filter((x) => x.rows.has(id)).map((x) => x.confirmed),
      ...onRow.flatMap((x) => [x.confirmed, x.cancelled]),
    ].some((x) => x > v);
    if (!after && inEffect(v).length === 0) return sinceGone(tx, id, since, scope);
    const state = await replayed(v, inEffect(v, world));
    return !state.items.some(
      (x) =>
        x.op === since &&
        x.status === "applied" &&
        holds(scope, x.target) &&
        x.valid.some((y) => meets(scope.range, y.from, y.to)),
    );
  };

  // The operations that changed the target's values: the writes with a contribution, by the log's
  // metadata, and those a deletion still pending has left without one, by the version table.
  const cells = gone ? [] : [...(await rowVersions(tx, `${t.physical.table}__ver`, id))];
  const values: readonly Step[] = (
    await tx.query<{ op: unknown }>(
      `SELECT DISTINCT e.op FROM log_events e
       WHERE e.op < $1 AND (
         (e.type = 'write.base' AND e.target_row = $2 AND (e.op = ANY($3) OR EXISTS (
           SELECT 1 FROM base_sources b WHERE b.event_seq = e.seq)))
         OR (e.type = 'values.resettled' AND EXISTS (
           SELECT 1 FROM log_content c WHERE c.seq = e.seq AND c.path LIKE 'rows/%'
             AND COALESCE(c.body::jsonb ->> 'row', c.body::jsonb ->> 'entity') = $2)))`,
      [seq, id, cells] as never,
    )
  ).rows.map((x) => ({ op: Number(x.op), kind: "values" }));
  const switches: Step[] = [];
  for (const [n, v] of versions.entries())
    if (n > 0 && v.switchedSeq < seq)
      switches.push({ op: await operationOf(tx, v.switchedSeq), kind: "switch", to: n });

  /** The switches that filled a constant into the table, by operation. */
  const filled: number[] = [];
  for (const { at } of gone ? [] : fillingSwitches(versions, table))
    if (at.switchedSeq < seq) filled.push(await operationOf(tx, at.switchedSeq));
  /**
   * The target's first change of its own after `v` (./seen-state.ts), the deletions cancelled by
   * now left out but for those of `world`: up to there a constant filled in counts as seen at `v`.
   */
  const ownChange = async (v: number, world: World): Promise<number> => {
    const left = new Set(
      onRow.filter((x) => !world.has(x)).flatMap((x) => [x.confirmed, x.cancelled]),
    );
    const own = [...(await ownChanges(tx, t, id, v)), ...stretches.map((x) => x.from)];
    return Math.min(...own.filter((x) => x > v && !left.has(x)));
  };

  /** Whether an operation of `world` after `from` and before `to` can bear on a declaration. */
  const happened = async (
    from: number,
    to: number,
    world: World,
    lists: (x: Deletion) => boolean,
  ): Promise<boolean> => {
    const inside = (v: number) => v > from && v < to;
    if (others.some((x) => (x.rows.has(id) || lists(x)) && inside(x.confirmed))) return true;
    if ([...world].some((x) => inside(x.cancelled))) return true;
    const r = await tx.query(
      `SELECT 1 FROM log_events e WHERE e.op > $1 AND e.op < $2 AND (
         (e.type = 'write.base' AND e.target_row = $3)
         OR (e.type = 'values.resettled' AND EXISTS (
           SELECT 1 FROM log_content c WHERE c.seq = e.seq AND c.path LIKE 'rows/%'
             AND COALESCE(c.body::jsonb ->> 'row', c.body::jsonb ->> 'entity') = $3)))
       LIMIT 1`,
      [from, to, id] as never,
    );
    return r.rows.length > 0;
  };

  const about = (d: StoredDecl) => {
    const seen =
      seenOfVer({ op: d.seen_op, restoreCount: d.seen_restore_count }, restoreAt(restores, d.op))
        ?.seen ?? d.seen_op;
    const lists = (x: Deletion) => x.times.has(keyOf(d));
    /** The cancelled deletions in effect on what it saw. */
    const saw: World = new Set(onRow.filter((x) => x.confirmed <= seen && x.cancelled > seen));
    /** Where what it saw reads, for a comparison with the target after operation `v`. */
    const seenBy = async (v: number): Promise<number> => {
      const switched = filled.filter((x) => x > seen && x <= v);
      if (switched.length === 0) return seen;
      const next = await ownChange(seen, saw);
      return Math.max(seen, ...switched.filter((x) => x < next));
    };
    const scopeAt = (v: number) =>
      scopeOf(
        tx,
        others.some((x) => x.confirmed <= v && lists(x))
          ? { ...d, valid: null }
          : { ...d, valid: d.own },
        t,
      );
    const fields = d.fields === null ? undefined : (JSON.parse(d.fields) as FieldId[]);
    /** Whether version `n` has not all of what was declared, which the one before it had. */
    const drops = (n: number): boolean => {
      const has = (k: number) => versions[k]?.compiled.tables.find((x) => x.id === table);
      const [was, now] = [has(n - 1), has(n)];
      if (was === undefined) return false;
      if (now === undefined) return true;
      return (fields ?? []).some(
        (f) => was.fields.some((x) => x.id === f) && !now.fields.some((x) => x.id === f),
      );
    };
    /** The operations of `world` that bear on it after `from` and up to `to`, in order. */
    const stepsIn = (world: World, from: number, to: number): Step[] =>
      [
        ...(gone ? [] : values),
        ...(gone ? [] : others)
          .filter((x) => x.rows.has(id) || lists(x))
          .map((x): Step => ({ op: x.confirmed, kind: "deletion" })),
        ...(gone ? [] : [...world]).map((x): Step => ({ op: x.cancelled, kind: "cancellation" })),
        ...switches,
      ]
        .filter((x) => x.op > from && x.op <= to)
        .sort((a, b) => a.op - b.op);
    /**
     * The versions whose values the judgement at operation `v` went by: those of then, or of the
     * declaration for what came before it. None given: the values are the same as now's.
     */
    const asOf = (v: number) => convertedSince(Math.max(v, d.op), fields);
    /** What it saw differs, on the scope, from the target after operation `v`, which is `after`. */
    const differs = async (after: TargetState, scope: PremiseScope, v: number): Promise<boolean> =>
      premiseDelta(await read(await seenBy(v), saw, asOf(v)), after, scope).length > 0;
    /** Whether what it saw can be read to compare, by the deletions up to operation `v`. */
    const canCompare = async (scope: PremiseScope, v: number): Promise<boolean> =>
      comparable(tx, t, id, await seenBy(v), scope, v);

    let versions$: Promise<ReadonlySet<number>> | undefined;
    /** The versions the target's own changes after what it saw gave it, the deletions left out too. */
    const ownVersions = (): Promise<ReadonlySet<number>> => {
      versions$ ??= (async () => {
        const ever = await rowVersionsEver(tx, t.id, id);
        return new Set((await ownChanges(tx, t, id, seen)).filter((v) => ever.has(v)));
      })();
      return versions$;
    };

    /**
     * `mark` after `step`, judged as a declaration is when it is written: by the values alone. The
     * first version that differs need not have changed what was declared itself: a constant a switch
     * filled in since is no part of what was seen, and a switch gives the row no version.
     */
    const whenWritten = async (mark: Mark, step: Step, world: World): Promise<Mark> => {
      if (step.kind === "switch") return mark;
      const n = asOf(step.op);
      const [before, after] = [await read(step.op - 1, world, n), await read(step.op, world, n)];
      // A deletion that leaves the row revoked, as it was, is no change of it (01-objects «The
      // version mark ver»), whatever values lie under the revoke.
      if (step.kind !== "values" && revoked(before) && revoked(after)) return mark;
      const scope = await scopeAt(step.op);
      if (!(await differs(after, scope, step.op))) return null;
      if (mark !== null) return mark;
      const moved = premiseDelta(before, after, scope).length > 0;
      // A deletion or a cancellation goes by what it changes of the row in `world`: a version it gave
      // while another deletion counted, left out here, need not be one.
      const own =
        step.kind === "values"
          ? (await ownVersions()).has(step.op)
          : premiseDelta(before, after, {}).length > 0;
      if (!moved) {
        if (!own) return null;
        // Changing nothing of what was declared, it is the one where that did not differ before (a
        // constant filled in counts as seen up to the row's first change), or differed by a constant
        // filled in since, which is no operation on the row. Else the difference is of a deletion
        // left out, and this is not what it is since.
        const byConstant = async () => {
          for (const f of filled.filter((x) => x > seen && x < step.op))
            if (
              premiseDelta(await read(f - 1, world, n), await read(f, world, n), scope).length > 0
            )
              return true;
          return false;
        };
        if ((await differs(before, scope, step.op - 1)) && !(await byConstant())) return null;
      }
      const reason = await reasonOf(tx, t, id, step.op as OpNumber, before, after, scope);
      return { reason, since: step.op };
    };

    /** `mark` after `step`, judged as the operation judged it when it came. */
    const judged = async (
      mark: Mark,
      step: Step,
      world: World,
      /** Whether a deletion it was written under is left out: not changed, it may differ all the same. */
      leftOut = false,
    ): Promise<Mark> => {
      if (step.kind === "switch")
        return mark === null && drops(step.to as number)
          ? { reason: "schema_switched", since: step.op }
          : mark;
      if (mark?.reason === "schema_switched") return mark;
      const scope = await scopeAt(step.op);
      const n = asOf(step.op);
      const [before, after] = [await read(step.op - 1, world, n), await read(step.op, world, n)];
      const moved = premiseDelta(before, after, scope).length > 0;
      const asSeen = async (): Promise<boolean> => {
        if (inErasedStretch(stretches, seen)) {
          // Once erased, not comparable; before that it was, and what it held is gone.
          if ((await erasedAt(seen)) <= step.op) return false;
          throw new Untold();
        }
        return !(await differs(after, scope, step.op)) && canCompare(scope, step.op);
      };
      if (step.kind === "values") {
        // Only a change on its range bears on it (02-integrity «Detection»).
        if (!moved) return mark;
        if (mark !== null) return (await asSeen()) ? null : mark;
        const reason = await reasonOf(tx, t, id, step.op as OpNumber, before, after, scope);
        return { reason, since: step.op };
      }
      const here = { reason: "deleted", since: step.op };
      if (step.kind === "cancellation") {
        // Another value is back: a change since the cancellation, but where an operation that
        // stands changes it as well with the deletion left out. The same value is none.
        if (!moved) return mark;
        if (await asSeen()) return null;
        const without = new Set([...world].filter((x) => x.cancelled !== step.op));
        return (await standing(step.op, without)) ?? here;
      }
      // About more days than before, what they hold changes it only where it had held till then.
      const widened =
        others.some((x) => x.confirmed === step.op && lists(x)) &&
        !others.some((x) => x.confirmed < step.op && lists(x)) &&
        !(leftOut && (await differs(before, await scopeAt(step.op - 1), step.op - 1)));
      if (mark === null) return (widened ? !(await asSeen()) : moved) ? here : null;
      // Changed, and its values as they were: they are not those seen now either.
      if (moved && (await asSeen())) return null;
      return moved || (await changesNothing(mark.since, scope, step.op, world, asOf(step.op)))
        ? here
        : mark;
    };

    /** What the operations that stand make of what it saw, up to `to`. */
    const standing = async (to: number, world: World): Promise<Mark> => {
      if (inErasedStretch(stretches, seen)) throw new Untold();
      let mark: Mark = null;
      for (const step of stepsIn(world, seen, to)) {
        if (step.kind === "cancellation") continue;
        mark =
          step.op < d.op
            ? await whenWritten(mark, step, world)
            : await judged(mark, step, world, true);
      }
      return mark;
    };

    /** The mark it would have been written with, in `world`, its own request's changes included. */
    const rewritten = async (world: World, first: number): Promise<Mark> => {
      if (inErasedStretch(stretches, seen)) throw new Untold();
      let mark: Mark = null;
      let from = seen;
      // By the values of now, which are those of the declaration only when no switch has changed them.
      if (world.size === 0 && asOf(d.op) === undefined) {
        // Up to the first of those left out, the row was as it is without them.
        if (inErasedStretch(stretches, first - 1)) throw new Untold();
        const ever = await rowVersionsEver(tx, t.id, id);
        mark = (await changedSince(tx, t, id, seen, ever, await scopeAt(first - 1), first)) ?? null;
        from = first - 1;
      }
      for (const step of stepsIn(world, from, d.op))
        mark = await (step.op < d.op ? whenWritten : judged)(mark, step, world);
      return mark;
    };

    /** Those confirmed after it and before the declaration. */
    const between = onRow.filter((x) => x.confirmed > seen && x.confirmed < d.op);
    const written = () => rewritten(saw, Math.min(...between.map((x) => x.confirmed)));
    return {
      written,
      scopeAt,
      stepsIn,
      differs,
      canCompare,
      judged,
      lists,
      drops,
      seen,
      saw,
      between,
    };
  };

  const walk = async (d: StoredDecl, start: number): Promise<Mark> => {
    const {
      written,
      scopeAt,
      stepsIn,
      differs,
      canCompare,
      judged,
      lists,
      drops,
      seen,
      saw,
      between,
    } = about(d);
    const logged = d.op < start;
    let mark = await markBefore(tx, d, logged ? start : d.op + 1);
    // A version before this one wrote a declaration with a mark since a deletion cancelled by
    // then, and it is there still where nothing has changed it since.
    const stale = mark?.reason === "deleted" && onRow.some((x) => x.confirmed === mark?.since);
    // Written while one of those now cancelled was pending, it may be by what that one left.
    const under = !logged && between.some((x) => x.cancelled > d.op);
    const world: World = logged && !stale ? new Set() : saw;
    const from = logged && !stale ? start - 1 : d.op;
    const dropped = switches.find((x) => x.op > d.op && x.op < seq && drops(x.to as number));
    if (dropped !== undefined && dropped.op > from) {
      // What it was about can no longer be read. The mark stands when nothing between bears on it;
      // else what it would be is not told by the log.
      if (mark?.reason === "schema_switched") return mark;
      if (stale || under || (await happened(from, dropped.op, world, lists))) throw new Untold();
      return mark ?? { reason: "schema_switched", since: dropped.op };
    }
    // Dropped before that: nothing since moves a mark, nor does this. A declaration not changed, as
    // 0.7.2 and earlier leave one they compared by the fields still there, is judged on until it is.
    if (dropped !== undefined && mark !== null) return mark;
    if ((stale || under) && between.length > 0) mark = await written();
    else if (stale && logged) mark = await markBefore(tx, d, d.op + 1);
    let last = from;
    for (const step of stepsIn(world, from, seq)) {
      mark = await judged(mark, step, world);
      if (dropped !== undefined && mark !== null) return mark;
      last = step.op;
    }
    if (gone) return mark;
    const scope = await scopeAt(seq);
    const now = await stored(seq);
    if (premiseDelta(await read(last, world), now, scope).length === 0) return mark;
    const asSeen =
      !inErasedStretch(stretches, seen) &&
      !(await differs(now, scope, seq)) &&
      (await canCompare(scope, seq));
    return asSeen ? null : { reason: "deleted", since: seq };
  };
  const untold = async (d: StoredDecl, cancelled: readonly Cancelled[]): Promise<Mark> => {
    const here = { reason: "deleted", since: seq };
    // Still true to the log, but where it is since a deletion that no longer counts.
    if (d.state === "changed")
      return cancelled.some((x) => x.confirmed === d.since)
        ? here
        : { reason: d.reason as string, since: d.since as number };
    // Not changed until now: so still, where the values are as they were and what it saw can be
    // read to compare.
    if (gone) return here;
    const { scopeAt, canCompare, seen } = about(d);
    const scope = await scopeAt(seq);
    const moved = premiseDelta(await stored(seq - 1), await stored(seq), scope).length > 0;
    return moved || inErasedStretch(stretches, seen) || !(await canCompare(scope, seq))
      ? here
      : null;
  };
  return { walk, written: (d) => about(d).written(), untold };
}

const revoked = (x: TargetState): boolean => x.kind === "row" && x.presence === "revoked";

/** `of`, each key worked out once. */
function kept<X>(of: (v: number) => Promise<X>): (v: number) => Promise<X> {
  const known = new Map<number, Promise<X>>();
  return (v) => {
    const x = known.get(v) ?? of(v);
    known.set(v, x);
    return x;
  };
}
