// The mouse on the heading of a table: the edge of a column sets its width, the heading itself takes
// the column to another place. A touch scrolls the table, as anywhere else.

import {
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { columnSize, moved, type TableLayout } from "../table-layout.ts";

/** Less than this is a click on the heading, which sorts. */
const DRAG_FROM = 5;
/** So near an edge of the box, it scrolls while a column is held. */
const EDGE = 48;
const STEP = 16;

const headings = (table: HTMLTableElement): HTMLElement[] => [
  ...table.querySelectorAll<HTMLElement>("thead th[data-column]"),
];
const nameOf = (th: HTMLElement): string => th.dataset["column"] ?? "";

const measured = (table: HTMLTableElement): Record<string, number> =>
  Object.fromEntries(
    headings(table).map((th) => [
      nameOf(th),
      columnSize(Math.ceil(th.getBoundingClientRect().width)),
    ]),
  );

/** Where the column held is, for the label beside the pointer and the line where it would go. */
export interface Held {
  readonly name: string;
  readonly before: string | undefined;
  readonly x: number;
  readonly y: number;
  readonly line: { readonly left: number; readonly top: number; readonly height: number };
}

export function useColumnDrag(
  ref: RefObject<HTMLTableElement | null>,
  movable: readonly string[],
  layout: TableLayout,
  onLayout: (layout: TableLayout) => void,
) {
  const [held, setHeld] = useState<Held | undefined>(undefined);
  const [sizing, setSizing] = useState<string | undefined>(undefined);
  const stop = useRef<(() => void) | undefined>(undefined);
  /** The click that ends a drag is not one on the heading. */
  const dragged = useRef(false);
  useEffect(() => () => stop.current?.(), []);

  /** Follows the pointer until it is let go, or Escape gives up. */
  const follow = useCallback(
    (move: (e: globalThis.PointerEvent) => void, end: (kept: boolean) => void) => {
      stop.current?.();
      const done = (kept: boolean) => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", cancel);
        window.removeEventListener("keydown", key, true);
        stop.current = undefined;
        end(kept);
      };
      const up = () => done(true);
      const cancel = () => done(false);
      const key = (e: globalThis.KeyboardEvent) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        done(false);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", cancel);
      window.addEventListener("keydown", key, true);
      stop.current = cancel;
    },
    [],
  );

  const startSize = (e: PointerEvent<HTMLElement>, name: string) => {
    const table = ref.current;
    if (e.button !== 0 || table === null) return;
    e.preventDefault();
    e.stopPropagation();
    // From the first pull on, every column keeps the width it has: only this one changes.
    const before = layout;
    const widths = { ...measured(table), ...layout.widths };
    const from = widths[name] ?? 0;
    const x = e.clientX;
    let next = widths;
    setSizing(name);
    follow(
      (m) => {
        next = { ...widths, [name]: columnSize(from + m.clientX - x) };
        onLayout({ ...before, widths: next });
      },
      (kept) => {
        setSizing(undefined);
        if (!kept) onLayout(before);
      },
    );
  };

  /** As wide as what is in it. */
  const fit = (name: string) => {
    const table = ref.current;
    if (table === null) return;
    const at = headings(table).findIndex((th) => nameOf(th) === name);
    let width = 0;
    for (const row of table.rows) {
      const cell = row.cells[at];
      if (cell === undefined) continue;
      const range = document.createRange();
      range.selectNodeContents(cell);
      width = Math.max(width, range.getBoundingClientRect().width, inner(cell));
    }
    onLayout({
      ...layout,
      widths: { ...measured(table), ...layout.widths, [name]: columnSize(width + 32) },
    });
  };

  const startMove = (e: PointerEvent<HTMLElement>, name: string) => {
    const table = ref.current;
    dragged.current = false;
    if (e.button !== 0 || e.pointerType === "touch" || table === null || !movable.includes(name))
      return;
    const [x, y] = [e.clientX, e.clientY];
    let now: Held | undefined;
    follow(
      (m) => {
        if (now === undefined && Math.hypot(m.clientX - x, m.clientY - y) < DRAG_FROM) return;
        m.preventDefault();
        window.getSelection()?.removeAllRanges();
        dragged.current = true;
        const box = table.parentElement;
        const view = (box ?? table).getBoundingClientRect();
        if (box !== null) {
          if (m.clientX > view.right - EDGE) box.scrollLeft += STEP;
          else if (m.clientX < view.left + EDGE * 4) box.scrollLeft -= STEP;
        }
        const heads = headings(table).filter((th) => movable.includes(nameOf(th)));
        const next = heads.find((th) => {
          const r = th.getBoundingClientRect();
          return m.clientX < r.left + r.width / 2;
        });
        const last = heads.at(-1)?.getBoundingClientRect();
        const left = next?.getBoundingClientRect().left ?? last?.right ?? view.left;
        now = {
          name,
          before: next === undefined ? undefined : nameOf(next),
          x: m.clientX,
          y: m.clientY,
          line: {
            left: Math.min(view.right - 2, Math.max(view.left, left - 1)),
            top: view.top,
            height: view.height,
          },
        };
        setHeld(now);
      },
      (kept) => {
        setHeld(undefined);
        if (kept && now !== undefined)
          onLayout({ ...layout, order: moved(movable, name, now.before) });
      },
    );
  };

  /** Shift with an arrow moves the column of the heading in focus, with Alt too it sets its width. */
  const onKey = (e: KeyboardEvent<HTMLElement>, name: string) => {
    const by = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
    const table = ref.current;
    if (by === 0 || !e.shiftKey || table === null) return;
    e.preventDefault();
    if (e.altKey) {
      const widths = { ...measured(table), ...layout.widths };
      widths[name] = columnSize((widths[name] ?? 0) + by * STEP);
      onLayout({ ...layout, widths });
      return;
    }
    const at = movable.indexOf(name);
    if (at < 0 || movable[at + by] === undefined) return;
    onLayout({ ...layout, order: moved(movable, name, movable[by < 0 ? at - 1 : at + 2]) });
  };

  return { held, sizing, dragged, startSize, startMove, fit, onKey };
}

/** What a cell holds, also where it is cut. */
const inner = (cell: Element): number =>
  Math.max(
    0,
    ...[...cell.querySelectorAll(".wv-cell, .wv-record-title")].map((x) => x.scrollWidth),
  );
