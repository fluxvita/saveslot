// What keeps a deletion from being cancelled beside another one of the same row that was, or will be,
// carried out (03-deletion «Cancelling a deletion and the grace period»).
//
// The cancellation replays the row without the cancelled deletion, the writes the other one took
// away marked as deleted. It can do so unless a block it reads was cleared by the other deletion,
// belongs to a write that stays, and was not given again since. Such blocks are of three kinds:
// - a write-back's own content: it carries what the other deletion deleted;
// - the candidate of a write that stays, in an item closed since: it names what it was in conflict with;
// - the interval of a write that stays, on a row where a candidate or the values before were taken:
//   only such a decision reads the interval as it was recorded.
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
    if (writesBack(e)) continue;
    for (const path of listed.get(e.header.seq) ?? []) {
      const m = CONTENT.exec(path);
      if (m !== null && m[1] !== "span") add(e.header.seq, m[2] as string);
    }
  }
  return out;
}

/** The kind of block that is missing, see the file's head. */
type Unread = "content" | "candidate" | "interval";

/**
 * Why a row is not read beside a deletion carried out: a block is missing (`cleared`), or its table
 * was switched since it was written, or `values.resettled` gave its items again.
 */
export type InTheWay = "cleared" | "switched" | "resettled";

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
  const found = new Set<Unread>();
  for (const b of by.blocks) {
    const space = b.indexOf(" ");
    const e = at.get(Number(b.slice(0, space)));
    if (e === undefined) continue;
    const path = b.slice(space + 1);
    const content = e.header.type === "write.base" ? CONTENT.exec(path) : null;
    if (content !== null) {
      if (taken.has(keyOf(e.header.seq, content[2] as string))) continue;
      if (content[1] !== "span") found.add("content");
      else if (chosen) found.add("interval");
      continue;
    }
    const candidate = e.header.type.startsWith("item.") ? CANDIDATE.exec(path) : null;
    if (candidate !== null && candidateUnread(events, by, taken, e, candidate[1] as string))
      found.add("candidate");
  }
  return (["content", "candidate", "interval"] as const).find((k) => found.has(k));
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
    if (unreadBeside(events, all) !== undefined) return { at: i, why: "cleared" };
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
