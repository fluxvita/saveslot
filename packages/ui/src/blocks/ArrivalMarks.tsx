// The marks of new data on an open page (12-artifacts/02-blocks «New data on an open page»). A block keeps
// what it last showed and compares with that; ./arrival.ts has when a result is shown and what differs.

import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  changedColumns,
  changedRanks,
  createGate,
  type Gate,
  MARK_MS,
  MOVE_MS,
  matchRows,
} from "./arrival.ts";
import type { QueryRow, ShownEvaluation } from "./outcome.ts";

/**
 * What is shown a result of: another Artifact, another revision or other parameters are another view, and
 * no news of this one. A shared Artifact's evaluation has no revision: the blocks drawn from it stand for it.
 */
const viewOf = (e: ShownEvaluation, blocks: readonly unknown[] | undefined) =>
  JSON.stringify(["artifact" in e ? e.artifact : null, e.params, "rev" in e ? e.rev : blocks]);

export interface Shown {
  readonly evaluation: ShownEvaluation;
  /** Counts the results shown that differ from the one before. */
  readonly n: number;
  /** What changed (`changedColumns`), when the last of them was new data for the same view. */
  readonly changed: ReadonlySet<string>;
}
const NONE: ReadonlySet<string> = new Set();

/** The evaluation to show for the one given: another view at once, new data by `createGate`. */
export function useShown(evaluation: ShownEvaluation, blocks?: readonly unknown[]): Shown;
export function useShown(
  evaluation: ShownEvaluation | null,
  blocks?: readonly unknown[],
): Shown | null;
export function useShown(
  evaluation: ShownEvaluation | null,
  blocks?: readonly unknown[],
): Shown | null {
  const view = useMemo(
    () => (evaluation === null ? "" : viewOf(evaluation, blocks)),
    [evaluation, blocks],
  );
  const [state, setState] = useState<{ readonly view: string; readonly shown: Shown | null }>({
    view,
    shown: evaluation && { evaluation, n: 0, changed: NONE },
  });
  let { shown } = state;
  if (view !== state.view) {
    shown = evaluation && { evaluation, n: (shown?.n ?? 0) + 1, changed: NONE };
    setState({ view, shown });
  }
  const latest = useRef(shown);
  const gate = useRef<Gate<ShownEvaluation>>(undefined);
  useLayoutEffect(() => {
    latest.current = shown;
  });
  useEffect(() => {
    const g = createGate<ShownEvaluation>(
      (next) => {
        const before = latest.current;
        if (before === null || before.evaluation === next) return false;
        const changed = changedColumns(before.evaluation, next);
        const moves = changed.size > 0;
        const now = moves
          ? { evaluation: next, n: before.n + 1, changed }
          : { ...before, evaluation: next };
        setState((was) => ({ ...was, shown: now }));
        return moves;
      },
      { hidden: () => document.visibilityState === "hidden" },
    );
    gate.current = g;
    document.addEventListener("visibilitychange", g.seen);
    return () => {
      document.removeEventListener("visibilitychange", g.seen);
      g.stop();
    };
  }, []);
  useEffect(() => {
    if (evaluation !== null) gate.current?.offer(evaluation);
  }, [evaluation]);
  return shown;
}

/** `moving` for one movement, then `marked` until the marks are gone. */
type Phase = "moving" | "marked" | undefined;

export function usePhase(shown: Pick<Shown, "n" | "changed"> | null): Phase {
  const n = shown?.n ?? 0;
  const arrived = shown !== null && shown.changed.size > 0;
  const [past, setPast] = useState<{ readonly n: number; readonly phase: Phase }>();
  useEffect(() => {
    if (!arrived) return;
    const timers = [
      setTimeout(() => setPast({ n, phase: "marked" }), MOVE_MS + 50),
      setTimeout(() => setPast({ n, phase: undefined }), MARK_MS),
    ];
    return () => timers.forEach(clearTimeout);
  }, [n, arrived]);
  if (!arrived) return undefined;
  return past?.n === n ? past.phase : "moving";
}

export const Arrival = createContext<{ readonly n: number; readonly phase: Phase }>({
  n: 0,
  phase: undefined,
});

/** The blocks of a result, and the one sentence a screen reader is told when it is new data. */
export function Arrivals({
  shown,
  told,
  children,
}: {
  readonly shown: Shown;
  readonly told: string;
  readonly children: ReactNode;
}) {
  const phase = usePhase(shown);
  return (
    <Arrival.Provider value={{ n: shown.n, phase }}>
      <span className="ss-arrival-told" aria-live="polite">
        {phase !== undefined ? told : ""}
      </span>
      {children}
    </Arrival.Provider>
  );
}

