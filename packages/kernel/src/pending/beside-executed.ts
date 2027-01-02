// What keeps a deletion from being cancelled beside another one of the same row that was, or will be,
// carried out (03-deletion «Cancelling a deletion and the grace period»).
//
// The cancellation replays the row without the cancelled deletion, the writes the other one took
// away marked as deleted. It goes through only where every block the other deletion clears is one
// known to be no loss to that replay (`unreadBeside`, block by block). Any other refuses it, a kind
// of block added later too, until it is shown to be none. Those known to be a loss:
// - the content of a write that stays: what a write-back or a confirmed write gives is carried from
//   what the other deletion deleted, and the replay knows it by that;
// - the candidate of a write that stays, in an item closed since: it names what it was in conflict with;
// - the interval of a write that stays, where the replay goes by it as it was recorded: of a
//   confirmed write, or on a row where a candidate or the values before were taken.
//
// Told from the positions the deletion lists and from metadata alone, which no deletion clears, so
// that the answer is the same before the deletion is carried out and after: the limit told of a
// deletion (./cancellable-until.ts) and the refusal of its cancellation (../write/deletion-row.ts)
// are this one.

import type { FieldId, Seq } from "@fluxvita/saveslot-contract-core";
import type { StoredEvent } from "../log/row-events.ts";

/** A contribution: its event, and the field it gives or the row's existence. */
export interface Given {
  readonly event: Seq;
  readonly target: FieldId | "existence";
}
const keyOf = (event: number, target: string): string => `${event} ${target}`;

/** What a deletion deletes and the blocks it clears, as its event says. */
export interface Clearing {
  /** The `source.recorded` events it deletes. */
  readonly sources: ReadonlySet<number>;
  /** The blocks it lists, each as `"<seq> <path>"`. */
  readonly blocks: ReadonlySet<string>;
}

/** What the deletion with these blocks in its `deletion.confirmed` deletes, and clears. */
export function clearingOf(confirmed: Readonly<Record<string, unknown>>): Clearing {
  const target = confirmed["target"] as { sources?: number[] } | undefined;
  const positions = (confirmed["positions"] ?? []) as { seq: number; path: string }[];
  return {
    sources: new Set(target?.sources ?? []),
    blocks: new Set(positions.map((p) => `${p.seq} ${p.path}`)),
  };
}

/** The two deletions' as one: what either deletes, and clears. */
export const clearingBoth = (a: Clearing, b: Clearing): Clearing => ({
  sources: new Set([...a.sources, ...b.sources]),
  blocks: new Set([...a.blocks, ...b.blocks]),
});

/** A contribution's block: its own content (`own`), or the interval of it. */
const CONTENT = /^(fields|sources|literal|span)\/([^/]+)\/\d+$/;
const CANDIDATE = /^candidates\/(\d+)$/;

/** A write that gives back what others gave (`undo`, `take_previous`, `take_candidate`). */
const writesBack = (e: StoredEvent) =>
  e.blocks["revert"] !== undefined || e.blocks["take"] !== undefined;

/**
 * A write an item's decision made that is none of the two taking a side of a conflict: a confirmed
 * write or undo. It cites no source of its own; what it gives is carried from what was confirmed.
 */
const confirmed = (e: StoredEvent) =>
  (e.blocks["target"] as { cause?: string } | undefined)?.cause !== "request" &&
  e.blocks["take"] === undefined &&
  (e.blocks["revert"] as { as_of_op?: number } | undefined)?.as_of_op === undefined;

/**
 * The contributions of the row's writes that the deletion takes away, as `takenAway`
 * (judge/taken.ts) tells them, but without the `sources` blocks, which are gone once it is carried
 * out: of a write that is no write-back, every value source is source data, so its content is
 * listed where one of them is deleted, and only there.
 */
export function takenBeside(
  events: readonly StoredEvent[],
  by: Clearing,
): ReadonlyMap<string, Given> {
  const out = new Map<string, Given>();
  const add = (event: Seq, target: string) =>
    out.set(keyOf(event, target), { event, target: target as Given["target"] });
  const listed = new Map<number, string[]>();
  for (const b of by.blocks) {
    const at = b.indexOf(" ");
    const seq = Number(b.slice(0, at));
    listed.set(seq, [...(listed.get(seq) ?? []), b.slice(at + 1)]);
  }
  for (const e of events) {
    if (e.header.type !== "write.base") continue;
    const paths = [...Object.keys(e.blocks), ...(listed.get(e.header.seq) ?? [])];
    const valid = (e.blocks["valid_sources"] ?? []) as number[];
    if (valid.some((s) => by.sources.has(s))) {
      for (const path of paths) {
        const t =
          CONTENT.exec(path)?.[2] ?? (/^existence\/\d+$/.test(path) ? "existence" : undefined);
        if (t !== undefined) add(e.header.seq, t);
      }
      continue;
    }
    if (writesBack(e) || confirmed(e)) continue;
    for (const path of listed.get(e.header.seq) ?? []) {
      const m = CONTENT.exec(path);
      if (m !== null && m[1] !== "span") add(e.header.seq, m[2] as string);
    }
  }
  return out;
}

