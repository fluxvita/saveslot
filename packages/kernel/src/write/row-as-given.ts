// A row or entity as the log last gave it (09-event-format §5.7: "The judgement result of an item of
// contribution (status in effect, interval, `deps`) is the one given by the most recent event in the
// log: this event, or the `restated/<k>` of a later `deletion.confirmed` / `deletion.cancelled`").
//
// The row's own records, read without the blocks deletions list or cleared, each contribution item
// taking the judgement (status, interval, `deps`, and the content where one is given) of the most
// recent readable `restated/<k>` a deletion confirmation not cancelled, or a cancellation, gave it,
// in log order; an item last restated as `dropped` is no item. Nothing is judged again: this is what
// `apply` stores (apply/deletion.ts, apply/row-items.ts), read for judging. A restatement block a
// deletion not cancelled lists (pending) or cleared (carried out) is not read, like any block so
// listed.

import type { OpNumber } from "@fluxvita/saveslot-contract-core";
import type { OpRecord, RecordedItem } from "../judge/index.ts";
import { givenByRecords, overlay } from "../judge/restate.ts";
import { executedTouching } from "../store/erased.ts";
import type { ReadTx } from "../store/ports.ts";
import { rawContentOf } from "../store/readable-content.ts";
import { canonical, type IntervalSet, unionOf } from "../time/index.ts";
import { type PriorLog, priorDeletions } from "./deletion-row.ts";
import { WriteError } from "./errors.ts";
import {
  decodeDeletionRecords,
  decodeRecords,
  type RowContext,
  restatementBlocks,
  type StoredEvent,
} from "./record.ts";
import { rowRecords } from "./row-replay.ts";

export interface AsGiven {
  readonly records: readonly OpRecord[];
  /** The deletion events (confirmations and cancellations) that list the row, in log order. */
  readonly touchedBy: readonly number[];
  /**
   * Whether a restatement gave an item of the row a status or an interval other than its own
   * block's (or an item its own block no longer gives): 07-scope-v1 §3.4 case (2).
   */
  readonly rejudged: boolean;
  /** What this reading cannot settle: the row is not judged in this version. */
  readonly unknown?: string;
}

const intervalKey = (v: readonly { from: unknown; to: unknown }[]) =>
  JSON.stringify(canonical([...v] as never));

/**
 * The records of a row (`asWritten`: its own events, without the blocks deletions list or cleared,
 * as `rowEvents` with `ownOpsOnly` reads them) as the log last gave them, with `prior` the slot's
 * deletions and deletion events and `id` the row or entity.
 */