export const useMoving = (): boolean => useContext(Arrival).phase === "moving";

/** What `value` was before new data changed it, while that is marked. */
function useBefore<T extends string | number | boolean | null | undefined>(
  value: T,
): { readonly value: T } | undefined {
  const { n, phase } = useContext(Arrival);
  const [seen, setSeen] = useState<{
    readonly n: number;
    readonly value: T;
    readonly before?: { readonly value: T };
  }>({ n, value });
  let now = seen;
  if (seen.n !== n || seen.value !== value) {
    now = {
      n,
      value,
      ...(seen.n !== n && seen.value !== value ? { before: { value: seen.value } } : {}),
    };
    setSeen(now);
  }
  return phase === undefined ? undefined : now.before;
}

const NO_KEYS: ReadonlySet<string> = new Set();

/** Which keys of `values` new data brought or gave another value, while that is marked. */
export function useChangedKeys(values: Iterable<readonly [string, unknown]>): ReadonlySet<string> {
  const now = [...values].map(([key, value]) => [key, JSON.stringify(value)] as const);
  const before = useBefore(JSON.stringify(now));
  if (before === undefined) return NO_KEYS;
  const was = new Map(JSON.parse(before.value) as [string, string][]);
  return new Set(now.filter(([key, value]) => was.get(key) !== value).map(([key]) => key));
}

const NO_RANKS = { items: NO_KEYS, other: false };

/** What new data changed in a chart with an "other" beside its `top` largest items, while that is marked. */
export function useChangedRanks(
  items: readonly (readonly [string, unknown])[],
  top: number,
): { readonly items: ReadonlySet<string>; readonly other: boolean } {
  const now = items.map(([key, value]) => [key, JSON.stringify(value)] as const);
  const before = useBefore(JSON.stringify(now));
  return before === undefined ? NO_RANKS : changedRanks(JSON.parse(before.value), now, top);
}

/** `value` as long as `key` is the same: a result that says the same draws nothing anew. */
export function useSame<T>(value: T, key: string): T {
  const [kept, setKept] = useState({ key, value });
  if (kept.key === key) return kept.value;
  setKept({ key, value });
  return value;
}

/** The tint over what changed. Its box is the nearest positioned element around it. */
export function Tint({ on }: { readonly on: boolean }) {
  const { n, phase } = useContext(Arrival);
  return on && phase !== undefined ? (
    <span key={n} className="ss-arrival-tint" aria-hidden="true" />
  ) : null;
}

/** The tint while `of` is another value than before. */
export function ValueTint({ of }: { readonly of: string | number | boolean | null | undefined }) {
  return <Tint on={useBefore(of) !== undefined} />;
}

/** The characters of a number, the only ones drawn as they were: other content is in no attribute. */
const OF_A_NUMBER = /^[0-9.,%+\-−]$/;

type Cell = string | number | boolean | null | undefined;

/**
 * `format(raw)`, where the characters that changed move. The text is the new one from the first moment,
 * and as wide: what is read, copied or found is never a number in between, and nothing shifts. The style
 * sheet draws the old characters, each at its place from the side the number is aligned to (`from`); those
 * the new number has no place for fade beside it.
 */
export function ArrivedText({
  raw,
  format,
  from = "start",
}: {
  readonly raw: Cell;
  readonly format: (raw: Cell) => string;
  readonly from?: "start" | "end";
}) {
  const before = useBefore(raw);
  const moving = useMoving();
  const text = format(raw);
  const old = before !== undefined && moving ? format(before.value) : text;
  if (old === text) return text;
  const [o, t] = [[...old], [...text]];
  const shift = from === "end" ? o.length - t.length : 0;
  const gone = (from === "end" ? o.slice(0, Math.max(0, shift)) : o.slice(t.length)).filter((ch) =>
    OF_A_NUMBER.test(ch),
  );
  return (
    <>
      {/* The moving characters are a text each: a screen reader is given the number whole. */}
      <span className="ss-arrival-read">{text}</span>
      <span aria-hidden="true">
        {t.map((ch, i) => {
          const was = o[i + shift] ?? "";
          if (was === ch || (was !== "" && !OF_A_NUMBER.test(was))) return ch;
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: a character is its place
            <span key={i} className="ss-arrival-ch" data-old={was}>
              <span>{ch}</span>
            </span>
          );
        })}
      </span>
      {gone.length > 0 && (
        <span className={`ss-arrival-gone is-${from}`} aria-hidden="true">
          {gone.map((ch, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a character is its place
            <span key={i} data-old={ch} />
          ))}
        </span>
      )}
    </>
  );
}

/** Between a number and by how much it changed. */
const BY_GAP = 9;

