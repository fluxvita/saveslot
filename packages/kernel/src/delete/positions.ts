// A deletion's positions (docs/zh-CN/spec/09-event-format.md §5.9 `positions`, §3.5 rule 1):
// the content blocks a `deletion.confirmed` lists, to be read no more from the confirmation on and
// cleared when it falls due.
//
// By the rows of the §5.9 table:
//   1. the deleted sources' own blocks (`text`, `file`, `request`, `stated_at`);
//   2. the blocks of the contributions they take away: `fields/<t>/*`, `sources/<t>/*`,
//      `literal/<t>/*`, `span/<t>/*` of each (event, target), `span/existence/*` on existence;
//   3. the raw parameters and request identifiers of the operations that cite them: a write head's
//      `ops/<i>/set/<f>` by that field's value sources in op i, `ops/<i>/valid` by its interval's
//      sources (an interval nobody gave has none and is never listed: `HeadBlocks.unsaid`),
//      `ops/<i>/refs` by all of op i's evidence, `ops/<i>/premise_valid/<j>` without `deps` as the block it comes from (§5.7: `given` all the op's evidence, `row_time` the
//      op's own time block, or all the op's evidence where its time field is a no-op); any head event's `task`, `request_key`, `idempotency` by every
//      source of the operation (§5.1), those cited without a value resting on them too
//      (`op_sources` of a base write, a write head or an `item.resolved`). "All of op i's evidence" is its `api_call`, what its base
//      writes cite, and every other source the operation recorded (the request's evidence and the
//      ops' inline evidence, which the log does not tell apart: more, never less);
//   4. blocks whose `deps` name a contribution taken away (by (event, target), not by index) or a
//      restated item (by item, whatever it is restated as); `backfill/…` of a switch only by the
//      first (§3.5 rule 1's exception);
//   5. a `sources/<f>/<k>` carrying a contribution taken away or a restated item, whatever it is
//      restated as, with the `fields/<f>/<k>` of the same item; a deletion event's `results/…` or
//      `restated/<k>` carrying one taken away or restated, as for `deps`;
//   4a. an index only cancelled deletions gave (§3.5 rule 1): once a block that gave it an interval
//      is listed, the blocks resting on it, by `deps` or a carried item, are listed with it, to no
//      new block; nothing is restated for it;
//   6. the event's own `summary`.
// What becomes invalid with them (§5.9 «those that become invalid as a consequence»: the checksums of
// the switches that rebuild a table otherwise, and the hash of a decision that confirmed an item
// entry listed) the caller adds, by the whole list.
// Blocks of the deletion event itself are never listed besides its `summary`: what it gives
// is what holds after it. Blocks removed by a tombstone are not listed; blocks another pending
// deletion lists are (each deletion lists its own in full).
//
// `positionsOf` is pure; `readPositionIndex` reads what it needs. They read `log_content` and
// `block_deps` directly, not through the log's block reads, on purpose: a block a pending
// deletion lists is still listed here.

import type { JsonValue, Seq } from "@fluxvita/saveslot-contract-core";
import type { BlockAddress, ItemRef, OpRecord, Restatement, Target } from "../judge/index.ts";
import type { LatestGiven } from "../judge/restate.ts";
import { type BaseCitations, cites } from "../judge/taken.ts";
import type { ReadTx } from "../store/ports.ts";
import { rawContentOf } from "../store/readable-content.ts";
import { givesItemsAgain } from "../store/restating.ts";

/** A row of `block_deps` whose block is present: block `path` of `seq` rests on a contribution. */
export interface DepHit {
  readonly seq: Seq;
  readonly path: string;
  readonly event: Seq;
  /** Field ID, or `existence`. */
  readonly target: string;
  readonly k: number;
  readonly kind: "deps" | "carried";
}

/** A write head of an operation citing the sources, as the positions need it. */
export interface HeadBlocks {
  /** The operation number: the head's seq. */
  readonly op: Seq;
  /** Its present blocks' paths. */
  readonly paths: readonly string[];
  /** `ops/<i>/premises/<j>`'s `range`, by `"<i>/<j>"`, for each `premise_valid` there is. */
  readonly premiseRanges: ReadonlyMap<string, string>;
  /** Whether `ops/<i>/premise_valid/<j>` has `deps`, by `"<i>/<j>"`. */
  readonly premiseDeps: ReadonlySet<string>;
  /**
   * Where op `i`'s own business time is, by `i` (a `row_time` premise's source, §5.7): a state
   * table's `ops/<i>/valid`, or an event table's time field `ops/<i>/set/<field>`; none for a
   * timeless table. Only for a write head.
   */
  readonly timeBlock: ReadonlyMap<number, string>;
  /**
   * The ops on an event table whose time field is a no-op (`ops/<i>/noop`, §5.7), with the row and
   * the field: no block of the write holds the day a `row_time` premise took from it.
   */
  readonly sameTime: ReadonlyMap<number, { readonly row: string; readonly field: Target }>;
  /**
   * The ops whose `ops/<i>/valid` has neither end as the caller's: from now to the next change, or
   * a correction's span. Such a block has no source when the op's base write has no interval
   * sources either (§5.7). A caller may write the next change out: that base write has them.
   */
  readonly unsaid: ReadonlySet<number>;
  /**
   * The older sources an op without a base write cites (`ops/<i>/op_sources`, §5.7), by `i`, and
   * those its interval comes from (`ops/<i>/valid_sources`).
   */
  readonly cited: ReadonlyMap<
    number,
    { readonly op: readonly Seq[]; readonly valid: readonly Seq[] }
  >;
}