/** The kind of block that is missing (the file's head); `unknown`: one not known to be no loss. */
type Unread = "content" | "candidate" | "interval" | "unknown";

/**
 * Why a row is not read beside a deletion carried out: a block is missing (`cleared`), or its table
 * was switched since it was written, or `values.resettled` gave its items again.
 */
export type InTheWay = "cleared" | "switched" | "resettled";

/** Who made the request and how, by its caller (09-event-format §5.1): no replay reads them. */
const REQUEST_ID = /^(task|request_key|idempotency)$/;

/**
 * Blocks no cancellation reads from the events of a row, by the type of the event. What a closed
 * item showed is not read again; an open one's is given again whole where a block of it is gone.
 */
const NOT_READ: readonly (readonly [RegExp, RegExp])[] = [
  [/^write\.head$/, /^ops\/\d+\/(set\/f\d+|refs|premise_valid\/\d+)$/],
  [/^write\.base$/, /^(ack\/\d+|duplicate)$/],
  [/^item\.(created|merged|refreshed)$/, /^(scope_valid|(current|previous|proposed|impact)\/\d+)$/],
  [/^item\.resolved$/, /^confirmation$/],
];

/**
 * Of a deletion or a cancellation: what it gave the row. One that another deletion lists is not
 * counted while that one is pending either (`rowInputs`).
 */
const GIVEN = /^(results\/\d+\/(existence|fields\/f\d+\/\d+)|restated\/\d+|summary)$/;

/**
 * Blocks of events that are none of the row's: the replay reads the row's own events, the slot's
 * deletions (`GIVEN`) and the switches the row went through, and with one of these it is refused.
 */
const ELSEWHERE: readonly RegExp[] = [
  // source.recorded
  /^(text|file|request|stated_at)$/,
  // write.head, write.base and item.* of other rows
  /^ops\/\d+\/(set\/f\d+|valid|refs|premise_valid\/\d+)$/,
  CONTENT,
  /^(ack\/\d+|duplicate)$/,
  CANDIDATE,
  /^(scope_valid|(current|previous|proposed|impact)\/\d+|confirmation)$/,
  // schema.switched, write.derived
  /^(tables\/[^/]+|backfill\/[^/]+\/[^/]+\/\d+|key|checksum)$/,
  GIVEN,
];

/**
 * The first kind of block a cancellation on the row of `events` (`rowEvents`) cannot do without
 * once the deletion of `by` is carried out; undefined: it has all it reads.
 */
export function unreadBeside(events: readonly StoredEvent[], by: Clearing): Unread | undefined {
  const taken = takenBeside(events, by);
  const at = new Map(events.map((e) => [e.header.seq as number, e]));
  const chosen = events.some(
    (e) =>
      e.header.type === "item.resolved" &&
      ["take_candidate", "take_previous"].includes(
        (e.blocks["target"] as { decision?: string } | undefined)?.decision ?? "",
      ),
  );
  /** What is lost with block `path` of `e`; undefined: nothing, by one of the rules here. */
  const lost = (e: StoredEvent | undefined, path: string): Unread | undefined => {
    if (REQUEST_ID.test(path)) return undefined;
    if (e === undefined) return ELSEWHERE.some((x) => x.test(path)) ? undefined : "unknown";
    const type = e.header.type;
    if (NOT_READ.some(([t, p]) => t.test(type) && p.test(path))) return undefined;
    if (type.startsWith("deletion.")) return GIVEN.test(path) ? undefined : "unknown";
    if (type === "write.base") {
      const content = CONTENT.exec(path);
      if (content === null) return "unknown";
      if (confirmed(e)) return content[1] === "span" ? "interval" : "content";
      // Gone as what a pending deletion takes away: the replay leaves it out.
      if (taken.has(keyOf(e.header.seq, content[2] as string))) return undefined;
      if (content[1] !== "span") return "content";
      return chosen ? "interval" : undefined;
    }
    if (type.startsWith("item.")) {
      const k = CANDIDATE.exec(path)?.[1];
      if (k === undefined) return "unknown";
      return candidateUnread(events, by, taken, e, k) ? "candidate" : undefined;
    }
    const op = type === "write.head" ? /^ops\/(\d+)\/valid$/.exec(path)?.[1] : undefined;
    if (op === undefined) return "unknown";
    // The interval as asked for, read with the write: no loss where all the write gave is gone.
    const stays = events.some((x) => {
      const t = x.blocks["target"] as { op_index?: number } | undefined;
      return (
        x.header.type === "write.base" &&
        x.header.op === e.header.seq &&
        t?.op_index === Number(op) &&
        !((x.blocks["valid_sources"] ?? []) as number[]).some((s) => by.sources.has(s))
      );
    });
    return stays ? "interval" : undefined;
  };
  const found = new Set<Unread>();
  for (const b of by.blocks) {
    const space = b.indexOf(" ");
    const kind = lost(at.get(Number(b.slice(0, space))), b.slice(space + 1));
    if (kind !== undefined) found.add(kind);
  }
  return (["content", "candidate", "interval", "unknown"] as const).find((k) => found.has(k));
}