/**
 * By how much a number changed: `by` writes the difference, `undefined` for what is no number. It stands
 * beside the number; without room there on the label's line (where it is in the document), beside the label;
 * and nowhere where it would cover another text.
 */
export function ArrivedBy({
  raw,
  by,
}: {
  readonly raw: Cell;
  readonly by: (before: Cell, after: Cell) => string | undefined;
}) {
  const { n } = useContext(Arrival);
  const before = useBefore(raw);
  const text = before === undefined ? undefined : by(before.value, raw);
  const ref = useRef<HTMLSpanElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another text is another element, with another width
  useLayoutEffect(() => {
    const el = ref.current;
    const line = el?.parentElement;
    const area = line?.closest<HTMLElement>(".ss-kpi-card, .ss-hero-top");
    const number = area?.querySelector<HTMLElement>(".ss-kpi-num");
    if (el == null || line == null || area == null || number == null) return;
    const label = line.firstElementChild;
    // The number of a hero is at the right edge, with its title before it or, on a narrow page, above.
    const title = area.matches(".ss-hero-top") ? area.firstElementChild : null;
    const place = () => {
      const box = (e: Element | null) => e?.getBoundingClientRect();
      const [l, a, v] = [line, area, number].map(box) as [DOMRect, DOMRect, DOMRect];
      const [name, head] = [box(label), box(title)];
      const width = el.offsetWidth;
      const low = v.bottom - l.top - el.offsetHeight - 3;
      /** Where the room before the number begins, at a height. */
      const from = (y: number) => (head !== undefined && head.bottom > y ? head.right : a.left);
      // A card keeps what is between it and the next one free.
      const end = title === null ? l.right : a.right;
      const after = { at: v.right + BY_GAP, top: low, fits: v.right + BY_GAP + width <= end };
      const spots =
        title === null
          ? [
              after,
              { at: l.right - width, top: 0, fits: l.right - width >= (name?.right ?? l.left) },
            ]
          : [
              {
                at: v.left - BY_GAP - width,
                top: low,
                fits: v.left - BY_GAP - width > from(v.top),
              },
              after,
              ...(name === undefined
                ? []
                : [
                    {
                      at: name.left - width - 3,
                      top: 0,
                      fits: name.left - width - 3 > from(l.top),
                    },
                  ]),
            ];
      const spot = spots.find((s) => s.fits);
      // Without room anywhere it is left out: it would cover the label or the title.
      el.style.visibility = spot === undefined ? "hidden" : "";
      if (spot === undefined) return;
      el.style.right = "auto";
      el.style.left = `${spot.at - l.left}px`;
      el.style.top = `${spot.top}px`;
    };
    // The number may take a smaller size after this, and the card another width.
    const ro = new ResizeObserver(place);
    ro.observe(area);
    if (number.parentElement !== null) ro.observe(number.parentElement);
    place();
    return () => ro.disconnect();
  }, [n, text]);
  return text === undefined ? null : (
    <span ref={ref} key={n} className="ss-arrival-by num" aria-hidden="true">
      {text}
    </span>
  );
}

/** Text that is tinted, as wide as it is written, and fades in when new data changed it. */
export function ArrivedBody({ text }: { readonly text: string }) {
  const { n } = useContext(Arrival);
  const changed = useBefore(text) !== undefined;
  return (
    <span key={changed ? n : "still"} className={changed ? "ss-arrival-text" : undefined}>
      {text}
    </span>
  );
}

export interface KeyedRow {
  /** The same for a row as long as it is shown, whatever changes in it. */
  readonly id: number;
  readonly row: QueryRow;
  /** New data brought it, or changed it. */
  readonly fresh: boolean;
}

/** The rows with a key that a changed cell does not change. */
export function useRows(rows: readonly QueryRow[]): readonly KeyedRow[] {
  const { n } = useContext(Arrival);
  const [seen, setSeen] = useState(() => ({
    n,
    content: JSON.stringify(rows),
    next: rows.length,
    rows: rows.map((row, id): KeyedRow => ({ id, row, fresh: false })),
  }));
  const content = JSON.stringify(rows);
  if (seen.n === n && seen.content === content) return seen.rows;
  let next = seen.next;
  const arrived = seen.n !== n;
  const keyed: KeyedRow[] = [];
  for (const c of matchRows(
    seen.rows.map((r) => r.row),
    rows,
  )) {
    if (c.kind === "removed") continue;
    const id = c.kind === "added" ? next++ : (seen.rows[c.from]?.id ?? next++);
    keyed.push({ id, row: rows[c.to] as QueryRow, fresh: arrived && c.kind !== "same" });
  }
  setSeen({ n, content, next, rows: keyed });
  return keyed;
}