/** What `positionsOf` works on, read by `readPositionIndex`. */
export interface PositionIndex {
  /** The deleted sources' present data blocks (of `source.recorded` events only: a write head's
   * `request` is metadata of the same name). */
  readonly sourceBlocks: readonly BlockAddress[];
  /** The present block paths of each event with a contribution taken away. */
  readonly eventPaths: ReadonlyMap<Seq, readonly string[]>;
  /**
   * The decisions citing the sources (`op_sources` of an `item.resolved`, §5.8), by operation
   * number: an older source a decision cites is named nowhere else. Absent: none.
   */
  readonly decisions?: readonly Seq[];
  /** Each `source.recorded` of the operations citing the sources, by operation. */
  readonly operationSources: ReadonlyMap<Seq, readonly Seq[]>;
  /**
   * The evidence of an operation not tied to one op (`source.recorded` other than an `api_call`
   * or a `page_action`):
   * the request's evidence and the ops' inline evidence, which the log does not tell apart.
   */
  readonly requestEvidence: ReadonlyMap<Seq, readonly Seq[]>;
  /** The `api_call` or `page_action` sources of a write's op (`target.op_index`), by `"<op>/<i>"`. */
  readonly apiCalls: ReadonlyMap<string, readonly Seq[]>;
  /** The base writes of the operations citing the sources (with every other base write the caller read). */
  readonly bases: readonly BaseCitations[];
  /** The write heads of those operations. */
  readonly heads: readonly HeadBlocks[];
  /**
   * Dependency rows on the events with a contribution taken away or an item restated, and on the
   * indices only cancelled deletions gave (`onlyCancelled`).
   */
  readonly deps: readonly DepHit[];
  /** `proposed/<k>` blocks with one dep only (`"<seq> <path>"`), as v0.4 to 0.5.0-rc.1 wrote them. */
  readonly soleDep?: ReadonlySet<string>;
  /**
   * The indices only cancelled deletions gave (09 §5.7: not written by the operation, every block
   * that gave an interval a cancelled deletion's `restated/<k>`), by `${event}/${target}/${k}`,
   * each with the blocks that gave it an interval (`givers`) and every `restated/<k>` of it
   * (`restating`: their index rows name the item they restate, not a dep), as `${seq} ${path}`.
   * Absent: none.
   */
  readonly onlyCancelled?: ReadonlyMap<
    string,
    { readonly givers: readonly string[]; readonly restating: readonly string[] }
  >;
}

export interface PositionsInput {
  readonly sources: readonly Seq[];
  /** The (event, target) contributions taken away (./taken.ts `takenAway`). */
  readonly deleted: ReadonlySet<string>;
  /**
   * The restatements of this deletion's replay alone, of every row it lists: with no other deletion
   * pending, executed ones counted (09 §3.5 rule 1: what a deletion lists does not depend on the
   * others pending, so a cancellation of one leaves the others' lists as they are). With another
   * pending, they are not the event's `restated/<k>`, which are the replay's with them.
   */
  readonly restated: readonly Restatement[];
  readonly index: PositionIndex;
  /** The deletion event's own seq. */
  readonly self: Seq;
  /**
   * Items (`<event>/<target>/<k>`) any block ever given for which rests, by its value or its
   * interval ends, on a contribution taken away or on an item this deletion restates on its own
   * (`itemsResting`). Compatibility with logs v0.4 to 0.5.0-rc.1 wrote: their `proposed/<k>`
   * entries name only the proposal's own item in `deps`, not the contributions the value and ends
   * come from (09 §5.8), so such an entry (`PositionIndex.soleDep`) is listed when the item it
   * names is one of these. An entry of this version names them itself and is listed by its `deps`.
   */
  readonly resting?: ReadonlySet<string>;
}

/**
 * The items of a row whose value (`carried`) or interval ends (`deps`) rest on a contribution
 * taken away (`deleted`, by (event, target)) or on an item `restated` names: by the row's records
 * as written and by the blocks the log last gave (`latest`), either one (more, never less).
 */