export function recordsAsGiven(
  ctx: RowContext,
  id: string,
  asWritten: readonly StoredEvent[],
  prior: PriorLog,
): AsGiven {
  const unreadable = new Set<string>();
  const records = decodeRecords(ctx, asWritten, unreadable);
  const rowSeqs = new Set(asWritten.map((e) => e.header.seq as number));
  const byId = new Map(prior.deletions.map((d) => [d.id, d]));
  // Only the deletion events that may list the row are decoded: a position in one of its events,
  // a result naming it, or a restatement of one of its items (09 §5.9). A slot's deletion
  // (`target.kind` `slot`) restates no row and lists no block of one.
  const mayList = (e: StoredEvent) =>
    (e.blocks["target"] as { kind?: unknown } | undefined)?.kind !== "slot" &&
    Object.entries(e.blocks).some(([p, v]) =>
      p === "positions"
        ? Array.isArray(v) && v.some((x) => rowSeqs.has(Number((x as { seq?: unknown }).seq)))
        : /^results\/\d+\/target$/.test(p)
          ? ((v as { row?: unknown; entity?: unknown } | null)?.row ??
              (v as { entity?: unknown } | null)?.entity) === id
          : /^restated\/\d+$/.test(p) &&
            rowSeqs.has(Number((v as { event?: unknown } | null)?.event)),
    );
  const rowLevel = prior.events.filter(mayList);
  const decoded = decodeDeletionRecords(ctx, rowLevel)
    .filter((r) => r.kind === "deletion" || r.kind === "cancellation")
    .sort((a, b) => a.event - b.event);
  const cancelled = (deletion: string) => byId.get(deletion)?.state === "cancelled";
  // A block a deletion not cancelled lists or cleared is not read, a restatement block included.
  const listed = new Set<string>();
  for (const r of decoded) {
    if (r.kind !== "deletion" || cancelled(r.id)) continue;
    for (const p of r.positions) listed.add(`${p.seq} ${p.path}`);
  }
  const eventAt = new Map(prior.events.map((e) => [e.header.seq as number, e]));
  let given = givenByRecords(records);
  const touchedBy: number[] = [];
  for (const r of decoded) {
    const e = eventAt.get(r.event);
    if (e === undefined) throw new Error(`no event ${r.event} for its own record`);
    const readable = restatementBlocks(ctx, e.blocks).filter(
      (x) => !listed.has(`${r.event} restated/${x.k}`),
    );
    const on = readable.map((x) => x.restatement).filter((x) => rowSeqs.has(x.item.event));
    const lists =
      r.results.some((x) => x.id === id) ||
      on.length > 0 ||
      (r.kind === "deletion" && r.positions.some((p) => rowSeqs.has(p.seq)));
    if (lists) touchedBy.push(r.event);
    if (r.kind === "deletion" && cancelled(r.id)) continue;
    if (on.length > 0) given = overlay(given, on, new Set(), records);
  }
  let rejudged = false;
  let unknown: string | undefined;
  const out = records.map((r): OpRecord => {
    if (!("items" in r)) return r;
    const targets = new Set<string>(r.items.map((x) => x.target));
    for (const et of given.keys()) {
      const [ev, t] = et.split("/") as [string, string];
      if (Number(ev) === r.event) targets.add(t);
    }
    const items: RecordedItem[] = [];
    for (const t of [...targets].sort()) {
      for (const b of given.get(`${r.event}/${t}`) ?? []) {
        const ref = `${r.event}/${t}/${b.k}`;
        const own = r.items.find((x) => x.target === t && x.k === b.k);
        if (b.status === "dropped") {
          rejudged = true;
          continue;
        }
        if (b.restatement !== true && unreadable.has(ref)) {
          // An interval block listed or cleared that no readable restatement gives again: an
          // existence item so is taken away (apply/deletion.ts); a field item's own block is then
          // gone too, so one still there is a log this reading does not know.
          rejudged = true;
          if (t !== "existence")
            unknown ??= `the interval of ${ref} is neither readable nor restated`;
          continue;
        }
        if (
          b.restatement === true &&
          (own === undefined ||
            unreadable.has(ref) ||
            own.status !== b.status ||
            intervalKey(own.valid) !== intervalKey(b.valid))
        )
          rejudged = true;
        if (b.content === undefined) {
          unknown ??= `no content for ${ref}`;
          continue;
        }
        items.push({
          target: t as RecordedItem["target"],
          k: b.k,
          status: b.status,
          valid: b.valid,
          content: b.content,
          ...(b.carried !== undefined ? { carried: b.carried } : {}),
          deps: b.deps,
          ...(own?.onExistence === true && b.status === "candidate"
            ? { onExistence: true as const }
            : {}),
          ...(own?.schemaConst !== undefined ? { schemaConst: own.schemaConst } : {}),
          ...(own?.constSource !== undefined ? { constSource: own.constSource } : {}),
        });
      }
    }
    // An undo is awaiting while one of its write-backs is; one a deletion put in effect reads
    // applied, its write-backs restated so (write/record.ts).
    if (r.kind === "undo") {
      const status = items.some((y) => y.status === "awaiting") ? "awaiting" : "applied";
      return { ...r, status, items } as OpRecord;
    }
    return { ...r, items } as OpRecord;
  });
  return { records: out, touchedBy, rejudged, ...(unknown !== undefined ? { unknown } : {}) };
}

/**
 * Whether a deletion confirmation or cancellation before `before` lists the row `id` whose own
 * events are `own`: its `positions` hold a block of one of them, a `results/<k>/target` names the
 * row, or a `restated/<k>` restates one of its items (`recordsAsGiven`'s `mayList`).
 */
