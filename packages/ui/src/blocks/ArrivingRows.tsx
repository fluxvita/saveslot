// Rows that new data brings, changes or takes away (12-artifacts/02-blocks «New data on an open page»): a
// row that would move what the person is at waits, the others move at once. The blocks draw the rows this
// gives them, each with its number in `data-row`.

import { type RefObject, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { getStrings, type ViewerLocale } from "../i18n.ts";
import { Arrival } from "./ArrivalMarks.tsx";
import { MARK_MS, MOVE_MS, matchRows, shownColumns } from "./arrival.ts";
import type { QueryRow } from "./outcome.ts";

/** More rows than this coming or going at once do not move, they are only marked. */
const MANY_ROWS = 12;
/** A row that goes is seen marked first. */
const GOING_MS = 250;
/** How long somebody is taken to be at a place: a page is left open with the pointer on it. */
const AT_IT = {
  /** Since the pointer last moved, or the finger was lifted. */
  pointer: 5_000,
  /** Since the last key or press on the page, for the place that has the focus. */
  focus: 30_000,
};
const EASING = "cubic-bezier(.2,.7,.2,1)";

const last = {
  pointer: Number.NEGATIVE_INFINITY,
  focus: Number.NEGATIVE_INFINITY,
  x: 0,
  y: 0,
  screen: "",
  held: false,
};
let watching = false;

/** Notes where the person is, from the first block with rows on. */
function watch() {
  if (watching) return;
  watching = true;
  const on = (names: readonly string[], f: (e: PointerEvent) => void) => {
    for (const name of names)
      document.addEventListener(name, f as (e: Event) => void, { capture: true, passive: true });
  };
  on(["pointermove", "pointerdown"], (e) => {
    [last.x, last.y] = [e.clientX, e.clientY];
    // When the page moves under a pointer that is still, a browser sends events for it all the same: only
    // another place on the screen is a movement.
    const screen = `${e.screenX},${e.screenY}`;
    if (screen !== last.screen || e.type === "pointerdown") last.pointer = performance.now();
    last.screen = screen;
  });
  on(["pointerdown"], (e) => {
    last.held = e.pointerType === "touch";
  });
  on(["pointerup", "pointercancel"], () => {
    last.held = false;
    last.pointer = performance.now();
  });
  on(["wheel"], () => {
    last.pointer = performance.now();
  });
  on(["keydown", "pointerdown"], () => {
    last.focus = performance.now();
  });
  // Out of the window.
  on(["pointerout"], (e) => {
    if (e.relatedTarget === null && e.pointerType === "mouse")
      last.pointer = Number.NEGATIVE_INFINITY;
  });
}

const isAt = (what: "pointer" | "focus") =>
  (what === "pointer" && last.held) || performance.now() - last[what] < AT_IT[what];

/** What the person is at: under the pointer or the finger, and what has the focus, each for a while. */
function places(): Element[] {
  const found = [
    isAt("pointer") ? document.elementFromPoint(last.x, last.y) : null,
    isAt("focus") && document.activeElement !== document.body ? document.activeElement : null,
  ];
  return found.filter((el) => el !== null);
}

export interface ArrivingRow {
  /** The same for a row as long as it is shown, whatever changes in it. */
  readonly id: number;
  readonly row: QueryRow;
  /** `in`: to come, not drawn. `out`: to go, drawn. `going`: seen marked, then away. */
  readonly state: "here" | "in" | "out" | "going";
  /** When it was marked, as `performance.now()` has it; absent for one that is not. */
  readonly at?: number;
  /** What it was before it changed; absent for a row that came. */
  readonly was?: QueryRow;
  /** It came out of the fold or goes into it: it moves, and is no news. */
  readonly quiet?: boolean;
  /** The same row at another place: `in` there and `out` here, each with the other's ID, shown together. */
  readonly pair?: number;
}

/** A row without what holds only while it comes or goes. */
const bare = ({ quiet: _q, pair: _p, ...item }: ArrivingRow): ArrivingRow => item;

interface Seen {
  readonly n: number;
  readonly content: string;
  readonly folded: readonly string[];
  readonly next: number;
  readonly items: readonly ArrivingRow[];
  /** What changed is under the fold only. */
  readonly under: boolean;
}

/** Where each row is within `box`, and how high the box is. */
function measure(box: HTMLElement) {
  const at = box.getBoundingClientRect();
  const rows = new Map<string, { x: number; y: number }>();
  for (const el of box.querySelectorAll<HTMLElement>("[data-row]")) {
    const r = el.getBoundingClientRect();
    rows.set(el.dataset["row"] ?? "", { x: r.left - at.left, y: r.top - at.top });
  }
  return { rows, height: at.height };
}

/** A browser that keeps what is on the screen in place when something above it changes its height. */
const anchors = () => CSS.supports("overflow-anchor", "auto");

/** What the rows scroll in, and where its upper edge is on the screen. */
function scroller(box: HTMLElement): { el: Element; edge: number } {
  for (let el = box.parentElement; el !== null && el !== document.body; el = el.parentElement)
    if (el.scrollHeight > el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY))
      return { el, edge: Math.max(0, el.getBoundingClientRect().top) };
  return { el: document.scrollingElement ?? document.documentElement, edge: 0 };
}

