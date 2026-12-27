// Deletions over a value taken from a conflict, on random histories in a real store, judged without
// a second implementation of the replay: the store is compared with itself (03-data-model/
// 03-deletion.md «Corollaries»). The fixed cases: taken-stretch.test.ts. Fictional data.

import fc from "fast-check";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  amounts,
  cancel,
  close,
  confirm,
  coveredBetween,
  history,
  open,
  overridden,
  type Said,
  type Step,
  sound,
  T,
} from "./testing/taken-stretch.fixture.ts";

beforeAll(open, T);
afterAll(close, T);

const RUNS = Number(process.env["PROP_RUNS"] ?? 25);
const LONG = 1_800_000;

/** The `i`th fifth day of the year, as MM-DD. */
const day = (i: number) => new Date(Date.UTC(2026, 0, 1 + i * 5)).toISOString().slice(5, 10);
const stretch = fc
  .tuple(fc.integer({ min: 1, max: 58 }), fc.integer({ min: 1, max: 58 }))
  .map(([a, b]) => [day(Math.min(a, b)), day(Math.max(a, b) + 1)] as const);
const to = (end: string, open: boolean) => (open ? null : end);

/**
 * A over the year; B over a part of it, and perhaps C; D, said by someone who saw A only, mostly
 * with A's value again: a candidate where B is and a repetition elsewhere; mostly E over a part of
 * what D said, before D is taken; and F, the last thing said. Whether D is in a conflict is built,
 * not left to chance: it always covers B's first day.
 */
const histories = fc
  .record({
    b: stretch,
    c: fc.option(fc.tuple(stretch, fc.constantFrom("2", "3"), fc.boolean()), { freq: 2 }),
    before: fc.integer({ min: 0, max: 20 }),
    dTo: fc.integer({ min: 1, max: 72 }),
    d: fc.constantFrom("1", "1", "1", "3"),
    // Null: a revoke of those days.
    e: fc.option(
      fc.tuple(stretch, fc.constantFrom("2", "3", "4", null), fc.boolean(), fc.boolean()),
      { freq: 4 },
    ),
    f: fc.tuple(stretch, fc.constantFrom("1", "5"), fc.boolean()),
    // One in three is built so that B alone states the line and E crosses it: with B deleted, the
    // value taken covers what E said before it.
    // One in three so that D is a candidate on two parts that lie apart, B's and C's, and repeats
    // A between and after them: how D is cut into items follows which of them are deleted.
    shape: fc.constantFrom("any", "crossing", "apart"),
    gap: fc.integer({ min: 1, max: 8 }),
    past: fc.integer({ min: 1, max: 8 }),
  })
  .map((x): { steps: Step[]; last: Said; shape: string } => {
    const { b, c, before, dTo, d, e, f } = x;
    const { shape, gap, past } = x;
    const line = 20 + gap;
    if (shape === "apart") {
      return {
        shape,
        steps: [
          ["A", null, "1", "01-01"],
          ["B", "A", "2", day(10), day(10 + gap + 1)],
          ["C", "B", "2", day(line + 5), day(line + 5 + past)],
          ["D", "A", "1", day(11), day(line + 6 + past)],
          { take: "D" },
        ],
        last: ["F", "D", f[1], day(line + 25), day(line + 27)],
      };
    }
    if (shape === "crossing") {
      return {
        shape,
        steps: [
          ["A", null, "1", "01-01"],
          ["B", "A", "2", day(line), day(line + 20)],
          ["D", "A", "1", day(line - 12), day(line + 20)],
          ["E", "D", "2", day(line - gap), day(line + past)],
          { take: "D" },
        ],
        // Beyond them all: it states none of their days.
        last: ["F", "E", f[1], day(line + 25), day(line + 27)],
      };
    }
    const index = (x: string) =>
      (Date.parse(`2026-${x}T00:00:00Z`) - Date.UTC(2026, 0, 1)) / 86_400_000 / 5;
    const from = Math.max(1, index(b[0]) - before);
    const steps: Step[] = [
      ["A", null, "1", "01-01"],
      ["B", "A", "2", b[0], b[1]],
    ];
    if (c !== null) steps.push(["C", "B", c[1], c[0][0], to(c[0][1], c[2])]);
    steps.push(["D", "A", d, day(from), day(Math.min(72, index(b[0]) + dTo))]);
    if (e !== null) {
      const [[start, end], value, open, read] = e;
      const saw = read ? "D" : c === null ? "B" : "C";
      const said = ["E", saw, value, start, to(end, open && value !== null)] as const;
      steps.push(read ? said : [...said, "other"]);
    }
    steps.push({ take: "D" });
    const last: Said = ["F", e === null ? "D" : "E", f[1], f[0][0], to(f[0][1], f[2])];
    return { steps, last, shape };
  });
const words = (steps: readonly Step[]) => steps.flatMap((x) => ("take" in x ? [] : [x[0]]));

/** The refusal's reason where this version does not carry a deletion out; anything else throws. */
async function tried<X>(f: () => Promise<X>): Promise<X | undefined> {
  try {
    return await f();
  } catch (e) {
    const x = e as { code?: string; detail?: { reason?: string } };
    if (x.code === "internal" && x.detail?.reason === "not_implemented") return undefined;
    throw e;
  }
}

it(
  "deleting the last thing said, which nothing rests on, gives back what was there before it",
  async () => {
    let done = 0;
    await fc.assert(
      fc.asyncProperty(histories, async ({ steps, last }) => {
        fc.pre(await history(steps));
        const before = await amounts(true);
        await history([...steps, last]);
        const id = await tried(() => confirm("F"));
        if (id === undefined) return;
        done++;
        expect(await amounts(true)).toEqual(before);
        expect(await sound()).toEqual([]);
      }),
      { numRuns: RUNS },
    );
    expect(done).toBeGreaterThan(RUNS / 2);
  },
  LONG,
);

