// Deletions by source on a table whose rows a schema switch filled a constant into, with stored
// derived tables over it, over random histories (06-derived «How they are filled at a schema
// switch»; 09-event-format §4.5, §5.7): rows inserted, corrected, revoked and undone; two fields
// each filled by a switch, by this version or as a release before 0.7.3 did it, which left the
// derived tables as they were; the field made optional again; deletions carried out, cancelled or
// left waiting beside others. After every deletion and what ends it: the log replays and imports to
// the same, and nothing deleted is in any table; and once one took something of a row, each derived
// table is what its rule gives, until another such switch.
//
// The tables are of the kinds whose derived tables are stored; those of a state table are computed
// when read (delete-filled-histories.prop.test.ts has its histories). Fictional data.

import { checkDerived, JudgeError, loadRsql, query, WriteError } from "@fluxvita/saveslot-kernel";
import { fillsNotFollowedForTests } from "@fluxvita/saveslot-kernel/testing";
import { propRuns } from "@fluxvita/saveslot-reference/testing";
import fc from "fast-check";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import {
  AMOUNT,
  type Any,
  B,
  budget,
  confirm,
  ctx,
  draft,
  end,
  holding,
  type Op,
  preview,
  rows,
  s,
  same,
  startOver,
  T,
  text,
  USER,
  useFilledConstants,
  w,
} from "./testing/filled-constants.fixture.ts";
import { notYet } from "./testing/not-yet.fixture.ts";

vi.setConfig({ testTimeout: 1_200_000 });
const SEED = process.env["PROP_SEED"] === undefined ? undefined : Number(process.env["PROP_SEED"]);
fc.configureGlobal({
  interruptAfterTimeLimit: 1_100_000,
  markInterruptAsFailure: true,
  ...(SEED !== undefined ? { seed: SEED } : {}),
  ...(process.env["PROP_PATH"] ? { path: process.env["PROP_PATH"], endOnFailure: true } : {}),
});

useFilledConstants();
beforeAll(async () => {
  await loadRsql();
}, T);
afterEach(() => fillsNotFollowedForTests(false));

const derived = (name: string, sql: string) => ({
  name,
  kind: "derived",
  description: "of the budget",
  rule: { sql, time_dependency: "none" },
  fields: ["k", "n"].map((f) => ({ name: f, description: f })),
});
const RULES = [
  derived("tops", "SELECT owner AS k, max(amount) AS n FROM budget GROUP BY owner"),
  derived(
    "either",
    "SELECT coalesce(owner, note) AS k, count(*) AS n FROM budget GROUP BY coalesce(owner, note)",
  ),
  derived(
    "few",
    "SELECT note AS k, max(owner) AS n FROM budget GROUP BY note HAVING count(owner) < 2",
  ),
];

const step = fc.record({
  how: fc.constantFrom(
    "insert",
    "insert",
    "correct",
    "correct",
    "revoke",
    "undo",
    "fill",
    "fill",
    "loosen",
    "delete",
    "delete",
  ),
  at: fc.nat({ max: 11 }),
  /** Which fields it gives, and which is filled. */
  owner: fc.boolean(),
  note: fc.boolean(),
  /** A switch as a release before 0.7.3 did it. */
  old: fc.boolean(),
  ends: fc.constantFrom(
    "executed" as const,
    "executed" as const,
    "cancelled" as const,
    "later" as const,
  ),
});
type Step = typeof step extends fc.Arbitrary<infer S> ? S : never;
const plain: Step = {
  how: "insert",
  at: 0,
  owner: false,
  note: false,
  old: false,
  ends: "executed",
};
const fill: Step = { ...plain, how: "fill", owner: true, old: true };
/** Run every time, before the random ones. */
const FIXED: readonly (readonly Step[])[] = [
  // The greatest amount of a group whose rows a switch before 0.7.3 filled, deleted.
  [plain, plain, fill, { ...plain, how: "delete", at: 1 }],
  [plain, plain, fill, { ...plain, how: "delete", at: 1, ends: "cancelled" }],
  // The row deleted gave the field itself, and another was filled.
  [plain, { ...plain, owner: true, note: true }, fill, { ...plain, how: "delete", at: 1 }],
  // Both fields filled, one switch after the other; two deletions waiting at once.
  [
    plain,
    { ...plain, note: true },
    { ...plain, owner: true },
    fill,
    { ...fill, owner: false },
    { ...plain, how: "delete", ends: "later" },
    { ...plain, how: "delete", ends: "later" },
  ],
  // What asked for a revoke deleted: it takes nothing of a row, and the table stays behind.
  [plain, plain, fill, { ...plain, how: "revoke" }, { ...plain, how: "delete", at: 2 }],
  // Filled by this version.
  [plain, plain, { ...fill, old: false }, { ...plain, how: "delete" }],
];

