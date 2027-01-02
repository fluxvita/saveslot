// The marks of premises over random writes, deletions, cancellations and erasures, against a
// reference that follows their definition alone (02-integrity «The premises of a write»;
// 03-deletion «After deletion»; the decision record premises-under-deletion.md §2 to §4). The
// reference knows which write gave which days which word, and which sources are deleted; it reads
// nothing the kernel stored and shares no code with it. After every operation:
//
// - every declaration has the reference's state, reason and `since`;
// - a current one holds, on the range it has now, the word that was seen;
// - a deletion confirmed and cancelled at once leaves every declaration as it was;
// and at the end the log replayed from empty, and exported and imported (with placeholders for what
// is still pending), gives the same tables.
//
// The values the reference works out are compared with the version table's as well. A deletion that
// would leave a write awaiting confirmation, and what this version refuses, are not made.
// Undos, revokes and clears are not made either: what is seen empty because of one is in the fixed
// histories of confirm-premises.test.ts and premises-pending-deletion.test.ts.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  cancelDeletion,
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  previewDeletion,
  query,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import fc from "fast-check";
import { afterAll, beforeAll, expect, it } from "vitest";
import { replaysAsLive } from "./testing/replays-as-live.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 600_000;
// Stopped before the test's own limit, while shrinking as well: the failure then prints its seed.
fc.configureGlobal({ interruptAfterTimeLimit: T - 60_000, markInterruptAsFailure: true });
const TENANT = `tn_${"3".repeat(26)}`;
const USER = `u_${"4".repeat(26)}`;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

let s: ReusableStore;
let scratch: ReusableStore;
let second: ReusableStore;
let clock = 0;
const HOUR = 3_600_000;
const instant = () => new Date(clock).toISOString();
const ctx = () => {
  clock += 60_000;
  return createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: null,
    visibility: { kind: "all" },
    idempotency_key_window: 86_400_000,
    idempotency_window: 600_000,
    now: instant(),
    confirmation: null,
  });
};
const rows = (sql: string, p: unknown[] = []): Promise<Any[]> =>
  s.store.read(async (tx) => (await tx.query(sql, p as never)).rows as Any[]);

beforeAll(async () => {
  s = await openReusable("saveslot-premises-deletion-prop-");
  scratch = await openReusable("saveslot-premises-deletion-prop-scratch-");
  second = await openReusable("saveslot-premises-deletion-prop-second-");
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
  await second?.close();
}, T);

// --- the reference --------------------------------------------------------------------------------

/** The stretches of the time line, by their first day; the last is open, and nothing is written in it. */
const DAYS = [
  "2026-10-01",
  "2026-10-20",
  "2026-11-05",
  "2026-11-20",
  "2026-12-10",
  "2027-01-10",
] as const;
const ALL = DAYS.length;
/** Where every write ends at the latest: without an end it would stop at the next change. */
const END = ALL - 1;

interface Write {
  readonly op: number;
  readonly source: string;
  readonly from: number;
  readonly to: number;
  /** What it gave the row; none for a write of the other field, which no declaration is about. */
  readonly word: string | null;
  /** The day it was entered. */
  readonly today: string;
}
/**
 * A stretch a schema switch filled the constant into (03-deletion «Other», the row for the constant
 * `backfill`): it goes with any one of the writes that have an end of theirs where it has one.
 */
interface Fill {
  readonly op: number;
  readonly from: number;
  readonly to: number;
  readonly word: string;
  readonly sources: ReadonlySet<string>;
}
type Giver = Write | Fill;
const CONSTANT = "z";
/** Whether deletion `x` takes away what `by` gave. */
const takes = (x: Deletion, by: Giver): boolean =>
  "source" in by ? x.sources.has(by.source) : [...by.sources].some((y) => x.sources.has(y));
interface Deletion {
  readonly op: number;
  readonly id: string;
  readonly sources: ReadonlySet<string>;
  cancelled?: number;
  /** The operation that carried it out. */
  executed?: number;
  /** When it can be carried out. */
  readonly due: number;
}
type Mark = { readonly reason: string; readonly since: number } | null;
interface Declaration {
  readonly op: number;
  readonly source: string;
  /** The evidence of its request: the log does not say which op of it each is of. */
  readonly evidence: readonly string[];
  readonly seen: number;
  /** The stretches it is about: [from, to). */
  readonly range: readonly [number, number];
  /** Whether its days were given: cleared with its evidence, it is about the whole time line. */
  readonly given: boolean;
  /** The day its range starts, which with no days given is the one it was declared on. */
  readonly start: string;
  mark: Mark;
  /** The mark its own request left it with. */
  written: Mark;
  /** Its marks by operation, as the log has them. */
  readonly marks: { readonly op: number; readonly mark: Mark }[];
}
/** The deletions since cancelled that count all the same, each until its cancellation. */
type World = ReadonlySet<Deletion>;
const KEPT: World = new Set();

class Reference {
  readonly writes: Write[] = [];
  readonly fills: Fill[] = [];
  /** The switch that made the word required, with the constant for where there was none. */
  switched: number | undefined;
  readonly deletions: Deletion[] = [];
  readonly declarations: Declaration[] = [];
  readonly state: boolean;
  constructor(state: boolean) {
    this.state = state;
  }

