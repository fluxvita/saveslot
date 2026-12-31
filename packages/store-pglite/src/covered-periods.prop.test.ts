// The periods `log.verify` lists beside what the deletions' previews said, on random histories of
// one field: conflicts settled either way, writes after the choice, one or two deletions, one of
// them perhaps cancelled. Every certain period was foretold; everything foretold that still holds is
// listed, certain or not; and a day given is one a request that is still there stated. Fictional data.

import { WriteError } from "@fluxvita/saveslot-kernel";
import { propRuns } from "@fluxvita/saveslot-reference/testing";
import fc from "fast-check";
import { expect, it } from "vitest";
import { type Any, cancel, restart, useStores } from "./testing/carried-value.fixture.ts";
import { type Entity, entity } from "./testing/covered.fixture.ts";

useStores();

const DAY = (i: number) => `2026-02-${String(i + 1).padStart(2, "0")}`;
const LAST = 14;
const RUNS = propRuns(40);
const step = fc.record({
  amount: fc.integer({ min: 1, max: 3 }),
  from: fc.integer({ min: 0, max: LAST - 1 }),
  // Short, mostly: a long one covers all the history is about.
  length: fc.oneof(
    { weight: 4, arbitrary: fc.integer({ min: 1, max: 3 }) },
    { weight: 1, arbitrary: fc.integer({ min: 4, max: LAST }) },
  ),
  open: fc.oneof(
    { weight: 7, arbitrary: fc.constant(false) },
    { weight: 1, arbitrary: fc.constant(true) },
  ),
  /** How many requests back the `ver` it carries is; 0: the last. */
  behind: fc.integer({ min: 0, max: 3 }),
  settled: fc.constantFrom("take_candidate" as const, "take_previous" as const, null),
});
/**
 * What every history begins with: 1 from the start; 2 on later days; 1 over them, not having seen
 * that; 2 again on days from before the first 2; the choice of the 1. The first 2 deleted, the
 * choice may run over the second one: certain up to a day said since, `between`, inside it.
 */
const conflict = fc
  .record({
    from: fc.integer({ min: 1, max: 3 }),
    again: fc.integer({ min: 0, max: 3 }),
    before: fc.integer({ min: 2, max: 4 }),
    between: fc.option(fc.integer({ min: 1, max: 3 }), { freq: 4 }),
    length: fc.integer({ min: 2, max: 5 }),
    open: fc.boolean(),
  })
  .map((x) => {
    const again = x.from + x.again;
    const first = again + x.before;
    const between = x.between === null ? null : again + Math.min(x.between, x.before - 1);
    return {
      candidate: x.from,
      again,
      between,
      first,
      to: Math.min(LAST, first + x.length),
      open: x.open,
    };
  });
const history = fc.record({
  conflict,
  settling: fc.constantFrom("take_candidate" as const, "take_previous" as const),
  steps: fc.array(step, { maxLength: 2 }),
  after: fc.array(step, { maxLength: 2 }),
  /** Mostly the first 2. */
  first: fc.oneof({ weight: 2, arbitrary: fc.constant(0) }, { weight: 1, arbitrary: fc.nat() }),
  second: fc.option(fc.nat(), { freq: 1 }),
  cancelled: fc.constantFrom("first", "second", null),
});

const refused = async <T>(run: () => Promise<T>): Promise<T | undefined> => {
  try {
    return await run();
  } catch (e) {
    if (e instanceof WriteError || (e as Any)?.code !== undefined) return undefined;
    throw e;
  }
};

async function say(e: Entity, s: Any, open: Any[]) {
  const seen =
    s.behind === 0 || e.requests() === 0 ? undefined : Math.max(1, e.requests() - s.behind);
  const to = s.open ? null : DAY(Math.min(LAST, s.from + s.length));
  const r = await refused(() => e.put(String(s.amount), DAY(s.from), to, seen));
  for (const x of r?.items ?? []) open.push({ id: x.id, settled: s.settled });
}

const inside = (day: string, x: { from: string; to: string | null }) =>
  x.from <= day && (x.to === null || day < x.to);