const tally: Record<string, number> = {};
const count = (k: string) => {
  tally[k] = (tally[k] ?? 0) + 1;
};
/**
 * Refused by the rules, or not done yet: the step leaves nothing. Anything else is the test's
 * failure, a constant filled in included: it is no reason to refuse.
 */
const refused = (e: unknown) => {
  if (!(e instanceof WriteError || e instanceof JudgeError)) throw e;
  if ((e as Any).code === "internal") {
    const kind = notYet(e);
    if (kind === undefined) throw e;
    count(`not done yet: ${kind}`);
  }
  if ((e as Any).detail?.kind === "schema_const") throw e;
  count("refused");
};

const history = async (kind: "none" | "event", steps: readonly Step[]) => {
  await startOver();
  fillsNotFollowedForTests(false);
  /** Of each field a switch can fill: whether it is required now, and how often it was filled. */
  const is = { owner: false, note: false };
  let fills = 0;
  const table = (filled?: "owner" | "note") => {
    const field = (name: "owner" | "note"): Op =>
      text(
        name,
        is[name]
          ? {
              required: true,
              ...(filled === name ? { backfill: { const: `unset${fills}` } } : {}),
            }
          : {},
      );
    return [budget([AMOUNT, field("owner"), field("note")], kind), ...RULES];
  };
  await draft(table());
  const written: { words: string; marks: string[]; seq: number; gone: boolean }[] = [];
  const rowIds: string[] = [];
  const put = async (op: Op, given: Op = {}, marks: readonly string[] = [], actor = USER) => {
    const words = `word${String(j).padStart(2, "0")}said`;
    const r = await w(words, [{ table: "budget", ...op, ...given }], actor);
    written.push({ words, marks: [words, ...marks], seq: r.seq, gone: false });
    return r.ops[0];
  };
  let j = 0;
  const values = (x: Step, whole: boolean) => {
    const nn = String(j).padStart(2, "0");
    const set: Record<string, string> = {
      ...(whole || (!x.owner && !x.note) ? { amount: `amt${nn}x` } : {}),
      // Some of them in one group with others.
      ...(x.owner ? { owner: x.at % 2 === 0 ? `own${nn}x` : "n1" } : {}),
      ...(x.note ? { note: x.at % 3 === 0 ? `not${nn}x` : "n1" } : {}),
    };
    return { set, marks: Object.values(set).filter((v) => v !== "n1") };
  };
  const live = async (): Promise<Any[]> =>
    ((await query(s.store, ctx(), { table: "budget" } as never)) as Any).rows;
  const waiting: { id: string; of: (typeof written)[number] }[] = [];
  /** A table is behind from a switch before 0.7.3 until the next deletion that takes from a row. */
  let leftBehind = false;
  const right = async () => {
    if (!leftBehind) expect(await checkDerived(s.store, { limitMs: 60_000 })).toBe("right");
    await same();
    expect(await holding(written.filter((x) => x.gone).flatMap((x) => x.marks))).toEqual([]);
  };
  const finish = async (ends: "executed" | "cancelled", d: (typeof waiting)[number]) => {
    let how = ends;
    try {
      await end(how, d.id);
    } catch (e) {
      // One whose cancellation is refused is still pending, and is carried out when it is due.
      if (how === "executed") throw e;
      refused(e);
      await right();
      how = "executed";
      await end(how, d.id);
      count("carried out, its cancellation refused");
    }
    d.of.gone = how === "executed";
    count(how);
    await right();
  };
  const take = async (x: Step) => {
    j++;
    if (x.how === "insert") {
      // A required field is given; `at` in the other branch leaves it for a switch to fill.
      const { set, marks } = values(
        { ...x, owner: x.owner || is.owner, note: x.note || is.note },
        true,
      );
      const o = await put(
        { intent: "insert", set: { ...set, ...(kind === "event" ? { on: "2026-01-02" } : {}) } },
        {},
        marks,
      );
      rowIds.push(o.target.row);
      return;
    }
    if (x.how === "correct" || x.how === "revoke") {
      const now = await live();
      const row = now[x.at % Math.max(1, now.length)];
      if (row === undefined) return;
      const { set, marks } = values(x, false);
      await put(
        { row: row.row, ver: row.ver, intent: x.how, ...(x.how === "correct" ? { set } : {}) },
        {},
        x.how === "correct" ? marks : [],
        x.old ? B : USER,
      );
      return;
    }
    if (x.how === "undo") {
      const of = written[x.at % Math.max(1, written.length)];
      if (of !== undefined) await put({ revert: { undo: of.seq } });
      return;
    }
    if (x.how === "fill" || x.how === "loosen") {
      const field = x.owner ? "owner" : "note";
      if (is[field] === (x.how === "fill")) return;
      is[field] = !is[field];
      fills++;
      fillsNotFollowedForTests(x.old);
      try {
        await draft(table(x.how === "fill" ? field : undefined));
      } catch (e) {
        is[field] = !is[field];
        throw e;
      } finally {
        fillsNotFollowedForTests(false);
      }
      leftBehind ||= x.how === "fill" && x.old;
      count(x.how === "loosen" ? "loosened" : x.old ? "filled as before 0.7.3" : "filled");
      return;
    }
    const alive = written.filter((y) => !y.gone && !waiting.some((d) => d.of === y));
    const of = alive[x.at % Math.max(1, alive.length)];
    if (of === undefined) return;
    const d = await confirm(await preview(of.words), `dc_${j}`);
    // Deleting what asked for a revoke or an undo takes the words alone, and nothing of a row.
    const [listed] = await rows(
      "SELECT body FROM log_content WHERE path = 'positions' ORDER BY seq DESC LIMIT 1",
    );
    const takes = (JSON.parse(listed.body) as { path: string }[]).some(
      (y) => !["idempotency", "task", "text", "summary"].includes(y.path),
    );
    if (leftBehind)
      count(takes ? "deleted where a table was left behind" : "nothing of a row deleted there");
    leftBehind &&= !takes;
    waiting.push({ id: d.deletion.id, of });
    await right();
    if (x.ends !== "later") await finish(x.ends, waiting.pop() as (typeof waiting)[number]);
  };
  for (const x of steps) await take(x).catch(refused);
  for (const [i, d] of waiting.entries()) await finish(i % 2 === 0 ? "executed" : "cancelled", d);
};