  /** The deletions counted at operation `v`: those never cancelled, and those of `world` till then. */
  #at(v: number, world: World): Deletion[] {
    return this.deletions.filter(
      (d) => d.op <= v && (d.cancelled === undefined || (world.has(d) && !(d.cancelled <= v))),
    );
  }
  /** Every deletion as it was at the time. */
  get #live(): World {
    return new Set(this.deletions);
  }

  /** By stretch: the word after `v`, and the write that brought it (one repeating it does not). */
  view(v: number, world: World): { word: string | null; by: Giver | undefined }[] {
    const gone = this.#at(v, world);
    return DAYS.map((_, n) => {
      let word: string | null = null;
      let by: Giver | undefined;
      for (const w of [...this.writes, ...this.fills].sort((a, b) => a.op - b.op)) {
        if (w.word === null || w.op > v || n < w.from || n >= w.to) continue;
        if (gone.some((d) => takes(d, w))) continue;
        if (w.word !== word) [word, by] = [w.word, w];
      }
      return { word, by };
    });
  }

  #range(d: Declaration, v: number): readonly [number, number] {
    const cleared = d.given && this.#at(v, KEPT).some((x) => this.#takesDays(x, d));
    return cleared ? [0, ALL] : d.range;
  }
  #on<X>(d: Declaration, v: number, of: readonly X[]): X[] {
    return of.slice(...this.#range(d, v));
  }

  /**
   * `v`, or where the words are readable again after it: a deletion carried out erased them from
   * the first write it took to its confirmation.
   */
  #readableFrom(v: number, by = Number.MAX_SAFE_INTEGER): number {
    const x = this.deletions.find((y) => {
      const taken = this.writes.filter((w) => w.op < y.op && y.sources.has(w.source));
      return (y.executed ?? Infinity) <= by && v < y.op && taken.some((w) => w.op <= v);
    });
    return x === undefined ? v : this.#readableFrom(x.op, by);
  }

  /** Whether the walk went by words that are erased since, or that only a replay would give. */
  #lost = false;
  /** Up to here the log's own mark stands, and nothing is read. */
  #known = 0;
  /** The words after `v` in `world` are gone by. */
  #reads(v: number, world: World) {
    if (v < this.#known) return;
    const uncounted = this.deletions.some(
      (x) =>
        x.op <= v &&
        x.cancelled !== undefined &&
        v < x.cancelled &&
        !world.has(x) &&
        this.#onRow(x),
    );
    if (this.#readableFrom(v) !== v || (uncounted && this.#erasedRow())) this.#lost = true;
  }
  #erasedRow(): boolean {
    return this.deletions.some((x) => x.executed !== undefined && this.#onRow(x));
  }
  /**
   * The words seen are gone by, at `v`: lost where they are erased since; erased by then, they
   * were not to be compared with.
   */
  #readsSeen(d: Declaration, v: number) {
    if (v < this.#known) return;
    if (this.#readableFrom(d.seen) !== d.seen && this.#readableFrom(d.seen, v) === d.seen)
      this.#lost = true;
  }
  /**
   * Before any cancelled deletion that bears on `d` and was pending together with `x`: up to there
   * the mark is the log's (the decision record §2, step 2).
   */
  #startOf(x: Deletion, d: Declaration): number {
    const earlier = (start: number) =>
      this.deletions.find((z) => this.#touches(z, d) && z.op < start && (z.cancelled ?? 0) > start)
        ?.op;
    let start = x.op;
    for (let to = earlier(start); to !== undefined; to = earlier(start)) start = to;
    return start;
  }
  /**
   * `d`'s mark after the cancellation of `x`, where what it would be cannot be told (the decision
   * record §2): the mark it has where that one still counts, none where it has none and the words
   * stayed as they were and can be compared with those seen, and else one since the cancellation.
   */
  #untold(d: Declaration, x: Deletion): Mark {
    const c = x.cancelled as number;
    const here = { reason: "deleted", since: c };
    const { mark } = d;
    if (mark !== null)
      return this.deletions.some((y) => y.cancelled !== undefined && y.op === mark.since)
        ? here
        : mark;
    const was = this.#on(d, c, this.view(c - 1, this.#live));
    const now = this.#on(d, c, this.view(c, KEPT));
    const stayed = was.every((y, n) => y.word === now[n]?.word);
    return stayed && this.#comparable(d, c) ? null : here;
  }
  /**
   * The deletions since cancelled that count for how long what was seen reaches: every one as the
   * operations come, and only those it saw the row under once one is cancelled.
   */
  #reaching: World | undefined;
  /**
   * Where what `d` saw reads, for a comparison at `v`: a constant a switch filled in by then is
   * part of it, unless the row had a change of its own in between (02-integrity «What a read saw,
   * across a schema switch»).
   */
  #seenBy(d: Declaration, v: number): number {
    const at = this.switched;
    if (at === undefined || at <= d.seen || at > v) return d.seen;
    return this.#rowChanged(d.seen, at, this.#reaching ?? this.#live) ? d.seen : at;
  }
  /** Whether `d` sees at `v` what it saw, and that can still be told. */
  #asSeen(d: Declaration, v: number, world: World): boolean {
    return this.#sameAsSeen(d, v, world) && this.#comparable(d, v);
  }
  /** Whether what `d` saw can still be read at `v`, every write that gave it there. */
  #comparable(d: Declaration, v: number): boolean {
    const at = this.#seenBy(d, v);
    const seen = this.view(at, this.#live);
    const gone = this.#at(v, KEPT);
    return (
      this.#readableFrom(d.seen, v) === d.seen &&
      this.#on(
        d,
        v,
        seen.map(({ word, by }, n) =>
          word === null ? this.#beside(n, at) : by === undefined ? [] : [by],
        ),
      )
        .flat()
        .every((by) => !gone.some((x) => takes(x, by)))
    );
  }
  /**
   * The writes that gave the words on either side of the stretch without one that `n` is in, at `v`:
   * it has its ends from them, and what is seen there rests on them, as a word does on the write
   * giving it (the decision record §3: the value, the interval or the existence).
   */
  #beside(n: number, v: number): Giver[] {
    const seen = this.view(v, this.#live);
    return [
      seen.slice(0, n).findLast((x) => x.word !== null)?.by,
      seen.slice(n).find((x) => x.word !== null)?.by,
    ].filter((x) => x !== undefined);
  }
  #sameAsSeen(d: Declaration, v: number, world: World): boolean {
    const now = this.#on(d, v, this.view(v, world));
    return this.#on(d, v, this.view(this.#seenBy(d, v), this.#live)).every(
      (x, i) => x.word === now[i]?.word,
    );
  }
  /**
   * Whether `d`, current, is about what it saw: a constant filled in where it saw nothing, which no
   * operation has touched since, is no change of it, whenever the row changed before.
   */
  #holds(d: Declaration, v: number, world: World): boolean {
    const now = this.#on(d, v, this.view(v, world));
    return this.#on(d, v, this.view(d.seen, this.#live)).every((x, i) => {
      const { word, by } = now[i] ?? { word: null, by: undefined };
      return x.word === word || (x.word === null && by !== undefined && !("source" in by));
    });
  }
  /** The operations on the row there are in `world`, in order. */
  #ops(world: World): number[] {
    return [
      ...this.writes.map((w) => w.op),
      ...this.deletions.flatMap((x) =>
        x.cancelled === undefined ? [x.op] : world.has(x) ? [x.op, x.cancelled] : [],
      ),
    ].sort((a, b) => a - b);
  }

  /** The stretches of `d`'s range operation `v` changed. */
  #moved(d: Declaration, v: number, world: World): number[] {
    const [before, after] = [this.view(v - 1, world), this.view(v, world)];
    const [from, to] = this.#range(d, v);
    return DAYS.flatMap((_, n) =>
      n >= from && n < to && before[n]?.word !== after[n]?.word ? [n] : [],
    );
  }

  /** The reason and `since` of a change of the stretches `moved` at `v`. */
  #changedAt(d: Declaration, v: number, moved: readonly number[], at = v): Mark {
    const w = this.writes.find((x) => x.op === v);
    if (w === undefined) return { reason: "deleted", since: v };
    if (!this.state) return { reason: "update", since: v };
    // Whether one of the stretches, as far as `d` is about it, has a day before it was entered.
    const start = this.#range(d, at) === d.range ? d.start : DAYS[0];
    const past = start < w.today && moved.some((n) => (DAYS[n] as string) < w.today);
    return { reason: past ? "retroactive" : "plan_changed", since: v };
  }

  /** `mark` after the write, the deletion or the cancellation at `v`. */
  #judged(d: Declaration, mark: Mark, v: number, world: World): Mark {
    this.#reads(v - 1, world);
    this.#reads(v, world);
    const moved = this.#moved(d, v, world);
    if (this.writes.some((w) => w.op === v)) {
      if (mark !== null && moved.length > 0) this.#readsSeen(d, v);
      if (mark !== null) return moved.length > 0 && this.#asSeen(d, v, world) ? null : mark;
      return moved.length === 0 ? null : this.#changedAt(d, v, moved);
    }
    const here = { reason: "deleted", since: v };
    const back = this.deletions.find((y) => y.cancelled === v);
    if (back !== undefined) {
      // 03-deletion «After deletion», a declaration made in the grace period: another value back
      // is a change since the cancellation, the same value none. A change a deletion that stands
      // makes without the one cancelled as well stays that one's.
      if (moved.length === 0) return mark;
      this.#readsSeen(d, v);
      if (this.#asSeen(d, v, world)) return null;
      return this.#standing(d, v, new Set([...world].filter((x) => x !== back))) ?? here;
    }
    const x = this.deletions.find((y) => y.op === v) as Deletion;
    if (!this.#touches(x, d)) return mark;
    // About more days than before, it is changed by what they hold only where it had held till then:
    // with a deletion it was written under left out, the words may be others already.
    const widened =
      d.given &&
      this.#range(d, v) !== d.range &&
      this.#range(d, v - 1) === d.range &&
      this.#holds(d, v - 1, world);
    if (widened || moved.length > 0) this.#readsSeen(d, v);
    if (mark === null)
      return (widened ? !this.#asSeen(d, v, world) : moved.length > 0) ? here : null;
    if (this.#asSeen(d, v, world)) return null;
    if (moved.length > 0) return here;
    if (v >= this.#known && this.#erasedRow()) this.#lost = true;
    return this.#changesNothing(d, mark.since, v, world) ? here : mark;
  }
  /** Whether `x` takes a word away, or the days of `d`. */
  #touches(x: Deletion, d: Declaration): boolean {
    return this.#onRow(x) || (d.given && this.#takesDays(x, d));
  }
  #takesDays(x: Deletion, d: Declaration): boolean {
    return x.op > d.op && d.evidence.some((y) => x.sources.has(y));
  }
  #onRow(x: Deletion): boolean {
    return this.writes.some((w) => w.op < x.op && x.sources.has(w.source));
  }
  /** Whether the write at `since` changes nothing on `d`'s range after `v`. */
  #changesNothing(d: Declaration, since: number, v: number, world: World): boolean {
    const w = this.writes.find((x) => x.op === since);
    if (w === undefined) return false;
    const gone = this.#at(v, world);
    if (gone.some((x) => x.sources.has(w.source))) return true;
    // A mark can be since a write of the other field: the first version that differs from what was
    // seen, a constant filled in before it. It gives the word nothing (the decision record §3, the
    // second case of moving a mark to the deletion), nor the row's existence, which would count: the
    // word is required once the constant is filled in, so one giving the existence gives the word
    // too (premises-pending-deletion.test.ts).
    if (w.word === null) return true;
    const [from, to] = this.#range(d, v);
    for (let n = Math.max(from, w.from); n < Math.min(to, w.to); n++) {
      let word: string | null = null;
      for (const x of this.writes)
        if (x.word !== null && x.op < w.op && n >= x.from && n < x.to)
          if (!gone.some((y) => y.sources.has(x.source))) word = x.word;
      if (word !== w.word) return false;
    }
    return true;
  }

  /**
   * The mark `d` was written with, in `world`, from `mark` at `from`: by the words alone, the first
   * operation of the last run of them that all left other words than those seen.
   */
  #before(d: Declaration, ops: readonly number[], first: Mark, world: World): Mark {
    let mark = first;
    for (const v of ops) {
      this.#reads(v - 1, world);
      this.#reads(v, world);
      const moved = this.#moved(d, v, world);
      if (this.#sameAsSeen(d, v, world)) mark = null;
      // The first version that differs, though it changed no word on the range itself: a constant a
      // switch filled in since is there, and a switch gives the row no version. Where the words
      // differed before it already, and not by the constant, it is not what they differ since.
      else if (
        moved.length > 0 ||
        ((this.#sameAsSeen(d, v - 1, world) ||
          (this.switched !== undefined &&
            this.switched > d.seen &&
            this.switched < v &&
            this.#moved(d, this.switched, world).length > 0)) &&
          (this.writes.some((w) => w.op === v) || this.#rowChanged(v - 1, v + 1, world)))
      )
        mark ??= this.#changedAt(d, v, moved);
    }
    return mark;
  }
  /** What the writes and the deletions that stand make of what `d` saw, up to `v`. */
  #standing(d: Declaration, v: number, world: World): Mark {
    if (v >= this.#known && this.#readableFrom(d.seen) !== d.seen) this.#lost = true;
    const ops = this.#ops(KEPT).filter((x) => x > d.seen && x <= v);
    let mark = this.#before(
      d,
      ops.filter((x) => x < d.op),
      null,
      world,
    );
    for (const x of ops) if (x >= d.op) mark = this.#judged(d, mark, x, world);
    return mark;
  }

  /**
   * `d`'s mark at `c` had the deletions cancelled by then not been confirmed: but for those in
   * effect on what it saw, which it saw the row under, and which count until they are cancelled.
   * From the mark it was written with, unless one of the others was confirmed between what it saw
   * and then; every operation after it judged in turn.
   */
  #walked(d: Declaration, x: Deletion): Mark {
    const c = x.cancelled as number;
    const gone = this.deletions.filter((x) => x.cancelled !== undefined && this.#onRow(x));
    const saw = new Set(gone.filter((x) => x.op <= d.seen && d.seen < (x.cancelled as number)));
    // Cancelled before it was declared, one had no part in the mark it was written with.
    const before = gone.filter((x) => !saw.has(x) && x.op > d.seen && x.op < d.op);
    const others = before.filter((x) => (x.cancelled as number) > d.op);
    this.#reaching = saw;
    const ops = this.#ops(saw).filter((x) => x > d.seen && x <= c);
    let mark = d.written;
    let from = d.op + 1;
    if (others.length > 0) {
      if (this.#readableFrom(d.seen) !== d.seen) this.#lost = true;
      const first = saw.size > 0 ? d.seen + 1 : Math.min(...before.map((x) => x.op));
      from = d.op;
      this.#reads(first - 1, KEPT);
      mark = this.#before(
        d,
        ops.filter((x) => x >= first && x < d.op),
        this.#declaredAt(d, first),
        saw,
      );
    }
    // A mark since an earlier cancellation, which the log gave it before, is one it keeps.
    const start = this.#startOf(x, d);
    const logged = d.marks.findLast((y) => y.op < start)?.mark;
    if (this.deletions.some((y) => y.cancelled !== undefined && y.cancelled === logged?.since))
      [mark, from] = [logged as Mark, start];
    for (const v of ops) if (v >= from) mark = this.#judged(d, mark, v, saw);
    this.#reaching = undefined;
    return mark;
  }

  /**
   * A declaration's mark when written (09-event-format §5.7 `since`): the first operation of the
   * last run of operations before `until`, that all left other words than those seen. A cancellation is
   * one of them; a write whose words are erased is not, and what it saw being erased is a change since
   * the deletion. Erased by then, that is: worked out again later, it is as it was written.
   */
  #declaredAt(d: Declaration, until: number): Mark {
    const live = this.#live;
    const readable = this.#readableFrom(d.seen, d.op);
    // Seen in an erased stretch: current while nothing changed the row after it, else changed since
    // the stretch's end (02-integrity «A version seen inside a stretch an executed deletion erased»).
    if (readable !== d.seen)
      return this.#rowChanged(d.seen, until, live) ? { reason: "deleted", since: readable } : null;
    const at = this.#seenBy(d, until);
    const seen = this.#on(d, until, this.view(at, live));
    const differs = (v: number) =>
      this.#on(d, until, this.view(v, live)).some((x, i) => x.word !== seen[i]?.word);
    // A deletion or a cancellation that changed no value of the row is no change of it (02-integrity
    // «What a read saw, across a schema switch»).
    // One whose words are erased is a change since the end of the erased stretch, where the row can be
    // read again (02-integrity «A version seen inside a stretch an executed deletion erased»).
    const own = this.#ops(live).filter(
      (v) =>
        v > at && (this.writes.some((w) => w.op === v) || this.#rowChanged(v - 1, v + 1, live)),
    );
    const ops = [...new Set(own.map((v) => this.#readableFrom(v, d.op)))]
      .filter((v) => v < until)
      .sort((a, b) => a - b);
    let since: number | undefined;
    for (const v of ops) since = differs(v) ? (since ?? v) : undefined;
    if (since === undefined) return null;
    const [before, after] = [this.view(since - 1, live), this.view(since, live)];
    const [from, to] = this.#range(d, until);
    const moved = DAYS.flatMap((_, n) =>
      n >= from && n < to && before[n]?.word !== after[n]?.word ? [n] : [],
    );
    return this.#changedAt(d, since, moved, until);
  }

  /**
   * `mark`, by the versions as they were, without the deletions cancelled by then that were not in
   * effect on what `d` saw: neither they nor their cancellations are what it is since (09-event-format
   * §5.7 `since`). Where the row has erased versions, a mark since one is since its cancellation.
   */
  #counted(d: Declaration, mark: Mark): Mark {
    const gone = this.deletions.filter((x) => x.cancelled !== undefined && this.#onRow(x));
    const left = gone.filter((x) => x.op > d.seen);
    if (mark === null || left.length === 0) return mark;
    if (this.#erasedRow()) {
      const its = left.find((x) => x.op === mark.since);
      return its === undefined ? mark : { reason: "deleted", since: its.cancelled as number };
    }
    const saw = new Set(gone.filter((x) => x.op <= d.seen && d.seen < (x.cancelled as number)));
    this.#reaching = saw;
    const counted = this.#before(
      d,
      this.#ops(saw).filter((x) => x > d.seen && x < d.op),
      null,
      saw,
    );
    this.#reaching = undefined;
    return counted;
  }

  /** Whether an operation after `v` and before `until` changed the row, in any field. */
  #rowChanged(v: number, until: number, world: World): boolean {
    return this.#ops(world)
      .filter((op) => op > v && op < until)
      .some((op) => {
        const [was, now] = [this.view(op - 1, world), this.view(op, world)];
        return (
          was.some((x, n) => x.word !== now[n]?.word) ||
          this.#note(op - 1, world) !== this.#note(op, world)
        );
      });
  }

  /** The other field after `v`, no two writes of it giving the same. */
  #note(v: number, world: World): string {
    const gone = this.#at(v, world);
    const by = this.writes.filter(
      (w) => w.word === null && w.op <= v && !gone.some((x) => x.sources.has(w.source)),
    );
    return DAYS.map((_, n) => by.findLast((w) => n >= w.from && n < w.to)?.op).join();
  }

  /** `then`: a write of the same request, after the declaration. */
  declared(d: Declaration, then?: Write) {
    this.declarations.push(d);
    d.mark = this.#counted(d, this.#declaredAt(d, d.op));
    if (then !== undefined) this.wrote(then);
    d.written = d.mark;
    this.#logged(d.op);
  }
  #logged(op: number) {
    for (const d of this.declarations) d.marks.push({ op, mark: d.mark });
  }
  wrote(w: Write) {
    this.writes.push(w);
    for (const d of this.declarations) d.mark = this.#judged(d, d.mark, w.op, KEPT);
    this.#logged(w.op);
  }
  deleted(x: Deletion) {
    this.deletions.push(x);
    for (const d of this.declarations) d.mark = this.#judged(d, d.mark, x.op, KEPT);
    this.#logged(x.op);
  }
  /**
   * `given`: the mark the store has by declaration. Where what a mark goes by may be gone (`#lost`,
   * which is wider than what the store cannot tell), it is the one worked out from the whole history or
   * the one for what cannot be told. Answers how many were the latter alone.
   */
  cancelled(x: Deletion, c: number, given: ReadonlyMap<number, Mark>): number {
    x.cancelled = c;
    let untold = 0;
    for (const d of this.declarations) {
      if (!this.#touches(x, d)) continue;
      const start = this.#startOf(x, d);
      this.#known = d.op < start ? start - 1 : 0;
      this.#lost = false;
      let mark = this.#given(d, this.#walked(d, x), c);
      this.#known = 0;
      if (this.#lost) {
        const other = this.#given(d, this.#untold(d, x), c);
        const has = given.get(d.op) ?? null;
        const is = (x: Mark) => x?.since === has?.since && x?.reason === has?.reason;
        if (!is(mark) && is(other)) {
          mark = other;
          untold++;
        }
      }
      d.mark = mark;
    }
    this.#logged(c);
    return untold;
  }
  /** `mark` as an event gives it: since a cancellation that gave back days alone, it is since `c`. */
  #given(d: Declaration, mark: Mark, c: number): Mark {
    if (mark === null || (mark.since === d.mark?.since && mark.reason === d.mark.reason))
      return mark;
    const by = this.deletions.find((y) => y.cancelled === mark.since);
    return by === undefined || this.#onRow(by) ? mark : { reason: "deleted", since: c };
  }
  /** Whether the row is affected by a deletion still pending: such a switch is refused then. */
  held(): boolean {
    return this.deletions.some(
      (x) => x.cancelled === undefined && x.executed === undefined && this.#onRow(x),
    );
  }
  /** Fills the constant in, at operation `op`, wherever the row has no word. */
  fill(op: number) {
    const now = this.view(op, KEPT);
    const gone = this.#at(op, KEPT);
    this.switched = op;
    const ends = (at: number) =>
      this.writes.filter(
        (w) => w.word !== null && (w.from === at || w.to === at) && !gone.some((x) => takes(x, w)),
      );
    for (let from = 0; from < ALL; from++) {
      if (now[from]?.word !== null) continue;
      let to = from + 1;
      while (to < ALL && now[to]?.word === null) to++;
      // A row of a table with no time has no ends, and keeps its constant.
      const by = this.state ? [...ends(from), ...(to < ALL ? ends(to) : [])] : [];
      const sources = new Set(by.map((w) => w.source));
      this.fills.push({ op, from, to, word: CONSTANT, sources });
      from = to;
    }
  }
  /** A current declaration is about what was seen. */
  currentHold(v: number): boolean {
    return this.declarations.every((d) => d.mark !== null || this.#holds(d, v, KEPT));
  }
}

// --- the histories --------------------------------------------------------------------------------

type Step =
  | {
      readonly do: "write";
      /** None: the other field. */
      readonly word: string | null;
      readonly span: readonly [number, number];
      readonly points: boolean;
    }
  | {
      readonly do: "declare";
      readonly span: readonly [number, number];
      readonly given: boolean;
      readonly back: number;
      /** A word the same request then gives the row, on `span`. */
      readonly also?: string | undefined;
    }
  | { readonly do: "delete"; readonly pick: readonly number[]; readonly undo: boolean }
  | { readonly do: "cancel" | "execute"; readonly pick: number }
  /** Hours pass, so that a deletion is carried out while a later one can still be cancelled. */
  | { readonly do: "wait"; readonly hours: number }
  /** The word becomes required, a constant filled in where there is none; once, and not beside a deletion of the row. */
  | { readonly do: "switch" };

const span = fc
  .uniqueArray(fc.integer({ min: 0, max: END }), { minLength: 2, maxLength: 2 })
  .map((x) => [Math.min(...x), Math.max(...x)] as const);
const step: fc.Arbitrary<Step> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({
      do: fc.constant("write" as const),
      word: fc.constantFrom("a", "b", "c", null),
      span,
      points: fc.boolean(),
    }),
  },
  {
    weight: 4,
    arbitrary: fc.record({
      do: fc.constant("declare" as const),
      span,
      given: fc.boolean(),
      back: fc.integer({ min: 0, max: 3 }),
      also: fc.option(fc.constantFrom("a", "b", "c"), { nil: undefined, freq: 5 }),
    }),
  },
  {
    weight: 4,
    arbitrary: fc.record({
      do: fc.constant("delete" as const),
      pick: fc.uniqueArray(fc.nat(99), { minLength: 1, maxLength: 2 }),
      // Mostly not at once, so that the grace periods overlap.
      undo: fc.integer({ min: 0, max: 3 }).map((x) => x === 0),
    }),
  },
  { weight: 3, arbitrary: fc.record({ do: fc.constant("cancel" as const), pick: fc.nat(99) }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant("execute" as const), pick: fc.nat(99) }) },
  {
    weight: 1,
    arbitrary: fc.record({
      do: fc.constant("wait" as const),
      hours: fc.integer({ min: 1, max: 20 }),
    }),
  },
);