/** Whether the `values.resettled` with these blocks gave the items of row or entity `id` again. */
export const settledAgain = (blocks: Readonly<Record<string, unknown>>, id: string): boolean =>
  Object.entries(blocks).some(([path, b]) => {
    const x = b as { row?: string; entity?: string };
    return /^rows\/\d+$/.test(path) && (x.row ?? x.entity) === id;
  });

/** What is known of a row besides its events. */
export interface RowPast {
  /** The switches that part what is written on its table (`partingSwitches`). */
  readonly switches: readonly Seq[];
  /** Whether a `values.resettled` gave items of the row again. */
  readonly resettled: boolean;
}

/**
 * Of deletions carried out on the row one after the other (`inOrder`), the first after which another
 * deletion of the row can no longer be cancelled, by its place; undefined: none. Judged together up
 * to each, as what one of them took away is not read where another cleared it. The first of them
 * where the table was switched since the row was written, or the row's items were given again by
 * `values.resettled`: neither is tried beside a deletion carried out.
 */
export function firstInTheWay(
  events: readonly StoredEvent[],
  past: RowPast,
  inOrder: readonly Clearing[],
): { readonly at: number; readonly why: InTheWay } | undefined {
  if (inOrder.length === 0) return undefined;
  const written = Math.min(...events.map((e) => e.header.seq as number));
  if (past.switches.some((x) => x > written)) return { at: 0, why: "switched" };
  if (past.resettled) return { at: 0, why: "resettled" };
  let all: Clearing | undefined;
  for (const [i, x] of inOrder.entries()) {
    all = all === undefined ? x : clearingBoth(all, x);
    const zz = unreadBeside(events, all);
    if (zz !== undefined) (globalThis as { zzUnread?: string }).zzUnread = zz;
    if (zz !== undefined) return { at: i, why: "cleared" };
  }
  return undefined;
}

/** Whether candidate `k` of the item of `e` is of a write that stays, and not given again after `e`. */
function candidateUnread(
  events: readonly StoredEvent[],
  by: Clearing,
  taken: ReadonlyMap<string, Given>,
  e: StoredEvent,
  k: string,
): boolean {
  const targetOf = (x: StoredEvent) =>
    x.blocks["target"] as { item?: string; origin_event?: number; unit?: string[] } | undefined;
  const path = `candidates/${k}`;
  const item = targetOf(e)?.item;
  const ofItem = events.filter(
    (x) => x.header.type.startsWith("item.") && targetOf(x)?.item === item,
  );
  const given = (x: StoredEvent) =>
    x.blocks[path] !== undefined || by.blocks.has(`${x.header.seq} ${path}`);
  if (
    ofItem.some(
      (x) =>
        x.header.seq > e.header.seq &&
        x.blocks[path] !== undefined &&
        !by.blocks.has(`${x.header.seq} ${path}`),
    )
  )
    return false;
  // A candidate keeps its index through the item's life: the event that brought it in, opening the
  // item or joining it, names its write.
  const brought = ofItem.find(
    (x) => (x.header.type === "item.created" || x.header.type === "item.merged") && given(x),
  );
  const write = brought === undefined ? undefined : targetOf(brought)?.origin_event;
  const w = events.find((x) => x.header.seq === write);
  // Not told by the log: taken as one that stays.
  if (w === undefined) return true;
  const unit = ofItem.map((x) => targetOf(x)?.unit).find((u) => u !== undefined) ?? [];
  const targets = new Set(
    [
      ...Object.keys(w.blocks),
      ...[...by.blocks]
        .filter((b) => b.startsWith(`${write} `))
        .map((b) => b.slice(b.indexOf(" ") + 1)),
    ].flatMap((p) => {
      const t = CONTENT.exec(p)?.[2] ?? (/^existence\/\d+$/.test(p) ? "existence" : undefined);
      return t !== undefined && unit.includes(t) ? [t] : [];
    }),
  );
  return targets.size === 0 || [...targets].some((t) => !taken.has(keyOf(write as number, t)));
}
