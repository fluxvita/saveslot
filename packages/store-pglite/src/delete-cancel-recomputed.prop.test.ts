// After a cancellation, what every open item of the row shows is worked out on the state after it
// (03-deletion «Cancelling a deletion and the grace period»; 09-event-format «item.refreshed»
// `entries_restored`): the items put back, and those open all along, whichever deletion or
// cancellation gave their entries before. Histories with writes that end at the next change, whose
// interval moves with what is deleted, on one, two or three fields, apart or in one unit.
//
// - With every deletion cancelled, the items and all they show are those before the first.
// - With some left, they are those of the same history where only these were confirmed and the
//   items then worked out again (by a deletion of a write far away, confirmed and cancelled): a
//   confirmation alone does not give what it changes again.
// - No deletion left lists an entry an open item uses; the log replays the same from empty.
//
// Fictional data.

import { propRuns } from "@fluxvita/saveslot-reference/testing";
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CancelSuccessor } from "./testing/cancel-successor.fixture.ts";
import { openReusable } from "./testing/reusable-store.fixture.ts";

vi.setConfig({ testTimeout: 1_200_000 });
fc.configureGlobal({ interruptAfterTimeLimit: 1_100_000, markInterruptAsFailure: true });

const RUNS = propRuns(40);
const SEED =
  process.env["PROP_SEED"] !== undefined
    ? Number(process.env["PROP_SEED"])
    : process.env["PROP_COVERAGE"] === undefined
      ? 20261230
      : undefined;

let h: CancelSuccessor;
beforeAll(async () => {
  h = new CancelSuccessor(
    await openReusable("saveslot-cancel-recomputed-"),
    await openReusable("saveslot-cancel-recomputed-scratch-"),
  );
}, 120_000);
afterAll(async () => {
  h?.close();
  await h?.s.close();
  await h?.scratch.close();
}, 120_000);

type End = number | "next_change" | "open";
/** The first inserts the entity; `seen`: the write whose version it was made at (default: the last). */
interface Write {
  readonly set: Readonly<Record<string, string>>;
  readonly from: number;
  readonly to: End;
  readonly seen?: number;
  /** The interval cites words of its own, `dates of w<i>`. */
  readonly dates?: boolean;
}
interface History {
  readonly fields: readonly string[];
  readonly together?: readonly string[];
  readonly writes: readonly Write[];
}

const day = (n: number) => new Date(Date.UTC(2025, 1, 1 + n)).toISOString().slice(0, 10);

/** Makes the history; false when one of its writes is refused. */
async function make({ writes, ...table }: History): Promise<boolean> {
  await h.reset(table);
  let entity: string | undefined;
  const versions: string[] = [];
  const all: readonly Write[] = [
    ...writes,
    // Far from the others: what is deleted to have the items worked out again.
    { set: { [table.fields[0] as string]: "far" }, from: 700, to: 701 },
  ];
  for (const [i, w] of all.entries()) {
    const names = Object.keys(w.set);
    const r = await h
      .write(
        {
          intent: entity === undefined ? "insert" : "update",
          ...(entity !== undefined
            ? { entity, ver: versions[w.seen ?? i - 1], acknowledge: undefined }
            : {}),
          valid_from: day(w.from),
          valid_to: typeof w.to === "number" ? day(w.to) : w.to,
          set: w.set,
        },
        w.dates === true ? [`w${i}`, `dates of w${i}`] : [`w${i}`],
        w.dates === true
          ? { ...Object.fromEntries(names.map((f) => [f, [0]])), valid: [1] }
          : undefined,
      )
      .catch((e) => {
        if ((e as { detail?: object }).detail === undefined) throw e;
        return undefined;
      });
    if (r === undefined) return false;
    entity ??= r.ops[0].target.entity;
    versions.push(r.ops[0].ver ?? (versions.at(-1) as string));
  }
  return true;
}

const plain = async () =>
  Object.fromEntries(
    [...(await h.contents())].map(([item, entries]) => [
      item,
      Object.fromEntries(
        [...entries].map(([path, { body }]) => {
          const b = JSON.parse(body as string);
          if (Array.isArray(b?.deps)) b.deps = b.deps.map((d: unknown) => JSON.stringify(d)).sort();
          return [path, b];
        }),
      ),
    ]),
  );
const listed = async () =>
  [...(await h.contents())].flatMap(([item, entries]) =>
    [...entries].filter(([, x]) => x.listed).map(([path]) => `${item}: ${path}`),
  );
const notDone = (e: unknown): string => {
  const d = (e as { detail?: { reason?: string; kind?: string } }).detail;
  if (d?.reason !== "not_implemented") throw e;
  return d.kind ?? "";
};

/** `words`: what each deletion deletes, in order; `order`: those cancelled, in order. */
async function check(
  x: History & { readonly words: readonly string[]; readonly order: readonly number[] },
): Promise<"done" | "write refused" | "deletion refused" | "cancellation refused"> {
  const left = x.words.filter((_, i) => !x.order.includes(i));
  if (!(await make(x))) return "write refused";
  let want = await plain();
  if (left.length > 0) {
    try {
      for (const [i, w] of left.entries()) await h.deleteAll([w], `L${i}`);
      await h.cancel((await h.deleteAll([`w${x.writes.length}`], "again")).id);
    } catch (e) {
      notDone(e);
      return "deletion refused";
    }
    want = await plain();
    await make(x);
  }
  const ids: string[] = [];
  try {
    for (const [i, w] of x.words.entries()) ids.push((await h.deleteAll([w], `D${i}`)).id);
  } catch (e) {
    notDone(e);
    return "deletion refused";
  }
  for (const k of x.order) {
    try {
      await h.cancel(ids[k] as string);
    } catch (e) {
      expect(notDone(e)).toBe("cancellation_opens_item");
      return "cancellation refused";
    }
  }
  expect(await plain()).toEqual(want);
  expect(await listed()).toEqual([]);
  expect(await h.replaysTheSame()).toEqual([]);
  for (const [i, id] of ids.entries()) if (!x.order.includes(i)) await h.carryOut(id);
  expect(await plain()).toEqual(want);
  expect(await h.replaysTheSame()).toEqual([]);
  return "done";
}