it("certain periods were foretold, what was foretold and still holds is listed, days are stated", async () => {
  const hit = { certain: 0, perhaps: 0, foretold: 0 };
  await fc.assert(
    fc.asyncProperty(history, async (h) => {
      await restart();
      const e = await entity();
      await e.put("1", DAY(0), null);
      const c = h.conflict;
      await e.put("2", DAY(c.first), c.open ? null : DAY(c.to));
      const d = await e.put("1", DAY(c.candidate), c.open ? null : DAY(c.to), 1);
      await e.put("2", DAY(c.again), DAY(Math.min(LAST, c.first + 1)));
      const open: Any[] = d.items.map((x) => ({ id: x.id, settled: h.settling }));
      for (const s of h.steps) {
        await say(e, s, open);
      }
      for (const x of open) if (x.settled !== null) await refused(() => e.settle(x.id, x.settled));
      if (c.between !== null)
        await refused(() => e.put("1", DAY(c.between as number), DAY((c.between as number) + 1)));
      for (const s of h.after) await say(e, s, open);
      const spoke = [...e.days.keys()].filter((i) => i > 1);
      if (spoke.length === 0) return;
      const one = spoke[h.first % spoke.length] as number;
      const two = h.second === null ? undefined : spoke[h.second % spoke.length];
      const gone = new Map<string, number>();
      const first = await refused(() => e.drop(one));
      if (first !== undefined) gone.set(first, one);
      const second =
        two === undefined || two === one ? undefined : await refused(() => e.drop(two));
      if (second !== undefined) gone.set(second, two as number);
      const back = h.cancelled === "first" ? first : h.cancelled === "second" ? second : undefined;
      if (back !== undefined) {
        const done = await refused(async () => {
          await cancel(back);
          return true;
        });
        if (done) gone.delete(back);
      }

      const listed = await e.listed();
      const foretold = e.foretold.filter((x) => gone.has(x.deletion));
      hit.perhaps += listed.filter((x) => !x.certain).length;
      const days = Array.from({ length: LAST + 3 }, (_, i) => DAY(i));
      for (const p of listed.filter((x) => x.certain)) {
        hit.certain++;
        for (const d of days.filter((x) => inside(x, p.valid)))
          expect(
            e.foretold.some(
              (x) => x.deletion === p.deletion && x.op === p.covered.seq && inside(d, x),
            ),
            `certain and not foretold on ${d}: ${JSON.stringify({ p, foretold: e.foretold })}`,
          ).toBe(true);
      }

      const stated = new Set(
        [...e.days].filter(([i]) => ![...gone.values()].includes(i)).flatMap(([, x]) => x),
      );
      for (const p of listed)
        for (const d of [p.valid.from, p.valid.to])
          if (d !== null) expect(stated, `a day nobody states: ${JSON.stringify(p)}`).toContain(d);

      const cells = await e.rows(
        `SELECT valid_from::text AS "from", valid_to::text AS "to", src_event AS by
         FROM "t_t1_v1__ver" WHERE rec_to IS NULL AND field_id = 'f2'`,
      );
      const items = await e.rows(
        `SELECT s.event_seq AS event, e.op, s.valid_from::text AS "from", s.valid_to::text AS "to", s.reverted
         FROM base_sources s JOIN log_events e ON e.seq = s.event_seq
         WHERE s.n = 0 AND s.field_id = 'f2' AND s.status IN ('applied', 'corroborated')`,
      );
      for (const x of foretold.filter((y) => y.before !== null))
        for (const d of days.filter((y) => inside(y, x))) {
          const reads = cells.some((c) => Number(c.by) === x.by && inside(d, c));
          const stands = items.some((c) => Number(c.op) === x.op && inside(d, c));
          const since = items.some((c) => Number(c.event) > x.by && inside(d, c));
          if (!reads || !stands || since || (await e.at(d)) === x.before) continue;
          hit.foretold++;
          expect(
            listed.some((p) => inside(d, p.valid)),
            `foretold and gone on ${d}: ${JSON.stringify({ x, listed, items })}`,
          ).toBe(true);
        }
    }),
    { numRuns: RUNS },
  );
  // Far below what is usual (of 120 histories 29 certain, 18 not, 81 days foretold): guards against
  // a generator that no longer makes any of these. The fixed cases are in covered-periods.test.ts.
  expect(hit.certain, JSON.stringify(hit)).toBeGreaterThan(0);
  expect(hit.certain + hit.perhaps, JSON.stringify(hit)).toBeGreaterThan(RUNS / 20);
  expect(hit.foretold, JSON.stringify(hit)).toBeGreaterThan(RUNS / 20);
}, 600_000);