async function listedByDeletion(
  tx: ReadTx,
  id: string,
  own: readonly StoredEvent[],
  before: number | undefined,
): Promise<boolean> {
  // The deletion events before the read first, by `log_events`' index on the type; then, by
  // `log_content`'s key (`rawContentOf`), their blocks that list the row, filtered in the query (as
  // `deletionChanges` reads them): one join of the two tables leaves the planner free to scan the
  // whole content table where its statistics are stale. The bound is left out when there is none,
  // and kept off the events' primary key when there is (`seq + 0`): with stale statistics the
  // planner otherwise intersects the type's index with a scan of every event before the bound. No
  // filter by slot: no index on the events holds it.
  // The `restated/%` branch lists no row the other two miss in this version: no deletion that
  // reaches execution restates an item across rows (03-deletion «After deletion»), so an item is
  // restated only where the deletion changed the row's own writes, whose blocks its `positions`
  // list (a cancelled confirmation is read here as well); and `results` lists every row with an
  // item restated but an event or timeless row revoked before and after (09-event-format «Which to
  // list»). It is kept as a safeguard in the safe direction: a row it alone listed would only go
  // down the full reading. Once restatements across rows are opened (a revoke on a referenced row
  // awaiting confirmation, an external key's sync baseline), a row only a `restated/<k>` names can
  // occur, and a fixed case must pin this branch.
  const deletions =
    before === undefined
      ? await tx.query<{ seq: unknown }>(
          `SELECT seq FROM log_events WHERE type IN ('deletion.confirmed', 'deletion.cancelled')`,
        )
      : await tx.query<{ seq: unknown }>(
          `SELECT seq FROM log_events WHERE type IN ('deletion.confirmed', 'deletion.cancelled') AND seq + 0 < $1`,
          [before],
        );
  if (deletions.rows.length === 0) return false;
  const seqs = own.map((e) => e.header.seq as number);
  const r = await tx.query(
    `SELECT 1 FROM ${rawContentOf(
      "$1",
      `x.body IS NOT NULL AND (
         (x.path = 'positions' AND EXISTS (
           SELECT 1 FROM jsonb_array_elements(x.body::jsonb) q
           WHERE (q ->> 'seq')::bigint = ANY($2)))
         OR (x.path LIKE 'results/%/target'
           AND COALESCE(x.body::jsonb ->> 'row', x.body::jsonb ->> 'entity') = $3)
         OR (x.path LIKE 'restated/%' AND (x.body::jsonb ->> 'event')::bigint = ANY($2))
       )`,
    )} c LIMIT 1`,
    [deletions.rows.map((x) => Number(x.seq)), seqs, id] as never,
  );
  return r.rows.length > 0;
}

/** The slot's deletions, read once per transaction (as `rowRecords` does for the replay). */
const priorPerTx = new WeakMap<ReadTx, Map<string, PriorLog>>();

/** The records a write path reader judges a row on, and how they were read. */
export interface RowRead {
  readonly records: readonly OpRecord[];
  /** Read as the log last gave it; absent where read on the pending deletions' replay instead. */
  readonly given?: AsGiven;
  /**
   * Read on the pending deletions' replay (`rowRecords`): pending deletions touch the row, the
   * reading as given refuses it (a deletion opened or merged an item on it, or gave an item its
   * candidates again; 07-scope-v1 §3.4), and the replay answers.
   */
  readonly replayed?: true;
}

/** Tests only: read a row pending deletions touch on their replay first, as before reading it as given. */
let replayFirstForTests = false;
export function readOnReplayFirstForTests(on: boolean): void {
  replayFirstForTests = on;
}

/**
 * A row's records as the write path judges it: as the log last gave it (`recordsAsGiven`), the same
 * before and after a deletion is carried out, on a row written again after a deletion, and on one
 * pending deletions touch, where it is the state their replay leaves (09-event-format §5.7: a
 * deletion confirmation restates what its replay judged again; `rowRecords` is that replay, which
 * tests hold this to). Where that reading refuses a row pending deletions touch (the item events
 * this version does not decode, 07-scope-v1 §3.4) and their replay answers, the replay's records.
 * `events`: the row's own events as the caller reads them; `before`: the row as of just before that
 * event. A row neither reading settles is refused `not_implemented` (`executed_deletion_on_row`
 * where a carried-out deletion touched it).
 */
