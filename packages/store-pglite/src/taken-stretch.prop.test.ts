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
    e: fc.option(fc.tuple(stretch, fc.constantFrom("2", "3", "4"), fc.boolean(), fc.boolean()), {
      freq: 4,
    }),
    f: fc.tuple(stretch, fc.constantFrom("1", "5"), fc.boolean()),
    // One in three is built so that B alone states the line and E crosses it: with B deleted, the
    // value taken covers what E said before it.
    crossing: fc.oneof(
      { weight: 2, arbitrary: fc.constant(null) },
      {
        weight: 1,
        arbitrary: fc.tuple(fc.integer({ min: 1, max: 8 }), fc.integer({ min: 1, max: 8 })),
      },
    ),
  })
  .map((x): { steps: Step[]; last: Said; crossing: boolean } => {
    const { b, c, before, dTo, d, e, f } = x;
    if (x.crossing !== null) {
      const [gap, past] = x.crossing;
      const line = 20 + gap;
      return {
        crossing: true,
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
    if (e !== null)
      steps.push([
        "E",
        e[3] ? "D" : c === null ? "B" : "C",
        e[1],
        e[0][0],
        to(e[0][1], e[2]),
        ...(e[3] ? [] : (["other"] as const)),
      ]);
    steps.push({ take: "D" });
    const last: Said = ["F", e === null ? "D" : "E", f[1], f[0][0], to(f[0][1], f[2])];
    return { steps, last, crossing: false };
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
      fc.asyncProperty(histories, fc.nat(), async ({ steps, last, crossing }, pick) => {
        const all = [...steps, last];
        fc.pre(await history(all));
        const said = words(all);
        const gone = crossing ? "B" : (said[pick % said.length] as string);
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

it(
  "two deletions give the same values and givers in either order",
  async () => {
    let done = 0;
    await fc.assert(
      fc.asyncProperty(histories, fc.nat(), fc.nat(), async ({ steps, last }, i, j) => {
        const all = [...steps, last];
        const said = words(all);
        const x = said[i % said.length] as string;
        const rest = said.filter((w) => w !== x);
        const y = rest[j % rest.length] as string;
        const after = async (order: readonly string[]) => {
          fc.pre(await history(all));
          for (const w of order) if ((await tried(() => confirm(w))) === undefined) return;
          expect(await sound()).toEqual([]);
          return amounts(true);
        };
        const one = await after([x, y]);
        const other = await after([y, x]);
        if (one === undefined || other === undefined) return;
        done++;
        expect(one).toEqual(other);
      }),
      { numRuns: RUNS },
    );
    expect(done).toBeGreaterThan(RUNS / 3);
  },
  LONG,
);
