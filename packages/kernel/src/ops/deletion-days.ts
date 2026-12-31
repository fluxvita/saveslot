// The days a deletion of a row with a switch's constant would leave behind (09-event-format §3.5,
// "Logs written before 0.7.0"): a block keeps a stretch ending where a constant stops or begins, or
// where a request lying over one does, and names nothing that says so. Releases before 0.7.0 wrote
// such blocks, of several kinds, so the rule here goes by the day and not by the kind: `unsaidAt`
// lists them, and `leftAt`, which asks neither for a block's kind nor for what it names, finds what a
// list still leaves out, for the deletion to be refused. Pure, on the row's events as read.

import type { BizPoint, Seq } from "@fluxvita/saveslot-contract-core";
import { PREMISE_TIME } from "../apply/deletion-version.ts";
import type { BlockAddress, ItemRef } from "../judge/index.ts";
import { type Item, type RowState, refKey, refOf } from "../judge/state.ts";
import { bounds, type IntervalSet } from "../time/index.ts";
import { refIn, type StoredEvent } from "../write/record.ts";

/**
 * The blocks that may keep a stretch of days another contribution gives (09-event-format §3.5). The
 * check the tests of the stores run on each operation reports a kind missing here.
 */
export const DAY_BLOCKS = [
  "span/*/*",
  "ack/*",
  "backfill/*/*/*",
  "ops/*/premise_valid/*",
  "candidates/*",
  "current/*",
  "previous/*",
  "impact/*",
  "proposed/*",
  "scope_valid",
  "results/*/fields/*/*",
  "results/*/existence",
  "restated/*",
] as const;
const DAY_BLOCK = new RegExp(`^(${DAY_BLOCKS.map((k) => k.replaceAll("*", "[^/]+")).join("|")})$`);

type Obj = Readonly<Record<string, unknown>>;
const isObj = (x: unknown): x is Obj => typeof x === "object" && x !== null && !Array.isArray(x);

/** The ends of each stretch in a body, with the `deps` nearest around it. A value is not looked into. */
function* endsIn(
  body: unknown,
  deps: readonly unknown[] = [],
): Generator<readonly [day: string, deps: readonly unknown[]]> {
  if (Array.isArray(body)) {
    for (const x of body) yield* endsIn(x, deps);
    return;
  }
  if (!isObj(body)) return;
  const own = Array.isArray(body["deps"]) ? body["deps"] : deps;
  for (const [k, x] of Object.entries(body)) {
    if (k === "deps" || k === "value") continue;
    if ((k === "from" || k === "to" || k === "at") && typeof x === "string") yield [x, own];
    else yield* endsIn(x, own);
  }
}

/** Every text in a body: the days of an interval as the caller gave it (09 §5.7 `ops/<i>/valid`). */
function* endPoints(body: unknown): Generator<string> {
  if (typeof body === "string") yield body;
  else if (typeof body === "object" && body !== null)
    for (const x of Object.values(body)) yield* endPoints(x);
}

/** The block an op's interval as given is in, of the range of a premise it declares (`path`). */
const givenWith = (path: string): string | undefined => {
  const i = PREMISE_TIME.exec(path)?.[1];
  return i === undefined ? undefined : `ops/${i}/valid`;
};

/** The row's blocks in `events`; of a deletion's or a cancellation's event, those about the row. */
function* blocksOf(
  row: string,
  own: ReadonlySet<number>,
  events: readonly StoredEvent[],
): Generator<readonly [StoredEvent, string, unknown]> {
  for (const e of events) {
    if (e.header.type === "source.recorded") continue;
    const mine = own.has(e.header.seq);
    for (const [path, body] of Object.entries(e.blocks)) {
      // An operation's head holds its other rows' too, and of this row the caller's own words. The
      // range of a premise taken from the row's own time (`row_time`) can end where another
      // contribution does; one `given` is the caller's words again.
      if (path.startsWith("ops/")) {
        const m = PREMISE_TIME.exec(path);
        if (m === null) continue;
        const target = e.blocks[`ops/${m[1]}/target`];
        const premise = e.blocks[`ops/${m[1]}/premises/${m[2]}`];
        if (!isObj(target) || (target["entity"] ?? target["row"]) !== row) continue;
        if (!isObj(premise) || premise["range"] !== "row_time") continue;
        yield [e, path, body];
        continue;
      }
      if (!mine) {
        const result = /^(results\/\d+)\//.exec(path);
        const target = result === null ? undefined : e.blocks[`${result[1]}/target`];
        const about = isObj(target)
          ? (target["entity"] ?? target["row"]) === row
          : /^restated\/\d+$/.test(path) && isObj(body) && own.has(body["event"] as number);
        if (!about) continue;
      }
      yield [e, path, body];
    }
  }
}

export interface DaysInput {
  readonly row: string;
  /** The row's events, and the deletions' and cancellations' on the slot. */
  readonly events: readonly StoredEvent[];
  readonly prior: readonly StoredEvent[];
  /** The row's state as written, every contribution in it. */
  readonly state: RowState;
  /** The constants the deletion clears. */
  readonly gone: readonly ItemRef[];
  /** What it takes away, by (event, target). */
  readonly deleted: ReadonlySet<string>;
}

const keyOf = (x: Item) => `${x.event}/${x.target}`;
/** The days that need someone who stays: the ends of the constants cleared, and those deleted requests stated. */
const daysOf = ({ state, gone, deleted }: DaysInput): ReadonlySet<string> => {
  const keys = new Set(gone.map(refKey));
  return new Set(
    state.items.flatMap((x) =>
      x.schemaConst === undefined
        ? deleted.has(keyOf(x))
          ? x.explicitEnds
          : []
        : keys.has(refKey(refOf(x)))
          ? (x.valid as IntervalSet)
              .flatMap((v) => [v.from, v.to])
              .filter((p): p is BizPoint => p !== null)
          : [],
    ),
  );
};
const states = (x: Item, day: string) =>
  x.schemaConst === undefined &&
  x.explicitEnds.includes(day as BizPoint) &&
  bounds(x.valid as IntervalSet, day as BizPoint);