export async function readRowRecords(
  tx: ReadTx,
  ctx: RowContext,
  id: string,
  events: readonly StoredEvent[],
  before?: number,
): Promise<RowRead> {
  // A receipt's reading of the row before the request (`before`): on the pending deletions' replay
  // first where it answers, as when every write read such a row so. That replay takes the deletions
  // pending now, those confirmed after `before` too, which the reading as given before `before`
  // does not; the receipt stays as it was.
  if (replayFirstForTests || before !== undefined) {
    const replayed = await rowRecords(tx, ctx, id, events, before);
    if (replayed !== undefined) return { records: replayed.records, replayed: true };
  }
  const own = events.filter((e) => before === undefined || (e.header.seq as number) < before);
  const first = own[0]?.header.seq;
  // No deletion confirmation or cancellation lists the row (a position in one of its events, a
  // result naming it, a restatement of one of its items): read as written, which is then as the log
  // last gave it, with no deletion event read. Asked of the log by two keyed reads
  // (`listedByDeletion`), so that a write to a row no deletion touched does not decode the slot's
  // deletions.
  if (first === undefined || !(await listedByDeletion(tx, id, own, before))) {
    const records = decodeRecords(ctx, own);
    return { records, given: { records, touchedBy: [], rejudged: false } };
  }
  const prior = await priorOf(tx, first as number, before);
  const refuse = async (
    message: string,
    detail: Record<string, unknown> = {},
  ): Promise<RowRead> => {
    // Where pending deletions touch the row and their replay answers, that replay's state, which
    // is the one they leave (03-deletion «Cancelling a deletion and the grace period»).
    const replayed = await rowRecords(tx, ctx, id, events, before);
    if (replayed !== undefined) return { records: replayed.records, replayed: true };
    const executed = await executedTouching(
      tx,
      own.map((e) => e.header.seq as number),
    );
    throw new WriteError("internal", message, {
      ...detail,
      reason: "not_implemented",
      ...(executed ? { kind: "executed_deletion_on_row" } : {}),
    });
  };
  let given: AsGiven;
  try {
    given = recordsAsGiven(ctx, id, own, prior);
  } catch (e) {
    // The item layer's refusals (a deletion gave an item its candidates again): the same as with
    // the row read as written, named as on a row a carried-out deletion touched where one did.
    if (
      e instanceof WriteError &&
      e.detail.reason === "not_implemented" &&
      e.detail["kind"] === undefined
    )
      return refuse(e.message, e.detail);
    throw e;
  }
  if (given.unknown !== undefined)
    return refuse(`judging this row is not implemented: ${given.unknown}`);
  return { records: given.records, given };
}

/**
 * The slot's deletions and deletion events (`priorDeletions`), once per transaction and slot, of
 * the slot of the event `first`; those before `before` when given.
 */
async function priorOf(tx: ReadTx, first: number, before?: number): Promise<PriorLog> {
  const slot = (
    await tx.query<{ slot: string | null }>("SELECT slot FROM log_events WHERE seq = $1", [first])
  ).rows[0]?.slot;
  if (slot === null || slot === undefined) return { deletions: [], events: [] };
  let bySlot = priorPerTx.get(tx);
  if (bySlot === undefined) {
    bySlot = new Map();
    priorPerTx.set(tx, bySlot);
  }
  let p = bySlot.get(slot);
  if (p === undefined) {
    p = await priorDeletions(tx, slot);
    bySlot.set(slot, p);
  }
  return before === undefined
    ? p
    : { ...p, events: p.events.filter((e) => (e.header.seq as number) < before) };
}