/**
 * For a browser that does not do it itself (Safari before 27): notes the first thing in sight, and gives
 * what scrolls it back to its place once the rows are others. That says whether the rows are to keep from
 * moving: they are out of sight, or what is in sight would move with them.
 */
function holdPlace(box: HTMLElement): () => boolean {
  const { el, edge } = scroller(box);
  const above = box.getBoundingClientRect().bottom <= edge;
  const own = box.closest(".ss-bento > *");
  const top = (e: Element) => e.getBoundingClientRect().top;
  const bottom = (e: Element) => e.getBoundingClientRect().bottom;
  // Of a block whose rows are out of sight, the lower edge may still be in it.
  const first = [...(own?.parentElement?.children ?? [])].find(
    (b) => bottom(b) > edge && !(above && b === own),
  );
  const inSight: (readonly [Element, (e: Element) => number])[] =
    first === own
      ? [...box.querySelectorAll("[data-row]")].filter((e) => top(e) >= edge).map((e) => [e, top])
      : first !== undefined
        ? [[first, top]]
        : [[box, bottom]];
  const were = inSight.map(([e, at]) => ({ e, at, was: at(e) }));
  // At its start there is nothing above.
  if (el.scrollTop <= 0 || box.getBoundingClientRect().top >= edge) return () => false;
  return () => {
    const kept = were.find(({ e }) => e.isConnected);
    const by = kept === undefined ? 0 : kept.at(kept.e) - kept.was;
    if (Math.abs(by) > 0.5) el.scrollTop += by;
    return above || Math.abs(by) > 0.5;
  };
}

/** The rows of the block move from where they were to where they are. */
function play(box: HTMLElement, before: ReturnType<typeof measure>) {
  const now = measure(box);
  const timing = { duration: MOVE_MS, easing: EASING };
  for (const el of box.querySelectorAll<HTMLElement>("[data-row]")) {
    const id = el.dataset["row"] ?? "";
    const [from, to] = [before.rows.get(id), now.rows.get(id)];
    if (from === undefined || to === undefined)
      el.animate([{ opacity: 0 }, { opacity: 1 }], timing);
    else if (Math.abs(from.x - to.x) + Math.abs(from.y - to.y) > 0.5)
      el.animate(
        [
          { transform: `translate(${from.x - to.x}px, ${from.y - to.y}px)` },
          { transform: "translate(0, 0)" },
        ],
        timing,
      );
  }
  if (Math.abs(before.height - now.height) > 0.5)
    box.animate([{ height: `${before.height}px` }, { height: `${now.height}px` }], timing);
}

