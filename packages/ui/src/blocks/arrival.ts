// New data on an open page (12-artifacts/02-blocks «New data on an open page»): when a result that replaces
// another is shown, what differs, and which row of it is which of the one before.

import { extractReferencedColumns, type QueryRow, type ShownEvaluation } from "./outcome.ts";

/** One movement; `blocks.css` has the same. */
export const MOVE_MS = 450;
/** Results that come within this of the first are shown as one. */
export const GATHER_MS = 250;
/** A mark is gone by then, one that keeps still (reduced motion) included. */
export const MARK_MS = 4_200;

export interface Gate<T> {
  /** A result, as it comes. */
  offer(result: T): void;
  /** The page may be looked at again (`visibilitychange`). */
  seen(): void;
  stop(): void;
}

/**
 * When a result is shown: the latest only, never while the page is hidden, never during a movement, and
 * once for several that come close together. `show` says whether anything moved.
 */
export function createGate<T>(
  show: (result: T) => boolean,
  {
    hidden,
    now = () => performance.now(),
  }: { readonly hidden: () => boolean; readonly now?: () => number },
): Gate<T> {
  let latest: { readonly result: T } | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let movedAt = Number.NEGATIVE_INFINITY;
  const flush = () => {
    timer = undefined;
    if (latest === undefined || hidden()) return;
    const { result } = latest;
    latest = undefined;
    if (show(result)) movedAt = now();
  };
  const plan = () => {
    if (timer !== undefined || latest === undefined || hidden()) return;
    timer = setTimeout(flush, Math.max(GATHER_MS, movedAt + MOVE_MS - now()));
  };
  return {
    offer(result) {
      latest = { result };
      plan();
    },
    seen: plan,
    stop() {
      clearTimeout(timer);
      timer = undefined;
    },
  };
}

/** The columns whose values are others, as `query.column`; every column when the rows are more or fewer. */
export function changedColumns(before: ShownEvaluation, after: ShownEvaluation): Set<string> {
  const out = new Set<string>();
  for (const [query, now] of Object.entries(after.queries)) {
    const was = before.queries[query];
    if (now.status !== "ok" || was?.status !== "ok") {
      const names = now.status === "ok" ? now.columns : was?.status === "ok" ? was.columns : [];
      if (now.status !== was?.status) for (const c of names) out.add(`${query}.${c.name}`);
      continue;
    }
    for (const [i, c] of now.columns.entries()) {
      const at = was.columns.findIndex((x) => x.name === c.name);
      const same =
        now.rows.length === was.rows.length &&
        now.rows.every((row: readonly unknown[], r: number) => row[i] === was.rows[r]?.[at]);
      if (!same) out.add(`${query}.${c.name}`);
    }
  }
  return out;
}

/** The columns a block shows (02-blocks «Binding shapes»: the bound columns), as `query.column`. */
export function shownColumns(block: object): string[] {
  const out: string[] = [];
  const query = "query" in block ? String(block.query) : "";
  const walk = (value: unknown, name: string) => {
    if (typeof value === "string") {
      if (/^(column|x|y|.*_column)$/.test(name)) out.push(`${query}.${value}`);
      else if (name === "body") out.push(...extractReferencedColumns(value));
    } else if (Array.isArray(value)) for (const v of value) walk(v, name);
    else if (typeof value === "object" && value !== null)
      for (const [k, v] of Object.entries(value)) walk(v, k);
  };
  walk(block, "");
  return out;
}

export type RowChange =
  | { readonly kind: "same" | "changed"; readonly from: number; readonly to: number }
  | { readonly kind: "added"; readonly to: number }
  | { readonly kind: "removed"; readonly from: number };

/**
 * Which row of `after` is which of `before`, in the order of the screen. The rows of a query have no ID:
 * equal ones are the same, and between two of those, rows in the same order with half of their cells in
 * common are one that changed.
 */
export function matchRows(before: readonly QueryRow[], after: readonly QueryRow[]): RowChange[] {
  const [a, b] = [before, after].map((rows) => rows.map((r) => JSON.stringify(r))) as [
    string[],
    string[],
  ];
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (
    end < Math.min(a.length, b.length) - start &&
    a[a.length - 1 - end] === b[b.length - 1 - end]
  )
    end++;
  const [n, m] = [a.length - start - end, b.length - start - end];
  // The longest common subsequence of what is between; a query gives 500 rows at the most.
  const width = m + 1;
  const len = new Uint16Array((n + 1) * width);
  const at = (i: number, j: number) => len[i * width + j] ?? 0;
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      len[i * width + j] =
        a[start + i] === b[start + j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
  const out: RowChange[] = [];
  let gone: number[] = [];
  let come: number[] = [];
  const alike = (from: number, to: number) => {
    const [x, y] = [before[from] ?? {}, after[to] ?? {}];
    const names = Object.keys(y);
    return names.filter((c) => x[c] === y[c]).length * 2 >= names.length;
  };
  const close = () => {
    // In order: each new one takes the next old one that is like it.
    let g = 0;
    for (const to of come) {
      const k = gone.findIndex((from, i) => i >= g && alike(from, to));
      if (k < 0) {
        out.push({ kind: "added", to });
        continue;
      }
      for (; g < k; g++) out.push({ kind: "removed", from: gone[g] as number });
      out.push({ kind: "changed", from: gone[g++] as number, to });
    }
    for (; g < gone.length; g++) out.push({ kind: "removed", from: gone[g] as number });
    [gone, come] = [[], []];
  };
  for (let i = 0; i < start; i++) out.push({ kind: "same", from: i, to: i });
  let [i, j] = [0, 0];
  while (i < n || j < m) {
    if (i < n && j < m && a[start + i] === b[start + j]) {
      close();
      out.push({ kind: "same", from: start + i++, to: start + j++ });
    } else if (j >= m || (i < n && at(i + 1, j) >= at(i, j + 1))) gone.push(start + i++);
    else come.push(start + j++);
  }
  close();
  for (let k = end; k > 0; k--) out.push({ kind: "same", from: a.length - k, to: b.length - k });
  return out;
}

/** A key for each of `names`, those of the same name apart. */
export function keysOf(names: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((name) => {
    const n = (seen.get(name) ?? 0) + 1;
    seen.set(name, n);
    return `${n}:${name}`;
  });
}

/** The key and the value of each item of a chart, the largest first. */
export type Ranked = readonly (readonly [string, string])[];

/**
 * What changed in a chart that adds up all but its `top` largest items as "other": the keys of the items, and
 * whether something in "other" did. An item that only went into it or came out of it is as it was.
 */
export function changedRanks(before: Ranked, after: Ranked, top: number) {
  const [was, is] = [new Map(before), new Map(after)];
  const items = new Set(after.filter(([key, v]) => was.get(key) !== v).map(([key]) => key));
  const other =
    after.slice(top).some(([key]) => items.has(key)) ||
    before.slice(top).some(([key]) => !is.has(key));
  return { items, other };
}