export function itemsResting(
  records: readonly OpRecord[],
  latest: LatestGiven,
  deleted: ReadonlySet<string>,
  restated: readonly Restatement[],
  /** Every restatement any deletion or cancellation event gave the row's items, cancelled ones' too. */
  everGiven: readonly Restatement[] = [],
): Set<string> {
  const re = new Set(restated.map((r) => itemKey(r.item.event, r.item.target, r.item.k)));
  const rests = (xs: readonly ItemRef[]) =>
    xs.some((d) => deleted.has(key(d.event, d.target)) || re.has(itemKey(d.event, d.target, d.k)));
  const out = new Set<string>();
  for (const r of records) {
    if (!("items" in r)) continue;
    for (const x of r.items)
      if (rests([...(x.carried ?? []), ...x.deps])) out.add(itemKey(r.event, x.target, x.k));
  }
  for (const [et, bs] of latest)
    for (const b of bs) if (rests([...(b.carried ?? []), ...b.deps])) out.add(`${et}/${b.k}`);
  for (const r of everGiven)
    if (rests([...(r.carried ?? []), ...r.deps]))
      out.add(itemKey(r.item.event, r.item.target, r.item.k));
  return out;
}

/** Tests only: plan as releases before 0.5.0 did, without listing old proposal entries. */
let oldPlan = false;
export function oldPlanForTests(on: boolean): void {
  oldPlan = on;
}
/** Whether the switch above is on: the plan's own compatibility leaves the same entries out. */
export const oldPlanNow = (): boolean => oldPlan;

const SOURCE_PATHS = new Set(["text", "file", "request", "stated_at"]);
const HEAD_IDS = new Set(["task", "request_key", "idempotency"]);

const key = (event: Seq, target: string) => `${event}/${target}`;
const itemKey = (event: Seq, target: string, k: number) => `${event}/${target}/${k}`;