it(
  "a deletion confirmed and cancelled leaves every value and every giver, and its preview lists what a choice covers",
  async () => {
    let done = 0;
    let listed = 0;
    await fc.assert(
      fc.asyncProperty(histories, fc.nat(), async ({ steps, last, shape }, pick) => {
        const all = [...steps, last];
        fc.pre(await history(all));
        const said = words(all);
        const gone = shape === "crossing" ? "B" : (said[pick % said.length] as string);
        const before = await amounts(true);
        const says = await tried(() => overridden(gone));
        if (says === undefined) return;
        const id = await tried(() => confirm(gone));
        if (id === undefined) return;
        done++;
        if (says.length > 0) listed++;
        expect(says).toEqual(await coveredBetween(before, await amounts(true), gone));
        await cancel(id);
        expect(await amounts(true)).toEqual(before);
        expect(await sound()).toEqual([]);
      }),
      { numRuns: RUNS },
    );
    expect(done).toBeGreaterThan(RUNS / 2);
    expect(listed).toBeGreaterThan(0);
    if (process.env["PROP_COUNTS"]) console.log(`cancelled ${done}, with a list ${listed}`);
  },
  LONG,
);

/** Someone's word before the choice, with no end given: it stopped at B's first day, unlisted. */
const older = fc
  .record({
    line: fc.integer({ min: 12, max: 30 }),
    long: fc.integer({ min: 2, max: 10 }),
    e: fc.integer({ min: 1, max: 10 }),
    d: fc.constantFrom("1", "9"),
    from: fc.integer({ min: 0, max: 1 }),
    past: fc.option(fc.integer({ min: 0, max: 12 })),
    c: fc.boolean(),
  })
  .map(({ line, long, e, d, from, past, c }): Step[] => [
    ["A", null, "1", "01-01"],
    ["B", "A", "2", day(line), day(line + long)],
    ["E", "B", "3", day(line - e)],
    ...(c ? ([["C", "E", "1", day(line - 1), day(line)]] as const) : []),
    ["D", "A", d, day(line + from), past === null ? "open" : day(line + long + past)],
    { take: "D" },
  ]);

it(
  "a value chosen stays on every day it was given, whatever was written before the choice",
  async () => {
    let done = 0;
    await fc.assert(
      fc.asyncProperty(older, fc.nat(), async (steps, pick) => {
        fc.pre(await history(steps));
        const others = words(steps).filter((w) => w !== "D");
        const gone = pick % 3 === 0 ? (others[pick % others.length] as string) : "B";
        const before = await amounts(true);
        const chosen = steps.find((x): x is Said => !("take" in x) && x[0] === "D") as Said;
        const id = await tried(() => confirm(gone));
        if (id === undefined) return;
        done++;
        const at = (xs: readonly string[], d: string) =>
          xs.filter((x) => x.slice(0, 5) <= d).at(-1);
        const now = await amounts(true);
        // The days the choice gave, not others that say the same: B is on D's first day.
        const giver = at(before, chosen[3])?.split(" by ")[1];
        const taken = before.filter((x) => x.split(" by ")[1] === giver);
        expect(taken[0]).toContain(`: ${chosen[2]} by `);
        for (const d of new Set([...before, ...now].map((x) => x.slice(0, 5)))) {
          const was = at(before, d);
          if (was === undefined || !taken.includes(was)) continue;
          expect(at(now, d)?.split(" by ")[0]?.split(": ")[1], `${d}, ${gone} deleted`).toBe(
            chosen[2],
          );
        }
        await cancel(id);
        expect(await amounts(true)).toEqual(before);
        expect(await sound()).toEqual([]);
      }),
      { numRuns: RUNS },
    );
    expect(done).toBeGreaterThan(RUNS / 2);
  },
  LONG,
);

it(
  "two deletions give the same values and givers in either order, and one cancelled leaves the other as if alone",
  async () => {
    let done = 0;
    let alone = 0;
    await fc.assert(
      fc.asyncProperty(histories, fc.nat(), fc.nat(), async ({ steps, last, shape }, i, j) => {
        const all = [...steps, last];
        const said = words(all);
        const y = shape === "apart" ? "B" : (said[j % said.length] as string);
        const rest = said.filter((w) => w !== y);
        const x = rest[i % rest.length] as string;
        /** The IDs of `order`'s deletions, confirmed on the history made anew; none if refused. */
        const made = async (order: readonly string[]) => {
          fc.pre(await history(all));
          const ids: string[] = [];
          for (const w of order) {
            const id = await tried(() => confirm(w));
            if (id === undefined) return;
            ids.push(id);
          }
          expect(await sound()).toEqual([]);
          return ids;
        };
        const other = (await made([y, x])) && (await amounts(true));
        const direct = (await made([y])) && (await amounts(true));
        const ids = await made([x, y]);
        if (ids === undefined) return;
        if (other !== undefined) {
          done++;
          expect(await amounts(true)).toEqual(other);
        }
        if (direct === undefined) return;
        if ((await tried(() => cancel(ids[0] as string))) === undefined) return;
        alone++;
        expect(await amounts(true)).toEqual(direct);
        expect(await sound()).toEqual([]);
      }),
      { numRuns: RUNS },
    );
    if (process.env["PROP_COUNTS"]) console.log(`either order ${done}, cancelled ${alone}`);
    expect(done).toBeGreaterThan(RUNS / 3);
    expect(alone).toBeGreaterThan(RUNS / 4);
  },
  LONG,
);