/** Whether a row coming or going at `index` would move what the person is at, or take it away. */
function wouldMove(box: HTMLElement, items: readonly ArrivingRow[], index: number): boolean {
  const block = box.closest(".ss-bento > *") ?? box;
  return places().some((el) => {
    if (box.contains(el)) {
      const id = el.closest<HTMLElement>("[data-row]")?.dataset["row"];
      return id !== undefined && index <= items.findIndex((i) => String(i.id) === id);
    }
    // Beside the block, or before it, nothing moves; after the rows, or under the block, all does.
    const edge = (block.contains(el) ? box : block).getBoundingClientRect().bottom;
    return !el.contains(box) && el.getBoundingClientRect().top >= edge - 1;
  });
}

export interface ArrivingRows {
  /** What is drawn, in order. */
  readonly items: readonly ArrivingRow[];
  /** The element all of the rows are in. */
  readonly box: RefObject<HTMLDivElement | null>;
  /** The total under the rows is to be marked: what changed is out of sight. */
  readonly under: boolean;
  /** How many wait, the element of the block's title to say so in, and showing them now. */
  readonly waiting: number;
  readonly head: Element | null;
  readonly showNow: () => void;
}

/**
 * The rows of `block`, `rows` in sight and `folded` behind its button, as new data comes. A column the block
 * does not show changes nothing.
 */