/** The positions of a deletion, sorted by (seq, path) and without duplicates. Pure. */
export function positionsOf(input: PositionsInput): BlockAddress[] {
  const { index, deleted, self } = input;
  const sources = new Set(input.sources);
  const out = new Map<string, BlockAddress>();
  const add = (seq: Seq, path: string) => {
    if (seq === self && path !== "summary") return; // its own blocks: never but `summary`
    out.set(`${seq} ${path}`, { seq, path });
  };
  const hit = (xs: readonly Seq[] | undefined) => (xs ?? []).some((s) => sources.has(s));

  // 1. The deleted sources' own blocks.
  for (const b of index.sourceBlocks) if (SOURCE_PATHS.has(b.path)) add(b.seq, b.path);

  // 2. The blocks of the contributions taken away.
  const ofTarget = (t: string) =>
    t === "existence"
      ? /^span\/existence\/\d+$/
      : new RegExp(`^(fields|sources|literal|span)/${t}/\\d+$`);
  for (const k of deleted) {
    const [ev, t] = k.split("/") as [string, string];
    const re = ofTarget(t);
    for (const p of index.eventPaths.get(Number(ev)) ?? []) if (re.test(p)) add(Number(ev), p);
  }

  // 3. The raw parameters and identifiers of the operations citing the sources.
  const citing = index.bases.filter((b) => cites(b, sources));
  const ops = new Set<Seq>([...citing.map((b) => b.op), ...(index.decisions ?? [])]);
  for (const [op, xs] of index.operationSources) if (hit(xs)) ops.add(op);
  for (const h of index.heads) if ([...h.cited.values()].some((x) => hit(x.op))) ops.add(h.op);
  // Whether the day of a row an event table holds, as it was before op `i` of operation `op`, is
  // one a contribution taken away or restated gave: any on its time field before, by an earlier op
  // of the same request too (more, never less).
  const restatedAt = new Set(input.restated.map((r) => key(r.item.event, r.item.target)));
  const dayGone = (
    op: Seq,
    i: number,
    { row, field }: { readonly row: string; readonly field: Target },
  ) =>
    index.bases.some(
      (b) =>
        b.row === row &&
        (b.event < op || (b.op === op && b.opIndex !== null && b.opIndex < i)) &&
        (deleted.has(key(b.event, field)) || restatedAt.has(key(b.event, field))),
    );
  for (const h of index.heads) {
    // Otherwise the operation cites a deleted source (it is in `ops`): its identifiers go (§5.1).
    const citing = ops.has(h.op);
    if (citing) for (const p of h.paths) if (HEAD_IDS.has(p)) add(h.op, p);
    const basesOf = (i: number) => index.bases.filter((b) => b.op === h.op && b.opIndex === i);
    /** The op's own evidence, recorded with it, and what its base writes cite. */
    const recorded = (i: number) => [
      ...basesOf(i).flatMap(allCited),
      ...(index.apiCalls.get(`${h.op}/${i}`) ?? []),
      ...(index.requestEvidence.get(h.op) ?? []),
    ];
    const evidence = (i: number) => [...recorded(i), ...(h.cited.get(i)?.op ?? [])];
    const listed = new Set<string>();
    const listIf = (p: string, yes: boolean) => {
      if (!yes) return;
      listed.add(p);
      add(h.op, p);
    };
    /** Whether the interval op `i` gives rests on a deleted source, its block there or not. */
    const intervalGoes = (i: number) => {
      const given = basesOf(i).filter((b) => b.valid !== null);
      // Neither end given: nobody's words, so no source and never listed. Without a base write
      // (every field a no-op) the log does not say whether an end was given: by all the op's own
      // evidence, and the older sources its interval comes from (`valid_sources` of the head).
      if (h.unsaid.has(i) && given.length === 0 && basesOf(i).length > 0) return false;
      return hit(
        given.length > 0
          ? given.flatMap((b) => b.valid ?? [])
          : [...recorded(i), ...(h.cited.get(i)?.valid ?? [])],
      );
    };
    // set and valid first: a premise's own business time comes from one of them.
    for (const p of citing ? h.paths : []) {
      const set = /^ops\/(\d+)\/set\/(f\d+)$/.exec(p);
      if (set !== null) {
        const i = Number(set[1]);
        const field = set[2] as Target;
        const own = basesOf(i).filter((b) => b.values.has(field));
        // A key field's value is recorded only where the key is given: by all the op's evidence.
        listIf(
          p,
          hit(own.length > 0 ? own.flatMap((b) => b.values.get(field) ?? []) : evidence(i)),
        );
        continue;
      }
      const valid = /^ops\/(\d+)\/valid$/.exec(p);
      if (valid !== null) {
        listIf(p, intervalGoes(Number(valid[1])));
        continue;
      }
      const refs = /^ops\/(\d+)\/refs$/.exec(p);
      if (refs !== null) listIf(p, hit(evidence(Number(refs[1]))));
    }
    for (const p of h.paths) {
      const pv = /^ops\/(\d+)\/premise_valid\/(\d+)$/.exec(p);
      if (pv === null) continue;
      const i = Number(pv[1]);
      if (h.premiseRanges.get(`${pv[1]}/${pv[2]}`) !== "row_time") {
        listIf(p, hit(evidence(i))); // `given`: all the op's evidence.
        continue;
      }
      // `row_time` (§5.7): each end by what gave it. One from another write is in the block's
      // `deps` (4.); one this op gives, here:
      // - on a state table, by its interval's sources. The interval is not always in a block: a
      //   restatement of premises writes no `ops/<i>/valid`;
      // - on an event table, as the block of its time field; given as it was, no block holds it:
      //   by all the op's evidence. Such a block names nothing in the logs of versions before the
      //   one that gives it `deps`: it goes with what gave the row its day, too.
      const same = h.sameTime.get(i);
      const time = h.timeBlock.get(i);
      if (same !== undefined)
        listIf(
          p,
          hit(evidence(i)) || (!h.premiseDeps.has(`${pv[1]}/${pv[2]}`) && dayGone(h.op, i, same)),
        );
      else if (time !== undefined)
        listIf(p, time === `ops/${i}/valid` ? intervalGoes(i) : listed.has(time));
    }
  }

  // 4 and 5. By the dependency index.
  const restated = new Set(
    input.restated.map((r) => itemKey(r.item.event, r.item.target, r.item.k)),
  );
  for (const d of index.deps) {
    const gone = deleted.has(key(d.event, d.target));
    const re = restated.has(itemKey(d.event, d.target, d.k));
    const carriedSources = /^sources\/(f\d+)\/(\d+)$/.exec(d.path);
    if (d.kind === "carried" && carriedSources !== null) {
      if (gone || re) {
        add(d.seq, d.path);
        add(d.seq, `fields/${carriedSources[1]}/${carriedSources[2]}`);
      }
      continue;
    }
    if (/^backfill\//.test(d.path)) {
      if (gone) add(d.seq, d.path);
      continue;
    }
    if (gone || re) add(d.seq, d.path);
    else if (
      !oldPlan &&
      d.kind === "deps" &&
      /^proposed\/\d+$/.test(d.path) &&
      index.soleDep?.has(`${d.seq} ${d.path}`) === true &&
      input.resting?.has(itemKey(d.event, d.target, d.k)) === true
    )
      add(d.seq, d.path);
  }

  // 4a. The indices only cancelled deletions gave, reached through a block that gave one an
  // interval. The cancellation's own restatement as dropped has no deps: never listed so.
  const only = index.onlyCancelled ?? new Map();
  for (let size = -1; only.size > 0 && size !== out.size; ) {
    size = out.size;
    const reached = new Map([...only].filter(([, x]) => x.givers.some((b: string) => out.has(b))));
    for (const d of index.deps) {
      // Rule 1's backfill exception applies here too: a backfill segment is listed only when a dep
      // is privacy-deleted, never through a restated item or a cancelled-deletion index.
      if (/^backfill\//.test(d.path)) continue;
      const x = reached.get(itemKey(d.event, d.target, d.k));
      // A restatement of the index names it as the item it restates, not as a dep.
      if (x === undefined || x.restating.includes(`${d.seq} ${d.path}`)) continue;
      add(d.seq, d.path);
      const carriedSources = /^sources\/(f\d+)\/(\d+)$/.exec(d.path);
      if (d.kind === "carried" && carriedSources !== null) {
        add(d.seq, `fields/${carriedSources[1]}/${carriedSources[2]}`);
      }
    }
  }

  // 6.
  add(self, "summary");

  return [...out.values()].sort((a, b) => a.seq - b.seq || cmp(a.path, b.path));
}

/** Code-point order, as the log orders paths (`COLLATE "C"`). */
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Every source a base write cites directly. */
const allCited = (b: BaseCitations): Seq[] => [
  ...[...b.values.values()].flat(),
  ...(b.valid ?? []),
  ...b.opSources,
];

type Obj = Readonly<Record<string, JsonValue>>;

/** Pairs grouped by their key, in order, once. */
function group<K, V>(pairs: Iterable<readonly [K, V]>): Map<K, V[]> {
  const out = new Map<K, V[]>();
  for (const [k, v] of pairs) {
    const list = out.get(k);
    if (list === undefined) out.set(k, [v]);
    else list.push(v);
  }
  return out;
}

/**
 * The time of each table of the slot (its rows' own business time, for `row_time` premises), by
 * schema version: a write is read in the version its request names (`request.sv`), whose table
 * may have another time than the current one.
 */
async function tablesOf(
  tx: ReadTx,
  slot: string,
): Promise<Map<number, Map<string, { type: string; field?: string }>>> {
  const out = new Map<number, Map<string, { type: string; field?: string }>>();
  const r = await tx.query<{ sv: unknown; body: string }>(
    `SELECT v.sv, c.body FROM schema_versions v JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled'
     WHERE v.slot_id = $1`,
    [slot],
  );
  for (const x of r.rows) {
    const byTable = new Map<string, { type: string; field?: string }>();
    for (const t of (JSON.parse(x.body) as { tables: Obj[] }).tables) {
      // A derived table has no time of its own; no deletion position is on one (a deletion
      // reaching a table a derived table reads is refused, `derived`).
      const time = t["time"] as Obj | undefined;
      if (time === undefined) continue;
      byTable.set(t["id"] as string, {
        type: time["type"] as string,
        ...(typeof time["field"] === "string" ? { field: time["field"] } : {}),
      });
    }
    out.set(Number(x.sv), byTable);
  }
  return out;
}

/**
 * Reads the index `positionsOf` works on, in the deletion's transaction. `bases`: the base writes
 * the caller read for `takenAway` (./taken.ts `readCitations`); `deleted` and `restated` as for
 * `positionsOf`.
 */
export async function readPositionIndex(
  tx: ReadTx,
  input: {
    /** The slot the deletion is in (09 §5.9: one slot a deletion). */
    readonly slot: string;
    readonly sources: readonly Seq[];
    readonly bases: readonly BaseCitations[];
    readonly deleted: ReadonlySet<string>;
    readonly restated: readonly Restatement[];
    /** As `PositionsInput.resting`: their events' dependents are read too. */
    readonly resting?: ReadonlySet<string>;
  },
): Promise<PositionIndex> {
  const sources = [...new Set(input.sources)];
  const srcSet = new Set(sources);
  const sourceBlocks = (
    await tx.query<{ seq: unknown; path: string }>(
      `SELECT c.seq, c.path
       FROM log_events e
       JOIN ${rawContentOf("$1", "x.path IN ('text', 'file', 'request', 'stated_at')")} c ON c.seq = e.seq
       WHERE e.type = 'source.recorded' AND e.seq = ANY($1) AND c.body IS NOT NULL`,
      [sources as never],
    )
  ).rows.map((r) => ({ seq: Number(r.seq), path: r.path }));

  const deletedEvents = [...new Set([...input.deleted].map((k) => Number(k.split("/")[0])))];
  const eventPaths = group(
    (
      await tx.query<{ seq: unknown; path: string }>(
        `SELECT seq, path FROM ${rawContentOf("$1")} c WHERE body IS NOT NULL
         ORDER BY seq, path COLLATE "C"`,
        [deletedEvents as never],
      )
    ).rows.map((r) => [Number(r.seq), r.path] as const),
  );

  // The operations: of the deleted sources, and of the base writes citing them.
  const ofSources = (
    await tx.query<{ op: unknown }>("SELECT DISTINCT op FROM log_events WHERE seq = ANY($1)", [
      sources as never,
    ])
  ).rows.map((r) => Number(r.op));
  const decisions = (await readDecisionsCiting(tx, input.slot, srcSet)).map((x) => x.at);
  const unused = (await readHeadsCiting(tx, input.slot, srcSet)).map((x) => x.at);
  // The writes that took a premise's day from a row one of whose contributions goes or is restated.
  const changed = new Set([...deletedEvents, ...input.restated.map((r) => r.item.event)]);
  const changedRows = new Set(input.bases.filter((b) => changed.has(b.event)).map((b) => b.row));
  const dated =
    changedRows.size === 0
      ? []
      : (
          await tx.query<{ op: unknown }>(
            "SELECT DISTINCT op FROM premise_decls WHERE dep_row = ANY($1) AND range_kind = 'row_time'",
            [[...changedRows] as never],
          )
        ).rows.map((r) => Number(r.op));
  const ops = [
    ...new Set([
      ...ofSources,
      ...input.bases.filter((b) => cites(b, srcSet)).map((b) => b.op),
      ...decisions,
      ...unused,
      ...dated,
    ]),
  ];
  const recorded = (
    await tx.query<{ seq: unknown; op: unknown; body: string | null }>(
      `SELECT e.seq, e.op, c.body FROM log_events e
       LEFT JOIN log_content c ON c.seq = e.seq AND c.path = 'target'
       WHERE e.type = 'source.recorded' AND e.op = ANY($1) ORDER BY e.seq`,
      [ops as never],
    )
  ).rows.map((r) => {
    const t = r.body === null ? undefined : (JSON.parse(r.body) as Obj);
    // An op's own request, whole (`api_call`) or in its parts (`page_action`, at most two).
    const api = t?.["kind"] === "api_call" || t?.["kind"] === "page_action";
    return { op: Number(r.op), seq: Number(r.seq), api, index: t?.["op_index"] };
  });
  const operationSources = group(recorded.map((r) => [r.op, r.seq] as const));
  const requestEvidence = group(recorded.filter((r) => !r.api).map((r) => [r.op, r.seq] as const));
  const apiCalls = group(
    recorded
      .filter((r) => r.api && typeof r.index === "number")
      .map((r) => [`${r.op}/${r.index as number}`, r.seq] as const),
  );

  // The head events of those operations, of any type: a write head's ops, and any head's
  // request identifiers (§5.1). Where each op's own business time is, from the table it writes.
  const headRows = (
    await tx.query<{ seq: unknown; path: string; body: string | null }>(
      `SELECT c.seq, c.path,
         CASE WHEN c.path LIKE 'ops/%/premises/%' OR c.path LIKE 'ops/%/premise_valid/%'
           OR c.path LIKE 'ops/%/target' OR c.path LIKE 'ops/%/valid' OR c.path LIKE 'ops/%/noop'
           OR c.path LIKE 'ops/%/op_sources' OR c.path LIKE 'ops/%/valid_sources'
           OR c.path = 'request' THEN c.body ELSE NULL END AS body
       FROM log_events e JOIN ${rawContentOf("$1")} c ON c.seq = e.seq
       WHERE e.seq = ANY($1) AND e.seq = e.op AND c.body IS NOT NULL
       ORDER BY c.seq, c.path COLLATE "C"`,
      [ops as never],
    )
  ).rows;
  const tables = await tablesOf(tx, input.slot);
  const heads: HeadBlocks[] = [];
  for (const [op, rows] of group(headRows.map((r) => [Number(r.seq), r] as const))) {
    const premiseRanges = new Map<string, string>();
    const premiseDeps = new Set<string>();
    const timeBlock = new Map<number, string>();
    const noop = new Map<number, readonly string[]>();
    const dayOf = new Map<number, { row: string; field: Target }>();
    const unsaid = new Set<number>();
    const cited = new Map<number, { op: readonly Seq[]; valid: readonly Seq[] }>();
    // The version the request was read in: a write head's `request.sv`.
    const request = rows.find((r) => r.path === "request");
    const sv = request?.body == null ? undefined : (JSON.parse(request.body) as Obj)["sv"];
    const ofVersion = typeof sv === "number" ? tables.get(sv) : undefined;
    for (const r of rows) {
      if (r.body === null) continue;
      const b = JSON.parse(r.body) as Obj;
      const target = /^ops\/(\d+)\/target$/.exec(r.path);
      if (target !== null) {
        const i = Number(target[1]);
        const time = ofVersion?.get(b["table"] as string);
        if (time?.type === "event" && time.field !== undefined)
          dayOf.set(i, { row: b["row"] as string, field: time.field as Target });
        if (time?.type === "state") timeBlock.set(i, `ops/${i}/valid`);
        else if (time?.type === "event") timeBlock.set(i, `ops/${i}/set/${time.field}`);
        continue;
      }
      const valid = /^ops\/(\d+)\/valid$/.exec(r.path);
      if (valid !== null) {
        const [from, to] = [b["from"], b["to"]].map((x) => (x as Obj | undefined)?.["mode"]);
        if (
          (from === "now" && to === "next_change") ||
          (from === "corrected_span" && to === "corrected_span")
        )
          unsaid.add(Number(valid[1]));
        continue;
      }
      const same = /^ops\/(\d+)\/noop$/.exec(r.path);
      if (same !== null) {
        noop.set(Number(same[1]), b as unknown as string[]);
        continue;
      }
      const by = /^ops\/(\d+)\/(op|valid)_sources$/.exec(r.path);
      if (by !== null) {
        const x = cited.get(Number(by[1])) ?? { op: [], valid: [] };
        cited.set(Number(by[1]), { ...x, [by[2] as "op" | "valid"]: b as unknown as Seq[] });
        continue;
      }
      const m = /^ops\/(\d+)\/(premises|premise_valid)\/(\d+)$/.exec(r.path);
      if (m === null) continue;
      const ij = `${m[1]}/${m[3]}`;
      if (m[2] === "premises") premiseRanges.set(ij, b["range"] as string);
      else if (Array.isArray(b["deps"]) && b["deps"].length > 0) premiseDeps.add(ij);
    }
    heads.push({
      op,
      paths: rows.map((r) => r.path),
      premiseRanges,
      premiseDeps,
      timeBlock,
      sameTime: new Map([...dayOf].filter(([i, d]) => noop.get(i)?.includes(d.field) === true)),
      unsaid,
      cited,
    });
  }

  const onlyCancelled = await readOnlyCancelled(tx, input.slot);

  // Dependency rows on the events touched: by (event, target) for the deleted, by item for the
  // restated and the indices only cancelled deletions gave; `positionsOf` tells them apart.
  const depEvents = [
    ...new Set([
      ...deletedEvents,
      ...input.restated.map((r) => r.item.event),
      ...[...(input.resting ?? [])].map((x) => Number(x.split("/")[0])),
      ...[...onlyCancelled.keys()].map((x) => Number(x.split("/")[0])),
    ]),
  ];
  const deps = (
    await tx.query<{
      seq: unknown;
      path: string;
      dep_event: unknown;
      dep_field: string;
      dep_k: number;
      dep_kind: "deps" | "carried";
    }>(
      `SELECT d.seq, d.path, d.dep_event, d.dep_field, d.dep_k, d.dep_kind
       FROM block_deps d JOIN log_content c ON c.seq = d.seq AND c.path = d.path
       WHERE d.dep_event = ANY($1) AND c.body IS NOT NULL`,
      [depEvents as never],
    )
  ).rows.map((r) => ({
    seq: Number(r.seq),
    path: r.path,
    event: Number(r.dep_event),
    target: r.dep_field,
    k: Number(r.dep_k),
    kind: r.dep_kind,
  }));

  // The `proposed/<k>` blocks among those with one dep only: written before entries named where
  // their value and ends come from.
  const proposalBlocks = [
    ...new Set(deps.filter((d) => /^proposed\/\d+$/.test(d.path)).map((d) => `${d.seq} ${d.path}`)),
  ];
  const soleDep = new Set<string>();
  if (proposalBlocks.length > 0) {
    const r = await tx.query<{ seq: unknown; path: string; n: unknown }>(
      `SELECT d.seq, d.path, count(*) AS n FROM block_deps d
       WHERE (d.seq::text || ' ' || d.path) = ANY($1)
       GROUP BY d.seq, d.path`,
      [proposalBlocks as never],
    );
    for (const x of r.rows) if (Number(x.n) === 1) soleDep.add(`${Number(x.seq)} ${x.path}`);
  }
  return {
    sourceBlocks,
    eventPaths,
    ...(decisions.length > 0 ? { decisions } : {}),
    operationSources,
    requestEvidence,
    apiCalls,
    bases: input.bases,
    heads,
    deps,
    soleDep,
    ...(onlyCancelled.size > 0 ? { onlyCancelled } : {}),
  };
}

/** An operation whose metadata cites sources, by its head, and which of those asked for. */
export interface Citing {
  readonly at: Seq;
  readonly sources: readonly Seq[];
}

const citing = (at: Seq, body: string, of: ReadonlySet<Seq>): Citing[] => {
  const sources = (JSON.parse(body) as Seq[]).filter((s) => of.has(s));
  return sources.length === 0 ? [] : [{ at, sources }];
};

/**
 * The slot's operations that cite one of `sources` with no base write to say so: its decisions, and
 * its writes with an op that changed nothing.
 */
export const readOperationsCiting = async (
  tx: ReadTx,
  slot: string,
  sources: ReadonlySet<Seq>,
): Promise<Citing[]> => [
  ...(await readDecisionsCiting(tx, slot, sources)),
  ...(await readHeadsCiting(tx, slot, sources)),
];

/**
 * The operations of the slot's decisions that cite one of `sources` (`op_sources` of
 * `item.resolved`, metadata). A decision after the source only: one cites what is there.
 */
async function readDecisionsCiting(
  tx: ReadTx,
  slot: string,
  sources: ReadonlySet<Seq>,
): Promise<Citing[]> {
  if (sources.size === 0) return [];
  const r = await tx.query<{ op: unknown; body: string }>(
    `SELECT e.op, c.body FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path = 'op_sources'
     WHERE e.type = 'item.resolved' AND e.slot = $1 AND e.seq > $2 AND c.body IS NOT NULL
     ORDER BY e.seq`,
    [slot, Math.min(...sources)],
  );
  return r.rows.flatMap((x) => citing(Number(x.op) as Seq, x.body, sources));
}

/**
 * The slot's writes with an op that has no base write and cites one of `sources`
 * (`ops/<i>/op_sources` of a write head, metadata). A write after the source only, as above. Such a
 * head is at `v` = 3 (§5.7), so the contents of no other are read: few writes have the block.
 */
async function readHeadsCiting(
  tx: ReadTx,
  slot: string,
  sources: ReadonlySet<Seq>,
): Promise<Citing[]> {
  if (sources.size === 0) return [];
  const r = await tx.query<{ seq: unknown; body: string }>(
    `WITH heads AS MATERIALIZED (
       SELECT seq FROM log_events
       WHERE type = 'write.head' AND slot = $1 AND seq > $2 AND header LIKE '%"v":3%'
     )
     SELECT e.seq, c.body FROM heads e
     JOIN log_content c ON c.seq = e.seq AND c.path LIKE 'ops/%/op_sources'
     WHERE c.body IS NOT NULL
     ORDER BY e.seq`,
    [slot, Math.min(...sources)],
  );
  return r.rows.flatMap((x) => citing(Number(x.seq) as Seq, x.body, sources));
}

/**
 * The indices only cancelled deletions gave in the slot (`PositionIndex.onlyCancelled`), from the
 * `restated/<k>` blocks of its deletion and cancellation events and the operations' own item
 * blocks (`fields/<t>/<k>`, `existence/<k>`: an index as written has them).
 */
async function readOnlyCancelled(
  tx: ReadTx,
  slot: string,
): Promise<Map<string, { givers: string[]; restating: string[] }>> {
  // Only a cancelled deletion gives such an index: with none in the slot, nothing to read.
  const anyCancelled = await tx.query(
    `SELECT 1 FROM deletions d JOIN log_events e ON e.seq = d.confirmed_seq
     WHERE e.slot = $1 AND d.state = 'cancelled' LIMIT 1`,
    [slot],
  );
  if (anyCancelled.rows.length === 0) return new Map();
  const rows = (
    await tx.query<{ seq: unknown; path: string; body: string; cancelled: unknown }>(
      `SELECT c.seq, c.path, c.body, (d.state = 'cancelled') AS cancelled
       FROM log_events e JOIN log_content c ON c.seq = e.seq
       LEFT JOIN deletions d ON d.confirmed_seq = e.seq
       WHERE e.slot = $1 AND ${givesItemsAgain("e")}
         AND c.path LIKE 'restated/%' AND c.body IS NOT NULL`,
      [slot],
    )
  ).rows;
  const givers = new Map<string, { givers: string[]; restating: string[] }>();
  const restating = new Map<string, string[]>();
  const counted = new Set<string>();
  for (const r of rows) {
    const b = JSON.parse(r.body) as Obj;
    const target = typeof b["field"] === "string" ? b["field"] : "existence";
    const k = typeof b["field"] === "string" ? b["k"] : b["existence"];
    const item = itemKey(Number(b["event"]), target, Number(k));
    restating.set(item, [...(restating.get(item) ?? []), `${Number(r.seq)} ${r.path}`]);
    if (b["status"] === "dropped") continue;
    if (r.cancelled !== true) {
      counted.add(item);
      continue;
    }
    const x = givers.get(item) ?? { givers: [], restating: [] };
    x.givers.push(`${Number(r.seq)} ${r.path}`);
    givers.set(item, x);
  }
  for (const item of counted) givers.delete(item);
  for (const [item, x] of givers) x.restating = restating.get(item) ?? [];
  if (givers.size === 0) return givers;
  const events = [...new Set([...givers.keys()].map((x) => Number(x.split("/")[0])))];
  const own = await tx.query<{ seq: unknown; path: string }>(
    `SELECT seq, path FROM ${rawContentOf("$1", "x.path LIKE 'fields/%' OR x.path LIKE 'existence/%'")} c`,
    [events as never],
  );
  for (const r of own.rows) {
    const m = /^(?:fields\/(f\d+)|(existence))\/(\d+)$/.exec(r.path);
    if (m !== null) givers.delete(itemKey(Number(r.seq), m[1] ?? "existence", Number(m[3])));
  }
  return givers;
}

/**
 * The positions a `deletion.confirmed` lists, as its block gives them (§5.9), by the deletion's
 * event seq; none when the event is not there or its `positions` block was removed. For the
 * deletion replay's "listed in the position list" as much as for the grace period's reads.
 */
export async function readDeletionPositions(
  tx: ReadTx,
  seqs: readonly Seq[],
): Promise<Map<Seq, BlockAddress[]>> {
  const out = new Map<Seq, BlockAddress[]>();
  if (seqs.length === 0) return out;
  const r = await tx.query<{ seq: unknown; body: string | null }>(
    `SELECT c.seq, c.body FROM log_events e JOIN ${rawContentOf("$1", "x.path = 'positions'")} c ON c.seq = e.seq
     WHERE e.type = 'deletion.confirmed' AND e.seq = ANY($1) AND c.body IS NOT NULL`,
    [[...seqs] as never],
  );
  for (const x of r.rows) {
    const list = JSON.parse(x.body as string) as { seq: Seq; path: string }[];
    out.set(
      Number(x.seq),
      list.map((p) => ({ seq: p.seq, path: p.path })),
    );
  }
  return out;
}