/** A constant filled in after what a declaration saw, then a deletion of the row, cancelled or not. */
const filled: fc.Arbitrary<Step[]> = fc
  .tuple(
    fc.nat(3),
    span,
    fc.boolean(),
    fc.array(
      step.filter((x) => x.do === "write"),
      { maxLength: 2 },
    ),
    fc.nat(99),
    fc.boolean(),
  )
  .map(([back, at, before, between, pick, ends]) => {
    const declare = { do: "declare" as const, span: at, given: true, back };
    return [
      ...(before ? [declare] : []),
      { do: "switch" },
      ...(before ? [] : [declare]),
      ...between,
      { do: "delete", pick: [pick], undo: false },
      ...(ends ? [{ do: "cancel" as const, pick: -1 }] : []),
    ];
  });
/** Two deletions pending at once, a declaration between them or not, and one of them cancelled. */
const overlapping: fc.Arbitrary<Step[]> = fc
  .tuple(fc.nat(99), fc.option(fc.nat(3)), fc.nat(99), fc.nat(99), span)
  .map(([first, back, second, cancelled, at]) => [
    { do: "delete", pick: [first], undo: false },
    ...(back === null ? [] : [{ do: "declare" as const, span: at, given: true, back }]),
    { do: "delete", pick: [second], undo: false },
    { do: "cancel", pick: cancelled },
  ]);