export function useArrivingRows(
  rows: readonly QueryRow[],
  folded: readonly QueryRow[],
  block: object,
): ArrivingRows {
  const { n, phase } = useContext(Arrival);
  const content = JSON.stringify(rows);
  const under = folded.map((r) => JSON.stringify(r));
  const fresh = (state: ArrivingRow["state"]): Seen => ({
    n,
    content,
    folded: under,
    next: rows.length,
    items: rows.map((row, id) => ({ id, row, state })),
    under: false,
  });
  // Drawn for the first time by new data: there was no row before.
  const [state, setState] = useState<Seen>(() => fresh(phase === "moving" ? "in" : "here"));
  let seen = state;
  if (seen.n !== n || seen.content !== content) {
    const arrived = seen.n !== n && phase !== undefined;
    const drawn = seen.items.filter((i) => i.state === "here" || i.state === "out");
    if (arrived && seen.content === content) {
      seen = { ...seen, n, folded: under, under: String(seen.folded) !== String(under) };
    } else {
      const at = performance.now();
      const [wasFolded, isFolded] = [new Set(seen.folded), new Set(under)];
      const columns = shownColumns(block).map((c) => c.slice(c.indexOf(".") + 1));
      const shows = (x: QueryRow, y: QueryRow) => columns.some((c) => x[c] !== y[c]);
      let next = seen.next;
      const items: ArrivingRow[] = [];
      for (const c of matchRows(
        drawn.map((i) => i.row),
        rows,
      )) {
        const from = "from" in c ? drawn[c.from] : undefined;
        const row = "to" in c ? rows[c.to] : from?.row;
        if (row === undefined) continue;
        const key = JSON.stringify(row);
        if (c.kind === "added")
          items.push({
            id: next++,
            row,
            state: arrived ? "in" : "here",
            quiet: wasFolded.has(key),
          });
        else if (from === undefined) continue;
        else if (c.kind === "removed") {
          if (arrived) items.push({ ...bare(from), state: "out", quiet: isFolded.has(key) });
        } else if (c.kind === "changed")
          items.push({
            id: from.id,
            row,
            state: "here",
            ...(arrived && shows(from.row, row) ? { at, was: from.row } : {}),
          });
        else items.push({ ...bare(from), row, state: "here" });
      }
      // The same row gone from one place and come to another has moved.
      for (const [i, item] of items.entries()) {
        if (item.state !== "in") continue;
        const key = JSON.stringify(item.row);
        const k = items.findIndex(
          (o) => o.state === "out" && o.pair === undefined && JSON.stringify(o.row) === key,
        );
        const old = items[k];
        if (old === undefined) continue;
        items[i] = { ...item, pair: old.id };
        items[k] = { ...old, pair: item.id };
      }
      seen = { n, content, folded: under, next, items, under: false };
    }
    setState(seen);
  }

  const box = useRef<HTMLDivElement>(null);
  const before = useRef<ReturnType<typeof measure>>(undefined);
  const hold = useRef<() => boolean>(undefined);
  const [tick, setTick] = useState(0);
  const [head, setHead] = useState<Element | null>(null);
  const now = useRef(false);
  const { items } = seen;
  useEffect(watch, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `tick` is the time that passed
  useLayoutEffect(() => {
    const el = box.current;
    if (el === null) return;
    const held = hold.current?.() ?? false;
    if (before.current !== undefined && !held) play(el, before.current);
    before.current = undefined;
    hold.current = undefined;
    const t = performance.now();
    const free = new Set<number>();
    let wait = Number.POSITIVE_INFINITY;
    for (const [i, item] of items.entries()) {
      if (item.state !== "in" && item.state !== "out") continue;
      if (now.current || !wouldMove(el, items, i)) free.add(item.id);
      // Looked at again soon: the person may go on to another place.
      else wait = Math.min(wait, 500);
    }
    now.current = false;
    for (const { id, pair } of items)
      if (pair !== undefined && !(free.has(id) && free.has(pair))) free.delete(id);
    const still = free.size > MANY_ROWS || matchMedia("(prefers-reduced-motion: reduce)").matches;
    const left: ArrivingRow[] = [];
    let changed = false;
    let moves = false;
    for (const item of items) {
      let is: ArrivingRow | undefined = item;
      if (free.has(item.id)) {
        const { quiet, pair } = item;
        if (item.state === "out")
          is =
            pair !== undefined || quiet || still
              ? undefined
              : { ...bare(item), state: "going", at: t };
        else if (pair !== undefined) is = { id: pair, row: item.row, state: "here" };
        else is = { ...bare(item), state: "here", ...(quiet ? {} : { at: t }) };
        moves ||= !still && is?.state !== "going";
      } else if (item.at !== undefined) {
        const over = item.at + (item.state === "going" ? GOING_MS : MARK_MS) - t;
        if (over > 0) wait = Math.min(wait, over);
        else if (item.state === "going") {
          is = undefined;
          moves = true;
        } else {
          // The mark only: one that waits is still to go, and where to.
          const { at: _at, was: _was, ...rest } = item;
          is = rest;
        }
      }
      changed ||= is !== item;
      if (is !== undefined) left.push(is);
    }
    if (changed) {
      if (moves) before.current = measure(el);
      if (!anchors()) hold.current = holdPlace(el);
      setState((s) => (s.items === items ? { ...s, items: left } : s));
      return;
    }
    setHead(el.closest(".ss-card")?.querySelector(":scope > .ss-card-head") ?? null);
    if (wait === Number.POSITIVE_INFINITY) return;
    const timer = setTimeout(() => setTick((k) => k + 1), wait + 5);
    return () => clearTimeout(timer);
  }, [items, tick]);

  return {
    items: items.filter((i) => i.state !== "in"),
    box,
    under: seen.under,
    waiting: items.filter((i) => i.state === "in" || (i.state === "out" && i.pair === undefined))
      .length,
    head,
    showNow: () => {
      now.current = true;
      setTick((k) => k + 1);
    },
  };
}

/** The mark of a row, or of its cell in `column`. A row that came has its edge marked too, once. */
export function RowMark({
  item,
  column,
  edge = true,
}: {
  readonly item: ArrivingRow;
  readonly column?: string;
  readonly edge?: boolean;
}) {
  if (item.at === undefined) return null;
  if (column !== undefined && item.was !== undefined && item.was[column] === item.row[column])
    return null;
  const came = item.was === undefined && item.state === "here" && edge;
  return (
    <span key={item.at} className={`ss-arrival-tint ${came ? "is-new" : ""}`} aria-hidden="true" />
  );
}

/** Says beside the block's title that rows wait, and shows them when pressed. */
export function WaitingRows({
  rows,
  locale,
}: {
  readonly rows: ArrivingRows;
  readonly locale: ViewerLocale;
}) {
  if (rows.waiting === 0) return null;
  const button = (
    <button
      type="button"
      className={`ss-fold-btn ss-rows-waiting ${rows.head === null ? "is-loose" : ""}`}
      onClick={rows.showNow}
    >
      {getStrings(locale).rowsWaiting(rows.waiting)}
    </button>
  );
  return rows.head === null ? button : createPortal(button, rows.head);
}