it.each(["none", "event"] as const)(
  "over a table of kind %s: the derived tables follow, the log replays, and nothing deleted is left",
  async (kind) => {
    for (const k of Object.keys(tally)) delete tally[k];
    let histories = 0;
    let byFixed: Record<string, number> = {};
    await fc.assert(
      fc.asyncProperty(fc.array(step, { minLength: 4, maxLength: 12 }), async (steps) => {
        await history(kind, steps);
        if (++histories === FIXED.length) byFixed = { ...tally };
      }),
      { numRuns: propRuns(20) + FIXED.length, examples: FIXED.map((x) => [[...x]] as never) },
    );
    // One counterexample run again reaches what it reaches.
    if (process.env["PROP_PATH"]) return;
    expect(byFixed["refused"] ?? 0).toBe(0);
    for (const k of [
      "deleted where a table was left behind",
      "nothing of a row deleted there",
      "filled",
      "executed",
      "cancelled",
    ])
      expect(byFixed[k] ?? 0, `${k}, by the fixed histories`).toBeGreaterThan(0);
  },
);

// Found on a pull request (seed 701269343): of two deletions left waiting, the second is on the row
// the first is carried out on, and its cancellation is not done yet.
it("cancelling a deletion on a row another was carried out on since", async () => {
  for (const k of Object.keys(tally)) delete tally[k];
  await history("event", [
    plain,
    { ...plain, how: "correct" },
    plain,
    plain,
    { ...plain, how: "undo", at: 2, owner: true },
    { ...fill, at: 1, owner: false },
    { ...plain, how: "delete", at: 7, owner: true },
    { ...plain, how: "delete", old: true, ends: "later" },
    { ...plain, how: "delete", at: 3, owner: true, old: true, ends: "cancelled" },
    { ...plain, owner: true, note: true },
    { ...plain, how: "correct", at: 8, note: true, old: true },
    { ...plain, how: "delete", at: 8, ends: "later" },
  ]);
  expect(tally["carried out, its cancellation refused"]).toBe(1);
});