/** One deletion carried out in the grace period of a second, which is then cancelled. */
const outlived: fc.Arbitrary<Step[]> = fc
  .tuple(
    fc.nat(99),
    fc.integer({ min: 0, max: 3 }),
    span,
    fc.array(
      step.filter((x) => x.do === "write"),
      { maxLength: 2 },
    ),
  )
  .map(([first, back, at, between]) => [
    { do: "declare", span: at, given: true, back },
    { do: "delete", pick: [first], undo: false },
    { do: "wait", hours: 20 },
    // The source of the last declaration.
    { do: "delete", pick: [-1], undo: false },
    ...between,
    // The oldest pending: `first`, or one before it, which is as good.
    { do: "execute", pick: 0 },
    { do: "cancel", pick: -1 },
  ]);
const histories = fc
  .array(
    fc.oneof(
      { weight: 8, arbitrary: step.map((x) => [x]) },
      { weight: 1, arbitrary: overlapping },
      { weight: 2, arbitrary: outlived },
      { weight: 1, arbitrary: filled },
    ),
    { minLength: 6, maxLength: 14 },
  )
  .map((x) => x.flat());

/** What a run did, so that one that never cancels or marks does not pass for a check. */
const did = {
  writes: 0,
  declared: 0,
  deleted: 0,
  cancelled: 0,
  /** Cancelled with another deletion confirmed before its cancellation and pending in its time. */
  interleaved: 0,
  executed: 0,
  /** Cancelled on a row another deletion had been carried out on. */
  outlived: 0,
  marked: 0,
  refused: 0,
  /** Marked by what the log still tells, what a mark would be being erased. */
  untold: 0,
  /** A constant filled in, and what was done on the row after it. */
  switched: 0,
  deletedAfterFill: 0,
  cancelledAfterFill: 0,
};