describe("an item open all along", () => {
  const next: History = {
    fields: ["note"],
    writes: [
      { set: { note: "0" }, from: 0, to: "open" },
      { set: { note: "1" }, from: 40, to: "open" },
      { set: { note: "2" }, from: 30, to: "next_change" },
      { set: { note: "3" }, from: 10, to: 20 },
      { set: { note: "4" }, from: 11, to: "next_change", seen: 2 },
    ],
  };
  it.each([
    { words: ["w2", "w1"], order: [0] },
    { words: ["w1", "w2"], order: [0] },
    { words: ["w2", "w1"], order: [1, 0] },
    { words: ["w1", "w2"], order: [1, 0] },
    { words: ["w2", "w1"], order: [0, 1] },
  ])("its candidate ends where the state after has it: $words, cancelled $order", async (x) => {
    expect(await check({ ...next, ...x })).toBe("done");
  });

  it.each([{ order: [0] }, { order: [0, 1] }, { order: [1, 0] }])(
    "a candidate given back under another deletion, on a unit of two fields: cancelled $order",
    async ({ order }) => {
      const x: History = {
        fields: ["amount", "place"],
        together: ["amount", "place"],
        writes: [
          { set: { amount: "0", place: "0" }, from: 0, to: "open" },
          { set: { amount: "1" }, from: 26, to: "next_change", dates: true },
          { set: { place: "2" }, from: 5, to: 57 },
          { set: { amount: "3" }, from: 13, to: "next_change", seen: 1 },
        ],
      };
      expect(await check({ ...x, words: ["w3", "w1"], order })).toBe("done");
    },
  );
});

it("one write with candidates in several items: every item the deletion opened is closed", async () => {
  const x: History = {
    fields: ["note", "amount", "place"],
    writes: [
      { set: { note: "0" }, from: 10, to: 58 },
      { set: { amount: "1" }, from: 5, to: 56 },
      { set: { note: "2", amount: "2", place: "2" }, from: 4, to: 42, seen: 0 },
    ],
  };
  expect(await check({ ...x, words: ["w1"], order: [0] })).toBe("done");
  // As one more than the state before: the items the deletion opened were there, one for each unit.
  expect(await make(x)).toBe(true);
  const before = Object.keys(await plain());
  expect(before.length).toBeGreaterThan(1);
  const { id } = await h.deleteAll(["w1"], "D");
  expect(Object.keys(await plain()).filter((n) => n.startsWith("awaiting")).length).toBe(
    before.length,
  );
  await h.cancel(id);
  expect(Object.keys(await plain())).toEqual(before);
});

const sample = fc
  .record({
    table: fc.constantFrom(
      { fields: ["note"] },
      { fields: ["amount", "place"] },
      { fields: ["amount", "place"], together: ["amount", "place"] },
      { fields: ["note", "amount", "place"] },
    ),
    writes: fc.array(
      fc.record({
        fields: fc.nat(6),
        value: fc.constantFrom("1", "2", "3", "4"),
        from: fc.nat(60),
        length: fc.integer({ min: 1, max: 50 }),
        to: fc.constantFrom("day", "next_change", "next_change", "open"),
        behind: fc.constantFrom(0, 0, 1, 2, 3),
        dates: fc.constantFrom(false, false, true),
      }),
      { minLength: 2, maxLength: 5 },
    ),
    deletions: fc.array(fc.nat(), { minLength: 1, maxLength: 3 }),
    cancel: fc.array(fc.nat(), { minLength: 1, maxLength: 3 }),
  })
  .map(({ table, writes, deletions, cancel }) => {
    const made: Write[] = [
      { set: Object.fromEntries(table.fields.map((f) => [f, "0"])), from: 0, to: "open" },
      ...writes.map((w, i): Write => {
        const some = table.fields.filter((_, j) => ((w.fields + 1) >> j) & 1);
        return {
          set: Object.fromEntries((some.length > 0 ? some : table.fields).map((f) => [f, w.value])),
          from: w.from,
          to: w.to === "day" ? w.from + w.length : (w.to as End),
          seen: Math.max(0, i - w.behind),
          dates: w.dates,
        };
      }),
    ];
    const pool = made.flatMap((w, i) =>
      i === 0 ? [] : [`w${i}`, ...(w.dates === true ? [`dates of w${i}`] : [])],
    );
    const words = deletions.flatMap((d) =>
      pool.length === 0 ? [] : pool.splice(d % pool.length, 1),
    );
    const at = words.map((_, i) => i);
    const order = cancel.flatMap((c) => (at.length === 0 ? [] : at.splice(c % at.length, 1)));
    return { ...table, writes: made, words, order };
  });

it("the open items show what the state after the cancellations gives", async () => {
  const seen: Record<string, number> = {};
  await fc.assert(
    fc.asyncProperty(sample, async (x) => {
      const r = await check(x);
      seen[r] = (seen[r] ?? 0) + 1;
    }),
    { numRuns: RUNS, ...(SEED !== undefined ? { seed: SEED } : {}) },
  );
  expect(seen["done"] ?? 0).toBeGreaterThan(RUNS / 4);
}, 1_200_000);
