// When new data is shown and which row is which (12-artifacts/02-blocks «New data on an open page»), without
// a browser.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  changedColumns,
  changedRanks,
  createGate,
  GATHER_MS,
  MOVE_MS,
  matchRows,
  shownColumns,
} from "./blocks/arrival.ts";
import type { ShownEvaluation } from "./blocks/outcome.ts";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function gate(moves = true) {
  const shown: number[] = [];
  const page = { hidden: false };
  const g = createGate<number>(
    (r) => {
      shown.push(r);
      return moves;
    },
    { hidden: () => page.hidden, now: () => Date.now() },
  );
  return { g, shown, page };
}

it("results close together are shown once, the last of them", () => {
  const { g, shown } = gate();
  for (const r of [1, 2, 3]) {
    g.offer(r);
    vi.advanceTimersByTime(50);
  }
  expect(shown).toEqual([]);
  vi.advanceTimersByTime(GATHER_MS);
  expect(shown).toEqual([3]);
});

it("none is shown while another moves", () => {
  const { g, shown } = gate();
  g.offer(1);
  vi.advanceTimersByTime(GATHER_MS);
  g.offer(2);
  vi.advanceTimersByTime(MOVE_MS - 1);
  expect(shown).toEqual([1]);
  vi.advanceTimersByTime(1);
  expect(shown).toEqual([1, 2]);
});

it("a hidden page shows the last result once it is seen, one that came just before included", () => {
  const { g, shown, page } = gate();
  g.offer(1);
  page.hidden = true;
  vi.advanceTimersByTime(60_000);
  g.offer(2);
  vi.advanceTimersByTime(60_000);
  expect(shown).toEqual([]);
  page.hidden = false;
  g.seen();
  vi.advanceTimersByTime(GATHER_MS);
  expect(shown).toEqual([2]);
});

const evaluation = (rows: unknown[][], at = "2026-12-27T06:00:00Z") =>
  ({
    rev: 1,
    at,
    queries: { q: { status: "ok", columns: [{ name: "a" }, { name: "b" }], rows } },
  }) as unknown as ShownEvaluation;

it("another time of the same rows is no change", () => {
  expect(changedColumns(evaluation([[1]]), evaluation([[1]], "2026-12-28T06:00:00Z")).size).toBe(0);
  expect([...changedColumns(evaluation([[1, 5]]), evaluation([[2, 5]]))]).toEqual(["q.a"]);
  expect([...changedColumns(evaluation([[1, 5]]), evaluation([]))]).toEqual(["q.a", "q.b"]);
});

it("a block shows the columns it binds and those its text refers to", () => {
  expect(
    shownColumns({
      id: "x",
      title: "q.no",
      query: "q",
      x: "d",
      y: ["v", { column: "w", label: "W" }],
    }),
  ).toEqual(["q.d", "q.v", "q.w"]);
  expect(shownColumns({ query: "q", label_column: "n", items: [{ column: "a" }] })).toEqual([
    "q.n",
    "q.a",
  ]);
  expect(shownColumns({ based_on: ["q"], body: "{{q.a}} of {{r.b}}" })).toEqual(["q.a", "r.b"]);
});

const row = (a: string, b: number, c = "x") => ({ a, b, c });
const kinds = (before: object[], after: object[]) =>
  matchRows(before as never, after as never).map((c) => c.kind);

it("a changed cell is the same row, a new one and one gone are not", () => {
  const [x, y, z] = [row("x", 1), row("y", 2), row("z", 3)];
  expect(kinds([x, y, z], [x, row("y", 5), z])).toEqual(["same", "changed", "same"]);
  expect(kinds([x, z], [row("n", 9, "other"), x, z])).toEqual(["added", "same", "same"]);
  expect(kinds([x, y, z], [x, z])).toEqual(["same", "removed", "same"]);
  // Equal rows stay apart, and none is lost.
  expect(kinds([x, x], [x, x, x])).toEqual(["same", "same", "added"]);
  expect(kinds([], [x])).toEqual(["added"]);
});

it("every row of both results is in what is given once, in the order after", () => {
  const all = [0, 1, 2, 3, 4].map((i) => row(`r${i % 3}`, i % 2, `c${i}`));
  for (let m = 0; m < 32; m++)
    for (let k = 0; k < 32; k++) {
      const [a, b] = [m, k].map((bits) => all.filter((_, i) => bits & (1 << i))) as [
        object[],
        object[],
      ];
      const got = matchRows(a as never, b as never);
      const from = got.flatMap((c) => ("from" in c ? [c.from] : []));
      const to = got.flatMap((c) => ("to" in c ? [c.to] : []));
      expect(from).toEqual(a.map((_, i) => i));
      expect(to).toEqual(b.map((_, i) => i));
    }
});

it("tints what a chart adds up as other for what is in it, not for what went into it or came out", () => {
  const was = [
    ["a", "9"],
    ["b", "8"],
    ["c", "7"],
    ["d", "6"],
  ] as const;
  const of = (after: readonly (readonly [string, string])[]) => {
    const { items, other } = changedRanks(was, after, 2);
    return [[...items], other];
  };
  // A new one pushes `b` into it.
  expect(of([["n", "10"], ...was])).toEqual([["n"], false]);
  // The first is gone and `c` comes out of it.
  expect(of(was.slice(1))).toEqual([[], false]);
  // One in it changed, came, went.
  expect(of([...was.slice(0, 3), ["d", "5"]])).toEqual([["d"], true]);
  expect(of([...was, ["n", "1"]])).toEqual([["n"], true]);
  expect(of(was.slice(0, 3))).toEqual([[], true]);
});