/** None for what this version refuses; anything else is thrown, and a refusal over a premise. */
async function unlessRefused<X>(f: () => Promise<X>): Promise<X | undefined> {
  try {
    return await f();
  } catch (e) {
    const x = e as { code?: string; detail?: { reason?: string; kind?: string } };
    const refused = x.detail?.reason === "not_implemented" && x.detail.kind !== "premise";
    if (!refused && x.code !== "item_closed") throw e;
    did.refused++;
    return undefined;
  }
}

/** Answers the declarations' marks at the end. */
async function run(state: boolean, steps: readonly Step[]): Promise<Any[]> {
  await s.reset();
  await scratch.reset();
  clock = Date.UTC(2026, 10, 5, 8);
  const dir = mkdtempSync(join(tmpdir(), "saveslot-premises-deletion-prop-"));
  try {
    return await history(openFileAnchorStore(join(dir, "anchor.json")), state, steps);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function history(
  anchor: AnchorStore,
  state: boolean,
  steps: readonly Step[],
): Promise<Any[]> {
  await createTenant(s.store, ctx());
  const text = (name: string, required = false) => ({
    name,
    type: "text",
    description: name,
    ...(required ? { required: true } : {}),
  });
  /** The schema; with `filled`, its second version, the word required with a constant. */
  const draft = async (filled: boolean) => {
    const d: Any = await schemaDraft(s.store, ctx(), { document: schema(filled) } as never);
    if (d.outcome === "pending")
      await resolve(s.store, ctx(), {
        id: d.item.id,
        decision: "confirm",
        item_ver: d.item.item_ver,
      } as never);
  };
  const schema = (filled: boolean) => ({
    slot: "home",
    base_version: filled ? 1 : null,
    timezone: "UTC",
    tables: [
      {
        name: "things",
        kind: "base",
        description: "what the premises name",
        time: state ? { type: "state", granularity: "date" } : { type: "none" },
        fields: [
          text("title", true),
          { ...text("word", filled), ...(filled ? { backfill: { const: CONSTANT } } : {}) },
          text("note"),
        ],
      },
      {
        name: "plans",
        kind: "base",
        description: "what rests on them",
        time: { type: "none" },
        fields: [text("title", true)],
      },
    ],
  });
  await draft(false);
  let sv = 1;
  let n = 0;
  /** `then`: an op after it in the same request, each on an evidence of its own. */
  const send = async (
    op: Any,
    then?: Any,
  ): Promise<{ r: Any; source: string; and: string | undefined }> => {
    const said = [`said ${++n}.`, ...(then === undefined ? [] : [`and ${n}.`])];
    const r: Any = await write(s.store, ctx(), {
      sv,
      ops: [op, ...(then === undefined ? [] : [then])].map((x, i) => ({
        ...x,
        evidence: [{ kind: "user_message", text: said[i] }],
      })),
    } as never);
    expect(r.pending ?? []).toEqual([]);
    const ids = [];
    for (const x of said)
      ids.push(
        (
          await rows(
            `SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq
             WHERE c.path = 'text' AND c.body LIKE $1`,
            [`%${x}%`],
          )
        )[0]?.id,
      );
    return { r, source: ids[0], and: ids[1] };
  };
  const made = await send({
    table: "things",
    intent: "insert",
    set: { title: "the thing" },
    ...(state ? { valid_from: DAYS[0] } : {}),
  });
  const on = made.r.ops[0].target;
  const id = (on.entity ?? on.row) as string;
  const ref = new Reference(state);
  const verNow = async (): Promise<string> =>
    ((await query(s.store, ctx(), { table: "things", ...on } as never)) as Any).rows[0].ver;
  const vers = [await verNow()];
  const days = (x: readonly [number, number]) => [DAYS[x[0]], DAYS[x[1]]] as const;
  /** The op giving the row `word` on `at`. */
  const change = (ver: string, word: string | null, at: readonly [number, number]) => ({
    table: "things",
    ...on,
    ver,
    intent: "update",
    set: word === null ? { note: `note ${n}` } : { word },
    ...(state ? { valid_from: days(at)[0], valid_to: days(at)[1] } : {}),
    acknowledge: ["overwrite"],
  });
  const compiled = async (): Promise<Any> => {
    const bodies = await rows(
      `SELECT c.body FROM schema_versions v
       JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled' ORDER BY v.compiled_seq`,
    );
    return JSON.parse(bodies.at(-1).body).tables.find((t: Any) => t.name === "things");
  };
  let things = await compiled();
  const word = things.fields.find((f: Any) => f.name === "word").id as string;

  const check = async (v: number, what: string) => {
    const cells = await rows(
      `SELECT ${state ? "valid_from::text AS f, valid_to::text AS t" : "NULL AS f, NULL AS t"},
         "f_${word}" AS word FROM "${things.physical.table}__ver"
       WHERE row_id = $1 AND field_id = $2 AND rec_to IS NULL AND no_value IS NOT TRUE
       -- A switch leaves the cell without a word open beside its constant's.
       ORDER BY src_event IS NULL`,
      [id, word],
    );
    const held = DAYS.map(
      (d) =>
        cells.find((c) => (c.f === null || c.f <= d) && (c.t === null || d < c.t))?.word ?? null,
    );
    expect(held, `${what}: the words`).toEqual(ref.view(v, KEPT).map((x) => x.word));
    const marks = await rows(
      "SELECT op::int, state, reason, since::int FROM premise_decls ORDER BY op",
    );
    const expected = ref.declarations.map((d) => ({
      op: d.op,
      state: d.mark === null ? "current" : "changed",
      reason: d.mark?.reason ?? null,
      since: d.mark?.since ?? null,
    }));
    expect(marks, what).toEqual(expected);
    expect(ref.currentHold(v), `${what}: a current one holds what was seen`).toBe(true);
    did.marked += marks.filter((x) => x.state === "changed").length;
    const ver = await verNow();
    if (!vers.includes(ver)) vers.push(ver);
    return marks;
  };
  const remove = async (sources: readonly string[]): Promise<Deletion | undefined> => {
    const p = await unlessRefused(() => previewDeletion(s.store, { sources: [...sources] }));
    if (p === undefined || p.preview.now_awaiting_total > 0) return undefined;
    const r = await confirmDeletion(s.store, anchor, ctx(), {
      binding: p.binding,
      handle: `dc_${++n}`,
    });
    const x = {
      op: r.seq as number,
      id: r.deletion.id,
      sources: new Set(sources),
      due: clock + 24 * HOUR,
    };
    ref.deleted(x);
    did.deleted++;
    if (ref.switched !== undefined) did.deletedAfterFill++;
    await check(x.op, "deleted");
    return x;
  };
  /** How many marks could not be told; none where the cancellation was refused. */
  const cancel = async (x: Deletion): Promise<number | undefined> => {
    const r = await unlessRefused(() =>
      cancelDeletion(s.store, anchor, ctx(), {
        id: x.id,
        request: { content: JSON.stringify({ id: x.id, decision: "cancel" }) },
      } as never),
    );
    if (r === undefined) return undefined;
    const [end] = await rows(
      "SELECT max(seq)::int AS seq FROM log_events WHERE type = 'deletion.cancelled'",
    );
    const given = await rows("SELECT op::int, reason, since::int FROM premise_decls");
    const untold = ref.cancelled(
      x,
      end.seq,
      new Map(
        given.map((y) => [y.op, y.since === null ? null : { reason: y.reason, since: y.since }]),
      ),
    );
    did.untold += untold;
    did.cancelled++;
    if (ref.switched !== undefined) did.cancelledAfterFill++;
    if (ref.deletions.some((y) => y !== x && !y.executed && (y.cancelled ?? end.seq) > x.op))
      did.interleaved++;
    if (ref.deletions.some((y) => y.executed !== undefined)) did.outlived++;
    await check(end.seq, "cancelled");
    return untold;
  };

  for (const [i, x] of steps.entries()) {
    doing = `step ${i} of ${steps.length} (${x.do})`;
    const open = ref.deletions.filter((d) => d.cancelled === undefined && d.executed === undefined);
    if (x.do === "write") {
      const at: readonly [number, number] = state ? x.span : [0, ALL];
      const now = ref.view(Number.MAX_SAFE_INTEGER, KEPT).slice(...at);
      if (x.word !== null && now.some((y) => y.word === x.word)) continue;
      const { r, source } = await send({
        ...change(await verNow(), x.word, at),
        // Pointing at its evidence, it corroborates a value it finds there already.
        ...(x.points && x.word !== null ? { evidence_by_field: { word: [0] } } : {}),
      });
      const today = instant().slice(0, 10);
      ref.wrote({ op: r.seq, source, from: at[0], to: at[1], word: x.word, today });
      did.writes++;
      await check(r.seq, "written");
    } else if (x.do === "declare") {
      const ver = vers.at(-1 - (x.back % vers.length)) as string;
      const seen = Number(/^v(\d+)\./.exec(ver)?.[1]);
      const given = state && x.given;
      const at: readonly [number, number] = state ? x.span : [0, ALL];
      const now = ref.view(Number.MAX_SAFE_INTEGER, KEPT).slice(...at);
      const then = now.some((y) => y.word === x.also) ? undefined : x.also;
      const { r, source, and } = await send(
        {
          table: "plans",
          intent: "insert",
          set: { title: `plan ${n}` },
          premises: [
            {
              table: "things",
              ...on,
              ver,
              fields: ["word"],
              ...(given ? { valid_during: days(x.span) } : {}),
            },
          ],
        },
        then === undefined ? undefined : change(await verNow(), then, at),
      );
      // With no days given, from the day it is declared on: the stretch that day is in, and after.
      const today = instant().slice(0, 10);
      const from = state ? DAYS.filter((y) => y <= today).length - 1 : 0;
      const range: readonly [number, number] = given ? x.span : [from, ALL];
      const start = given || !state ? (DAYS[range[0]] as string) : today;
      const d: Declaration = {
        op: r.seq,
        source,
        evidence: and === undefined ? [source] : [source, and],
        seen,
        range,
        given,
        start,
        mark: null,
        written: null,
        marks: [],
      };
      ref.declared(
        d,
        then === undefined
          ? undefined
          : { op: r.seq, source: and as string, from: at[0], to: at[1], word: then, today },
      );
      did.declared++;
      await check(r.seq, "declared");
    } else if (x.do === "switch") {
      if (ref.switched !== undefined || ref.held()) continue;
      await draft(true);
      sv = 2;
      things = await compiled();
      const [last] = await rows(
        "SELECT max(op)::int AS op FROM log_events WHERE type = 'schema.switched'",
      );
      ref.fill(last.op);
      did.switched++;
      await check(last.op, "switched");
    } else if (x.do === "wait") {
      clock += x.hours * HOUR;
    } else if (x.do === "delete") {
      const held = new Set(
        ref.deletions.filter((d) => d.cancelled === undefined).flatMap((d) => [...d.sources]),
      );
      const all = [...ref.writes, ...ref.declarations]
        .map((y) => y.source)
        .filter((y) => !held.has(y));
      if (all.length === 0) continue;
      const before = await rows("SELECT * FROM premise_decls ORDER BY op");
      const d = await remove([...new Set(x.pick.map((p) => all.at(p % all.length) as string))]);
      // One that cannot be told can be left since the cancellation (the decision record §2).
      if (d !== undefined && x.undo && (await cancel(d)) === 0)
        expect(await rows("SELECT * FROM premise_decls ORDER BY op")).toEqual(before);
    } else if (open.length > 0) {
      const d = open.at(x.pick % open.length) as Deletion;
      if (x.do === "cancel") await cancel(d);
      else {
        clock = Math.max(clock, d.due) + 60_000;
        await executeDeletion(s.store, anchor, {
          tenant: TENANT,
          id: d.id,
          now: instant(),
        } as never);
        const [end] = await rows(
          "SELECT max(seq)::int AS seq FROM log_events WHERE type = 'deletion.executed'",
        );
        d.executed = end.seq;
        did.executed++;
        await check(Number.MAX_SAFE_INTEGER, "executed");
      }
    }
  }
  doing = "the replay and the import";
  await replaysAsLive(s.store, scratch, second, { exportedAt: instant() });
  return rows("SELECT state, reason, since::int FROM premise_decls ORDER BY op");
}

/** Where `run` is, for what a run that takes too long says. */
let doing = "";

it.each([
  ["a table with no time", false],
  ["a state table", true],
] as const)(
  "the marks are the reference's after every operation, on %s",
  async (_, state) => {
    for (const k of Object.keys(did) as (keyof typeof did)[]) did[k] = 0;
    const runs = Number(process.env["PROP_RUNS"] ?? 25);
    const seed = Number(process.env["PROP_SEED"] ?? Math.floor(Math.random() * 2 ** 31));
    console.log(`${state ? "state" : "no time"}: seed ${seed}, ${runs} histories`);
    let made = 0;
    const started = Date.now();
    const late = setTimeout(() => {
      console.log(
        `seed ${seed}: still at history ${made} of ${runs}, ${doing}, near the time limit`,
      );
    }, T - 20_000);
    try {
      await fc.assert(
        fc.asyncProperty(histories, async (steps) => {
          made++;
          await run(state, steps);
        }),
        {
          numRuns: runs,
          seed,
          // A failure is given as it is: making a history of seconds smaller took the rest of the
          // time limit, and the run then ended as one that was too slow, without its seed.
          endOnFailure: true,
          ...(process.env["PROP_PATH"] ? { path: process.env["PROP_PATH"] } : {}),
        },
      );
    } finally {
      clearTimeout(late);
      console.log(
        `seed ${seed}: ${made} histories in ${Math.round((Date.now() - started) / 1000)} s`,
      );
    }
    console.log(`${state ? "state" : "no time"}: ${JSON.stringify(did)}`);
    for (const k of ["writes", "declared", "deleted", "cancelled", "marked"] as const)
      expect(did[k], k).toBeGreaterThan(10);
    for (const k of ["switched", "deletedAfterFill", "cancelledAfterFill"] as const)
      expect(did[k], k).toBeGreaterThanOrEqual(Math.floor(runs / 10));
    expect(did.outlived, "outlived").toBeGreaterThanOrEqual(Math.floor(runs / 10));
    expect(did.interleaved, "interleaved").toBeGreaterThanOrEqual(Math.floor(runs / 5));
  },
  T,
);

// The first word is erased, and the second, written before that, still there: the row is as it was
// seen, so the premise is current (02-integrity «A version seen inside a stretch an executed deletion erased»).
it(
  "declared on a version in an erased stretch, which nothing changed after",
  () =>
    run(false, [
      { do: "write", word: "a", span: [0, END], points: false },
      { do: "write", word: "b", span: [0, END], points: false },
      { do: "delete", pick: [0], undo: false },
      { do: "execute", pick: 0 },
      { do: "declare", span: [0, END], given: false, back: 1 },
    ]),
  T,
);

const wrote = (
  word: string | null,
  span: readonly [number, number] = [0, END],
  points = false,
): Step => ({ do: "write", word, span, points });
const declares = (back: number, span: readonly [number, number] = [2, 3], also?: string): Step => ({
  do: "declare",
  span,
  given: true,
  back,
  also,
});
const deletes = (pick: number): Step => ({ do: "delete", pick: [pick], undo: false });
const cancels = (pick: number): Step => ({ do: "cancel", pick });
const waits: Step = { do: "wait", hours: 20 };
const executes = (pick: number): Step => ({ do: "execute", pick });

// `deletes` picks among the sources of the writes, then those of the declarations, that no deletion
// has; `cancels` among the deletions still pending; `declares` counts the versions back.
it.each<readonly [string, boolean, readonly Step[]]>([
  [
    "declared after a deletion was carried out, on what the row was before the writes it erased",
    true,
    [
      ...[{ do: "switch" } as const, declares(0, [0, 1]), wrote("a", [0, 1]), wrote("c", [0, 2])],
      ...[deletes(0), waits, waits, executes(0)],
      ...[0, 1, 2, 3].map((back) => declares(back, [0, 1])),
    ],
  ],
  [
    "declared after a constant was filled in, a write elsewhere on the row since",
    true,
    [
      ...[wrote("a", [0, 2]), wrote("b", [0, 1]), { do: "switch" } as const],
      ...[deletes(1), cancels(0), wrote("c", [0, 1])],
      ...[1, 2, 3, 4, 5].map((back) => declares(back, [4, 5])),
    ],
  ],
  [
    "the same, the deletion cancelled before the constant",
    true,
    [
      ...[wrote("a", [0, 2]), wrote("b", [0, 1]), deletes(1), cancels(0)],
      ...[{ do: "switch" } as const, wrote("c", [0, 1])],
      ...[1, 2, 3, 4, 5].map((back) => declares(back, [4, 5])),
    ],
  ],
  [
    "declared under two deletions: the second cancelled changes nothing of it",
    false,
    [
      wrote("a"),
      wrote("b"),
      wrote("c"),
      deletes(2),
      deletes(1),
      declares(0),
      cancels(0),
      cancels(0),
    ],
  ],
  [
    "declared under a deletion, its days then taken: the cancellation that changed it stays its mark's",
    true,
    [
      ...[wrote("a"), wrote("b"), deletes(1), declares(0), deletes(1)],
      ...[cancels(0), wrote("c"), cancels(0)],
    ],
  ],
  [
    "a value seen that a deletion took and another write gave back, before the declaration",
    true,
    [
      ...[wrote("a"), declares(0), deletes(1), deletes(0), wrote("a"), declares(2)],
      ...[deletes(1), cancels(0), cancels(1)],
    ],
  ],
  [
    "the request that declared it changed it as well",
    true,
    [
      wrote("a"),
      declares(0),
      deletes(1),
      declares(0, [2, 3], "b"),
      deletes(2),
      cancels(0),
      cancels(0),
    ],
  ],
  [
    "the write its mark is since, taken by a later deletion than the one that is walked over",
    true,
    [
      ...[wrote("a"), declares(0), wrote("b", [2, 3]), wrote("c", [2, 3]), wrote("b", [0, 1])],
      ...[deletes(4), deletes(3), deletes(1), cancels(0)],
    ],
  ],
  [
    "written with a mark since a deletion that had been cancelled",
    true,
    [
      ...[wrote("a", [0, 2]), wrote("b", [2, 4]), wrote("c", [4, 5]), deletes(0), deletes(0)],
      ...[cancels(0), declares(3, [0, 5]), deletes(1), cancels(1)],
    ],
  ],
  [
    "written with a mark since a cancellation, its days then taken and given back",
    true,
    [
      ...[wrote("a", [2, 3]), wrote("b", [2, 4]), deletes(1), cancels(0), declares(3, [2, 4])],
      ...[deletes(2), cancels(0)],
    ],
  ],
  [
    "the write its mark was since erased after the declaration, and a deletion cancelled before it",
    true,
    [
      ...[wrote("a", [0, 1]), deletes(0), cancels(0), declares(3, [0, 1]), deletes(0), waits],
      ...[deletes(-1), executes(0), cancels(0)],
    ],
  ],
  [
    "marked, the version seen then erased, and a write of the other field",
    true,
    [
      ...[wrote("a"), wrote(null), declares(0), wrote("b"), deletes(1), waits, deletes(2)],
      ...[wrote(null), executes(0), cancels(0)],
    ],
  ],
  [
    "declared under a deletion, another taking its days alone, and the first cancelled",
    true,
    [wrote("a"), wrote("b"), deletes(1), declares(0), deletes(1), cancels(0), cancels(0)],
  ],
  [
    "a deletion confirmed and cancelled at once, after a declaration made since one was cancelled",
    true,
    [
      ...[wrote("a", [0, 2]), wrote("b", [2, 4]), wrote("c", [4, 5]), deletes(0), deletes(0)],
      ...[cancels(0), declares(3, [0, 5]), { do: "delete", pick: [1], undo: true } as const],
    ],
  ],
  [
    "declared since a deletion was cancelled, on a row another has erased versions of",
    true,
    [
      ...[wrote("a", [0, 2]), wrote("b", [2, 4]), wrote("c", [4, 5]), deletes(2), waits],
      ...[deletes(0), deletes(0), cancels(1), executes(0), declares(5, [0, 4])],
    ],
  ],
  [
    "seen under a deletion that took the write which first ended the word there, then its days taken",
    true,
    [
      // The version seen is the write's after the deletion, which changes no word itself.
      ...[wrote("c", [2, 3]), wrote("b", [0, 3]), deletes(0), wrote(null, [3, 5])],
      ...[declares(0, [0, 4]), deletes(-1)],
    ],
  ],
  [
    "an empty stretch seen, the write that first ended the word before it deleted, then its days taken",
    true,
    [wrote("c", [2, 3]), wrote("b", [0, 3]), declares(0, [3, 4]), deletes(0), deletes(-1)],
  ],
  [
    "an empty stretch seen, changed, and as it was again with the word beside it deleted",
    true,
    [wrote("a", [1, 3]), declares(0, [3, 4]), wrote("b", [3, 4]), deletes(0), deletes(0)],
  ],
])(
  "%s",
  async (_, state, steps) => {
    did.refused = 0;
    did.untold = 0;
    await run(state, steps);
    expect(did.refused + did.untold).toBe(0);
  },
  T,
);

// What the marks would be goes by the word seen, which is erased: the cancellation goes through, and
// the premise has the mark for what cannot be told (the decision record §2).
const DECEMBER = [4, 5] as const;
const NOVEMBER = [2, 3] as const;
it.each<readonly [string, "kept" | "unchanged" | "since the cancellation", readonly Step[]]>([
  [
    "a mark since the deletion now cancelled",
    "since the cancellation",
    [
      ...[wrote("b", [0, 1]), wrote("a", [1, 5]), declares(0, NOVEMBER), deletes(0), waits],
      ...[deletes(-1), wrote("c", NOVEMBER), wrote("a", NOVEMBER), executes(0), cancels(0)],
    ],
  ],
  [
    "not changed, nothing on its days moved and what was seen still there",
    "unchanged",
    [
      ...[wrote("a"), declares(0, NOVEMBER), wrote(null, [0, 1]), wrote(null, DECEMBER)],
      ...[deletes(2), deletes(1), waits, deletes(-1), cancels(0), executes(0), cancels(0)],
    ],
  ],
  [
    "a deletion that took the word seen is carried out, and a write came between",
    "kept",
    [
      ...[wrote("a"), wrote("b"), declares(0), deletes(1), waits, deletes(1)],
      ...[wrote("c"), executes(0), cancels(0)],
    ],
  ],
  [
    "one that took a word outside the range, while another cancelled since had taken the days",
    "since the cancellation",
    [
      ...[wrote("a", [0, 4]), wrote("c", DECEMBER), declares(0)],
      ...[deletes(-1), deletes(1), waits, cancels(0)],
      ...[deletes(-1), wrote("b", [2, 3]), wrote("a", [2, 3]), executes(0), cancels(0)],
    ],
  ],
  [
    "changed and put back between the version seen and that deletion",
    "kept",
    [
      ...[wrote("a"), declares(0), wrote("b"), wrote("a")],
      ...[{ do: "delete", pick: [0, 1, 2], undo: false } as const, waits, deletes(-1)],
      ...[wrote("c"), executes(0), cancels(0)],
    ],
  ],
  [
    "another deletion between the version seen and that one",
    "kept",
    [
      ...[wrote("a"), declares(0), wrote("b"), deletes(1), deletes(0), waits, deletes(-1)],
      ...[wrote("c"), executes(1), cancels(-1)],
    ],
  ],
])(
  "not told: %s: %s",
  async (_, expected, steps) => {
    did.refused = 0;
    const [mark] = await run(true, steps);
    expect(did.refused).toBe(0);
    if (expected === "unchanged") {
      expect(mark).toEqual({ state: "current", reason: null, since: null });
      return;
    }
    const [end] = await rows(
      "SELECT max(seq)::int AS seq FROM log_events WHERE type = 'deletion.cancelled'",
    );
    // Kept: the last deletion of the row confirmed before that one, which has been carried out.
    const [stands] = await rows(
      "SELECT confirmed_seq::int AS seq FROM deletions WHERE state = 'executed'",
    );
    const since = expected === "kept" ? stands.seq : end.seq;
    expect(mark).toEqual({ state: "changed", reason: "deleted", since });
  },
  T,
);

// The mark is since the write of the other field, the first change of the row after the constant was
// filled in. It has nothing in effect on the word, so a deletion of the declaration's days alone
// moves the mark to itself (the decision record §3); cancelled at once, it is as it was.
it.each([false, true])(
  "since a write of the other field, its days then taken; cancelled at once %s",
  (undo) =>
    run(true, [
      { do: "write", word: "b", span: [2, 3], points: true },
      { do: "write", word: "c", span: [3, 4], points: false },
      { do: "switch" },
      { do: "write", word: null, span: [1, 3], points: false },
      { do: "declare", span: [0, 3], given: false, back: 2, also: "c" },
      { do: "declare", span: [1, 3], given: true, back: 3 },
      { do: "delete", pick: [-1], undo },
    ]).then((marks) =>
      expect(marks.at(-1)).toMatchObject(
        undo ? { reason: "plan_changed" } : { state: "changed", reason: "deleted" },
      ),
    ),
  T,
);

// The declaration saw both words deleted. One deletion is cancelled and made again before it is
// declared, and then the other is cancelled: without that one the second word was there all along,
// over the first, and taking the first away again changed nothing.
it(
  "written after a deletion that changes the row only while another counts, that one cancelled: since the cancellation",
  () =>
    run(false, [
      ...[wrote("c"), wrote("b"), deletes(1), deletes(0), cancels(1), deletes(0)],
      ...[declares(2), cancels(0)],
    ]).then((marks) => expect(marks.at(-1)).toMatchObject({ state: "changed", reason: "deleted" })),
  T,
);

// Found by the histories (seed 404513844). What the last declaration saw empty rests on no write that
// left a word there.
it(
  "seen empty after deletions made again and cancelled",
  () =>
    run(false, [
      { do: "write", word: "c", span: [0, 1], points: false },
      { do: "write", word: "a", span: [0, 1], points: false },
      { do: "delete", pick: [0], undo: false },
      { do: "delete", pick: [0], undo: false },
      { do: "cancel", pick: 0 },
      { do: "delete", pick: [0], undo: false },
      { do: "declare", span: [0, 1], given: true, back: 0 },
      { do: "delete", pick: [0], undo: false },
      { do: "cancel", pick: 0 },
      { do: "delete", pick: [0], undo: false },
      { do: "delete", pick: [0], undo: false },
      { do: "cancel", pick: 0 },
      { do: "wait", hours: 1 },
      { do: "declare", span: [0, 1], given: false, back: 0 },
    ]).then((marks) => expect(marks.at(-1)).toMatchObject({ state: "current" })),
  T,
);

// What is seen empty does not rest on a write that left a value there itself, here one that put
// another word, its deletion pending then and cancelled since: with that write deleted, it is as it
// was seen and can be compared, so the premise is current again.
it(
  "seen empty, and not by a write that replaced the word",
  async () => {
    const steps = [wrote("a"), wrote("c"), deletes(0), deletes(0), cancels(1), declares(1)];
    expect((await run(false, steps)).at(-1)).toMatchObject({ state: "changed" });
    expect((await run(false, [...steps, deletes(0)])).at(-1)).toMatchObject({ state: "current" });
  },
  T,
);

// The same on a state table: both words were taken by one deletion, cancelled since.
it(
  "seen empty by a deletion cancelled since, and not by the write on the days of the other",
  () =>
    run(true, [
      { do: "declare", span: [0, 1], given: false, back: 0 },
      { do: "declare", span: [0, 4], given: false, back: 0, also: "b" },
      { do: "declare", span: [0, 4], given: true, back: 0 },
      ...[deletes(13), deletes(-1)],
      { do: "write", word: "a", span: [1, 2], points: true },
      cancels(-1),
      { do: "delete", pick: [80, 97], undo: true },
      { do: "declare", span: [1, 2], given: true, back: 1 },
      ...[deletes(55), deletes(60)],
    ]).then((marks) => expect(marks.at(-1)).toMatchObject({ state: "current" })),
  T,
);

// With the deletion in between, the write a mark is since may only say again what is there on the
// declaration's days, whatever it changes on others: then the mark is since the deletion
// (02-integrity-and-records «Re-pointing»). Each also cancelled: as it was.
it.each<readonly [string, "deletion" | "write", Step, readonly [number, number]]>([
  ["says it again on all its days, pointed at", "deletion", wrote("a", [2, 4], true), [2, 3]],
  ["on all its days, and not pointed at", "deletion", wrote("a", [2, 4]), [2, 3]],
  [
    "on the days declared, and changes others, pointed at",
    "deletion",
    wrote("a", [0, 5], true),
    [2, 3],
  ],
  ["on the days declared, and changes others", "deletion", wrote("a"), [2, 3]],
  ["on some of the days declared, and changes one", "write", wrote("a"), [2, 5]],
  ["changes the days declared", "write", wrote("b"), [2, 3]],
])(
  "the write a mark is since, after a deletion: %s: since the %s",
  async (_, since, third, span) => {
    did.refused = 0;
    const steps = [wrote("a", [2, 4]), wrote("c"), declares(0, span), third];
    const was = (await run(true, steps)).at(-1);
    expect(was).toMatchObject({ state: "changed" });
    expect(was?.reason).not.toBe("deleted");
    const after = (await run(true, [...steps, deletes(1)])).at(-1);
    if (since === "write") expect(after).toEqual(was);
    else expect(after).toMatchObject({ state: "changed", reason: "deleted" });
    expect((await run(true, [...steps, deletes(1), cancels(0)])).at(-1)).toEqual(was);
    expect(did.refused).toBe(0);
  },
  T,
);