/**
 * Where an item a deletion event judged again counts by that event's record, not at its own
 * operation number, for a write with the version `seen` judged as it enters the log before `before`
 * (09-references-conflict-sync «Conflict criteria», the interval of L; decision record
 * version-current-until-deletion). For each item of the row `id` (its own events `events`): E is the
 * deletion confirmation or cancellation of its latest readable restatement (`restated/<k>`; not a
 * cancelled deletion's confirmation, not a block a deletion not cancelled lists or cleared). When
 * `seen` was current until just before E, on the log as written (no operation between took effect
 * as written, no deletion event between changed the row: listed with an outcome other than
 * `sources_changed`), the item is left out where E's record has it give the value: the stretches
 * of E's `results/<k>/fields/<f>/<j>` whose `carried` is the item. By operation, then target.
 */
export async function exemptions(
  tx: ReadTx,
  ctx: RowContext,
  id: string,
  events: readonly StoredEvent[],
  seen: number,
  before: number,
): Promise<ReadonlyMap<OpNumber, ReadonlyMap<string, IntervalSet>>> {
  const out = new Map<OpNumber, Map<string, IntervalSet>>();
  const own = events.filter((e) => (e.header.seq as number) < before);
  const first = own[0]?.header.seq;
  if (first === undefined || !(await listedByDeletion(tx, id, own, before))) return out;
  const prior = await priorOf(tx, first as number, before);
  const written = decodeRecords(ctx, own);
  const opOf = new Map(written.map((r) => [r.event as number, r.op as number]));
  const rowSeqs = new Set(own.map((e) => e.header.seq as number));
  const byId = new Map(prior.deletions.map((d) => [d.id, d]));
  const cancelled = (deletion: string) => byId.get(deletion)?.state === "cancelled";
  // A slot's deletion (`target.kind` `slot`) restates no row and lists no block of one.
  const ofRows = prior.events.filter(
    (e) => (e.blocks["target"] as { kind?: unknown } | undefined)?.kind !== "slot",
  );
  const decoded = decodeDeletionRecords(ctx, ofRows)
    .filter((r) => r.kind === "deletion" || r.kind === "cancellation")
    .sort((a, b) => a.event - b.event);
  const listed = new Set<string>();
  for (const r of decoded) {
    if (r.kind !== "deletion" || cancelled(r.id)) continue;
    for (const p of r.positions) listed.add(`${p.seq} ${p.path}`);
  }
  const eventAt = new Map(prior.events.map((e) => [e.header.seq as number, e]));
  const latest = new Map<string, (typeof decoded)[number]>();
  for (const r of decoded) {
    if (r.kind === "deletion" && cancelled(r.id)) continue;
    const e = eventAt.get(r.event);
    if (e === undefined) continue;
    for (const x of restatementBlocks(ctx, e.blocks)) {
      if (listed.has(`${r.event} restated/${x.k}`)) continue;
      const item = x.restatement.item;
      if (rowSeqs.has(item.event)) latest.set(`${item.event}/${item.target}`, r);
    }
  }
  const changedRow = (r: (typeof decoded)[number]) =>
    r.results.some((x) => x.id === id && x.outcome !== "sources_changed");
  const currentUntil = (at: number) =>
    !written.some(
      (w) =>
        w.op > seen && w.op < at && "items" in w && w.items.some((i) => i.status === "applied"),
    ) && !decoded.some((r) => r.op > seen && r.op < at && changedRow(r));
  for (const [key, r] of latest) {
    if (!currentUntil(r.op)) continue;
    const [ev, target] = key.split("/") as [string, string];
    const op = opOf.get(Number(ev));
    if (op === undefined || op <= seen) continue;
    const given = r.results
      .filter((x) => x.id === id)
      .flatMap((x) => x.stretches)
      .filter(
        (st) =>
          st.field === target &&
          st.valid !== undefined &&
          st.carried.some((c) => c.event === Number(ev) && c.target === target),
      )
      .map((st) => st.valid as IntervalSet);
    if (given.length === 0) continue;
    const byTarget = out.get(op as OpNumber) ?? new Map<string, IntervalSet>();
    byTarget.set(target, unionOf(...given));
    out.set(op as OpNumber, byTarget);
  }
  return out;
}