let off = false;
/** Tests only: list no such block, as if its kind had been missed; `leftAt` stays. */
export function unsaidDaysOffForTests(on: boolean): void {
  off = on;
}

/**
 * The row's blocks that keep a day a constant of `gone` stops or begins at, or a contribution of
 * `deleted` stated, where nothing they name, followed at that day (`deps` of `deps`), and no
 * contribution of their own event stated it. A constant of `gone` they name is no source, and is not
 * followed: a block may name it alone, whose source goes. An interval of a contribution's own (`span/…`,
 * `restated/<k>`) only where the deletion gives it again (`again`, `<event>/<target>/<k>`): cleared
 * otherwise, the log would not have it at all.
 */
export function unsaidAt(input: DaysInput, again: ReadonlySet<string>): BlockAddress[] {
  const days = daysOf(input);
  if (days.size === 0 || off) return [];
  const { state } = input;
  const items = new Map(state.items.map((x) => [refKey(refOf(x)), x]));
  for (const x of input.gone) items.delete(refKey(x));
  // What a head's operation stated itself: in the interval as given, and by its items that stay. A
  // restatement of premises has neither (09 §5.7): a day its `deps` do not say counts as unsaid.
  const base = new Map(
    input.events.filter((e) => e.header.type === "write.base").map((e) => [e.header.seq, e]),
  );
  const saidByOp = (e: StoredEvent, path: string, day: string): boolean => {
    const given = givenWith(path);
    if (given === undefined) return false;
    return (
      [...endPoints(e.blocks[given])].includes(day) ||
      state.items.some(
        (x) =>
          base.get(x.event as Seq)?.header.op === e.header.op &&
          !input.deleted.has(keyOf(x)) &&
          states(x, day),
      )
    );
  };
  const said = (e: StoredEvent, path: string, day: string, deps: readonly unknown[]): boolean => {
    if (saidByOp(e, path, day)) return true;
    if (state.items.some((x) => x.event === e.header.seq && states(x, day))) return true;
    const seen = new Set<string>();
    const next = deps.map((d) => refKey(refIn(d)));
    for (let key = next.pop(); key !== undefined; key = next.pop()) {
      const x = items.get(key);
      if (x === undefined || seen.has(key)) continue;
      seen.add(key);
      if (states(x, day)) return true;
      if (bounds(x.valid as IntervalSet, day as BizPoint)) next.push(...x.deps.map(refKey));
    }
    return false;
  };
  const out: BlockAddress[] = [];
  const own = new Set(input.events.map((e) => e.header.seq as number));
  for (const [e, path, body] of blocksOf(input.row, own, [...input.events, ...input.prior])) {
    if (!DAY_BLOCK.test(path)) continue;
    if (![...endsIn(body)].some(([day, deps]) => days.has(day) && !said(e, path, day, deps)))
      continue;
    const span = /^span\/([^/]+)\/(\d+)$/.exec(path);
    const item =
      span !== null
        ? `${e.header.seq}/${span[1]}/${span[2]}`
        : path.startsWith("restated/")
          ? refKey(refIn(body))
          : undefined;
    if (item === undefined || again.has(item)) out.push({ seq: e.header.seq, path });
  }
  return out;
}

/** Another pending deletion: what it takes away, by (event, target), and its blocks (`<seq> <path>`). */
export interface OtherDeletion {
  readonly deleted: ReadonlySet<string>;
  readonly listed: ReadonlySet<string>;
}

/**
 * The row's blocks, of whatever kind, that `listed` (`<seq> <path>`) leaves with a day a constant of
 * `gone` stops or begins at, or a contribution of `deleted` stated, and none that stays did.
 * What another pending deletion takes away does not stay, yet a day it stated is not left in a block
 * that deletion lists: carried out, the block goes; cancelled, who stated the day is there again.
 * Nor is one left in the range of a premise whose op gave the day itself, though every field it wrote
 * was as it is: what it gave stays (`ops/<i>/valid`).
 */
export function leftAt(
  input: DaysInput,
  listed: ReadonlySet<string>,
  others: readonly OtherDeletion[],
): BlockAddress[] {
  const { deleted } = input;
  const { items } = input.state;
  const stay = items.filter(
    (x) => !deleted.has(keyOf(x)) && !others.some((o) => o.deleted.has(keyOf(x))),
  );
  const days = new Set([...daysOf(input)].filter((d) => !stay.some((x) => states(x, d))));
  if (days.size === 0) return [];
  const goesWith = (block: string, day: string) =>
    others.some(
      (o) => o.listed.has(block) && items.some((x) => o.deleted.has(keyOf(x)) && states(x, day)),
    );
  const events = new Set(input.events.map((e) => e.header.seq as number));
  const out: BlockAddress[] = [];
  for (const [e, path, body] of blocksOf(input.row, events, [...input.events, ...input.prior])) {
    const block = `${e.header.seq} ${path}`;
    if (listed.has(block)) continue;
    const given = givenWith(path);
    const own =
      given === undefined || listed.has(`${e.header.seq} ${given}`)
        ? []
        : [...endPoints(e.blocks[given])];
    if (
      [...endsIn(body)].some(
        ([day]) => days.has(day) && !own.includes(day) && !goesWith(block, day),
      )
    )
      out.push({ seq: e.header.seq as Seq, path });
  }
  return out;
}
