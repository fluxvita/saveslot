// K12 after deletions are carried out (03-deletion «The version table when a deletion is executed»; 02-architecture «The test matrix»,
// "墓碑之后从头重放"): random writes on the three kinds of table (inserts, corrections, a stretch of
// a state entity set, a state correction with its default interval, an undo of a correction, a
// revoke of a whole row, a write given by two pieces of evidence) with deletions confirmed and
// cancelled among them, then every pending deletion carried out in a random order. Then:
//
// - the log replayed from an empty storage gives the same tables, the version tables,
//   `erased_stretches` and timeless tables' `last_ver` among them, in one batch and one operation
//   per batch;
// - the same plan carried out in another order (the confirmations as they were, the executions
//   permuted) gives the same version tables and `erased_stretches`.
//
// Each confirmation and cancellation is sent again after every later one and every execution: its
// receipt gives what the first gave, or says what it leaves out (04-contract
// «A deletion's or a cancellation's receipt sent again»).
//
// A deletion or a write this version refuses is skipped, and counted. Fictional names.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  previewDeletion,
  type ReadTx,
  reconcileLog,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { propRuns } from "@fluxvita/saveslot-reference/testing";
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { asGivenSeen, expectAsGiven, expectNoGuard } from "./testing/as-given.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";
import { notToldAlike, unknownRows } from "./testing/sent-again.fixture.ts";

vi.setConfig({ testTimeout: 1_800_000 });

const RUNS = propRuns(20);
const SEED =
  process.env["PROP_SEED"] !== undefined
    ? Number(process.env["PROP_SEED"])
    : process.env["PROP_COVERAGE"] === undefined
      ? 20261205
      : undefined;

const TENANT = `tn_${"7".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;

const LUNCH = {
  name: "lunches",
  kind: "base",
  description: "one row per lunch",
  time: { type: "none" },
  fields: [
    { name: "amount", type: "text", required: true, description: "what it cost" },
    { name: "place", type: "text", description: "where" },
  ],
};
const MEALS = {
  name: "meals",
  kind: "base",
  description: "one row per meal",
  time: { type: "event", field: "date" },
  fields: [
    { name: "date", type: "date", required: true, description: "the day" },
    { name: "kcal", type: "integer", required: true, description: "energy" },
  ],
};
const BUDGET = {
  name: "budget",
  kind: "base",
  description: "the monthly budget over time",
  time: { type: "state", granularity: "date" },
  fields: [{ name: "amount", type: "text", required: true, description: "how much" }],
};
const DAYS = ["2026-10-01", "2026-10-15", "2026-11-01", "2026-11-10", "2026-11-20", "2026-12-01"];

type Step =
  | { readonly kind: "lunch"; readonly amount: number; readonly two: boolean }
  | {
      readonly kind: "lunchFix";
      readonly pick: number;
      readonly amount: number;
      readonly place: boolean;
      readonly two?: boolean;
    }
  /** Undo the latest correction of a lunch (a write-back carrying the value before it). */
  | { readonly kind: "undo"; readonly pick: number }
  | { readonly kind: "meal"; readonly day: number; readonly kcal: number; readonly two: boolean }
  | { readonly kind: "mealFix"; readonly pick: number; readonly kcal: number }
  | { readonly kind: "budget"; readonly day: number; readonly amount: number }
  | {
      readonly kind: "budgetSet";
      readonly pick: number;
      readonly from: number;
      readonly len: number;
      readonly amount: number;
      readonly two?: boolean;
    }
  /** A correction of a state entity with no interval: its default interval rests on others. */
  | { readonly kind: "budgetCorrect"; readonly pick: number; readonly amount: number }
  | { readonly kind: "revoke"; readonly pick: number }
  | { readonly kind: "delete"; readonly picks: readonly number[] }
  /**
   * A lunch, each of its two fields changed since, and a write of both that saw neither change: a
   * candidate in two items. The words of the first change are the third from the latest.
   */
  | { readonly kind: "raced"; readonly amount: number }
  /**
   * A budget changed on part of its days, and two writes that had not seen it, a wide one and one
   * within: of high impact, they await once the change is deleted, its words the fourth from the latest.
   */
  | { readonly kind: "widened"; readonly amount: number }
  /** Cancel a pending deletion. */
  | { readonly kind: "cancel"; readonly pick: number };

/** Few distinct values: the same value written again (corroboration) is met. */
const AMOUNT = fc.integer({ min: 1, max: 4 });
const randomSteps = fc.array(
  fc.oneof(
    {
      weight: 3,
      arbitrary: fc.record({
        kind: fc.constant("lunch" as const),
        amount: AMOUNT,
        two: fc.boolean(),
      }),
    },
    {
      weight: 3,
      arbitrary: fc.record({
        kind: fc.constant("lunchFix" as const),
        pick: fc.nat(1),
        amount: AMOUNT,
        place: fc.boolean(),
        two: fc.boolean(),
      }),
    },
    { weight: 2, arbitrary: fc.record({ kind: fc.constant("undo" as const), pick: fc.nat(1) }) },
    {
      weight: 2,
      arbitrary: fc.record({
        kind: fc.constant("meal" as const),
        day: fc.nat(DAYS.length - 1),
        kcal: AMOUNT,
        two: fc.boolean(),
      }),
    },
    {
      weight: 2,
      arbitrary: fc.record({
        kind: fc.constant("mealFix" as const),
        pick: fc.nat(1),
        kcal: AMOUNT,
      }),
    },
    {
      weight: 2,
      arbitrary: fc.record({
        kind: fc.constant("budget" as const),
        day: fc.nat(1),
        amount: AMOUNT,
      }),
    },
    {
      weight: 3,
      arbitrary: fc.record({
        kind: fc.constant("budgetSet" as const),
        pick: fc.nat(1),
        from: fc.nat(DAYS.length - 1),
        len: fc.nat(2),
        amount: AMOUNT,
        two: fc.boolean(),
      }),
    },
    {
      weight: 2,
      arbitrary: fc.record({
        kind: fc.constant("budgetCorrect" as const),
        pick: fc.nat(1),
        amount: AMOUNT,
      }),
    },
    { weight: 1, arbitrary: fc.record({ kind: fc.constant("revoke" as const), pick: fc.nat(1) }) },
    { weight: 1, arbitrary: fc.record({ kind: fc.constant("raced" as const), amount: AMOUNT }) },
    { weight: 1, arbitrary: fc.record({ kind: fc.constant("widened" as const), amount: AMOUNT }) },
    {
      weight: 6,
      arbitrary: fc.record({
        kind: fc.constant("delete" as const),
        picks: fc.array(fc.nat(3), { minLength: 1, maxLength: 2 }),
      }),
    },
    { weight: 1, arbitrary: fc.record({ kind: fc.constant("cancel" as const), pick: fc.nat(2) }) },
  ),
  { minLength: 5, maxLength: 14 },
);
/**
 * The random steps with five episodes put in, each in one piece and with random values, so that
 * every plan reaches what the guards below count: a lunch corrected and the correction undone, and
 * a lunch whose words are deleted and the deletion cancelled, writes a deletion puts in effect and
 * ones it turns awaiting, each at a random place (counted when taken); a lunch said twice, its two pieces of evidence deleted by two deletions (one row, two
 * stretches), at the end (counted at the end, which a later cancellation could undo). Each
 * episode's row and words are its own, so the steps before it do not reach into it.
 */
const steps = fc
  .tuple(randomSteps, fc.array(fc.nat(), { minLength: 4, maxLength: 4 }), AMOUNT, AMOUNT)
  .map(([plan, places, a, b]) => {
    const episodes: Step[][] = [
      [
        { kind: "lunch", amount: a, two: false },
        { kind: "lunchFix", pick: 0, amount: b + 4, place: false },
        { kind: "undo", pick: 0 },
      ],
      [
        { kind: "lunch", amount: a, two: false },
        { kind: "delete", picks: [0] },
        { kind: "cancel", pick: 0 },
      ],
      [
        { kind: "raced", amount: a },
        { kind: "delete", picks: [2] },
      ],
      [
        { kind: "widened", amount: b },
        { kind: "delete", picks: [3] },
      ],
    ];
    const last: Step[] = [
      { kind: "lunch", amount: b, two: true },
      { kind: "delete", picks: [0] },
      { kind: "delete", picks: [0] },
    ];
    // Each episode goes before the step of the random plan its place names (or at the end), all
    // places taken on the random plan itself: no episode falls inside another.
    const at = episodes.map((_, i) => (places[i] as number) % (plan.length + 1));
    const out: Step[] = [];
    for (let k = 0; k <= plan.length; k++) {
      episodes.forEach((e, i) => {
        if (at[i] === k) out.push(...e);
      });
      const st = plan[k];
      if (st !== undefined) out.push(st);
    }
    return [...out, ...last];
  });
/** The order the pending deletions are carried out in: sorted by these keys. */
const orders = fc.tuple(fc.array(fc.nat(), { maxLength: 8 }), fc.array(fc.nat(), { maxLength: 8 }));

let s: ReusableStore;
let scratch: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let minute = 0;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-11-10T${String(8 + Math.floor(++minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const rows = async (q: string, params: unknown[] = []) =>
  (await s.store.read((tx: ReadTx) => tx.query(q, params as never))).rows as Record<
    string,
    unknown
  >[];

const seen = {
  runs: 0,
  confirmed: 0,
  executed: 0,
  stretches: 0,
  refused: 0,
  twoStretches: 0,
  undone: 0,
  cancelled: 0,
  sentAgain: 0,
  listedAgain: 0,
  unknownAgain: 0,
  putInEffect: 0,
  nowAwaiting: 0,
};

/**
 * A refusal this version gives (not implemented, not found, …): the step is skipped. An internal
 * error is no refusal, but for one that says the case is not implemented: it fails the run.
 */
const refused = (e: unknown): boolean => {
  const x = e as Any;
  if (x?.code === undefined) return false;
  return x.code !== "internal" || x.detail?.reason === "not_implemented";
};

/** The version tables and `erased_stretches`, row IDs by first appearance in the log. */
async function dump(): Promise<unknown> {
  const out: Record<string, string[]> = {};
  const tables = (
    await rows(
      `SELECT tablename AS t FROM pg_tables
       WHERE schemaname = current_schema() AND tablename LIKE 't\\_%\\_\\_ver' ORDER BY 1`,
    )
  ).map((x) => x["t"] as string);
  for (const t of tables) {
    out[t] = (await rows(`SELECT to_jsonb(v)::text AS j FROM "${t}" v ORDER BY 1`)).map(
      (x) => x["j"] as string,
    );
  }
  out["erased_stretches"] = (
    await rows("SELECT to_jsonb(e)::text AS j FROM erased_stretches e ORDER BY 1")
  ).map((x) => x["j"] as string);
  // Timeless tables' `last_ver`, by row.
  const timeless = (
    await rows(
      `SELECT table_name AS t FROM information_schema.columns
       WHERE table_schema = current_schema() AND column_name = 'last_ver'
         AND table_name LIKE 't\\_%' ORDER BY 1`,
    )
  ).map((x) => x["t"] as string);
  for (const t of timeless) {
    out[`${t}.last_ver`] = (
      await rows(`SELECT jsonb_build_array(row_id, last_ver)::text AS j FROM "${t}" ORDER BY 1`)
    ).map((x) => x["j"] as string);
  }
  // Each keyed entity's `last_ver` in the entity key index, as the same definition gives it.
  out["entity_keys.last_ver"] = (
    await rows(
      "SELECT jsonb_build_array(entity_id, last_ver)::text AS j FROM entity_keys ORDER BY 1",
    )
  ).map((x) => x["j"] as string);
  const ids = (
    await rows(
      "SELECT target_row FROM log_events WHERE target_row IS NOT NULL GROUP BY 1 ORDER BY min(seq)",
    )
  ).map((x) => x["target_row"] as string);
  const text = JSON.stringify(out);
  const named = ids.reduce((t, id, i) => t.replaceAll(id, `row${i}`), text);
  // The order of rows within a table changes with the names: sorted again.
  const parsed = JSON.parse(named) as Record<string, string[]>;
  for (const k of Object.keys(parsed)) parsed[k]?.sort();
  return parsed;
}

/** Plays `plan` on a fresh store, carrying out the pending deletions sorted by `order`. */
async function play(plan: readonly Step[], order: readonly number[]): Promise<unknown> {
  await s.reset();
  minute = 0;
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  dir = mkdtempSync(join(tmpdir(), "saveslot-delete-erased-prop-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version: null, timezone: "UTC", tables: [LUNCH, MEALS, BUDGET] },
  });
  let n = 0;
  /** The sources said, by text; the rows of each table with their latest `ver`. */
  const said: string[] = [];
  /** The rows of each table with their latest `ver`, and a lunch's latest correction (its seq). */
  const live: Record<
    "lunches" | "meals" | "budget",
    { row: string; ver: string; fix?: number | undefined }[]
  > = {
    lunches: [],
    meals: [],
    budget: [],
  };
  const pending: string[] = [];
  /** The receipts given, each with its request. */
  const receipts: { readonly first: Any; readonly again: () => Promise<Any> }[] = [];
  const sendAgain = async () => {
    for (const x of receipts) {
      const again = await x.again();
      expect(again.replayed).toBe(true);
      expect(notToldAlike(x.first, again)).toEqual([]);
      const [listed, unknown] = unknownRows(again);
      if (again.now_effective_total > 0) seen.putInEffect++;
      if (again.now_awaiting?.length > 0) seen.nowAwaiting++;
      seen.sentAgain++;
      seen.listedAgain += listed;
      seen.unknownAgain += unknown;
    }
  };
  /** The words a confirmed deletion took. */
  const gone = new Set<string>();
  const say = (two: boolean) => {
    const texts = two ? [`said ${++n}`, `also ${n}`] : [`said ${++n}`];
    return texts;
  };
  const doWrite = async (texts: string[], op: Any): Promise<Any | undefined> => {
    try {
      const r = (await write(s.store, ctx(), {
        sv: 1,
        evidence: texts.map((text) => ({ kind: "user_message", text })),
        ops: [op],
      })) as Any;
      await expectAsGiven(s.store, "after a write");
      said.push(...texts);
      return r;
    } catch (e) {
      expectNoGuard(e);
      if (refused(e)) {
        seen.refused++;
        return undefined;
      }
      throw e;
    }
  };
  /** The `i`-th from the latest: steps close together tend to meet the same row and words. */
  const pickOf = <T>(xs: T[], i: number): T | undefined =>
    xs[xs.length - 1 - (i % Math.max(xs.length, 1))];
  for (const st of plan) {
    if (st.kind === "lunch") {
      const r = await doWrite(say(st.two), {
        intent: "insert",
        table: "lunches",
        set: { amount: String(st.amount) },
      });
      if (r !== undefined) live.lunches.push({ row: r.ops[0].target.row, ver: r.ops[0].ver });
    } else if (st.kind === "lunchFix") {
      const x = pickOf(live.lunches, st.pick);
      if (x === undefined) continue;
      const r = await doWrite(say(st.two ?? false), {
        intent: "correct",
        table: "lunches",
        row: x.row,
        set: st.place ? { place: `p${st.amount}` } : { amount: String(st.amount) },
      });
      if (r?.ops?.[0]?.ver !== undefined) x.ver = r.ops[0].ver;
      if (r !== undefined) x.fix = r.seq;
    } else if (st.kind === "undo") {
      // Among the lunches with a correction to undo; with none, a lunch corrected first, so that
      // an undo step with a lunch present undoes one.
      const x =
        pickOf(
          live.lunches.filter((y) => y.fix !== undefined),
          st.pick,
        ) ?? pickOf(live.lunches, st.pick);
      if (x === undefined) continue;
      if (x.fix === undefined) {
        const c = await doWrite(say(false), {
          intent: "correct",
          table: "lunches",
          row: x.row,
          set: { amount: String(st.pick + 5) },
        });
        if (c === undefined) continue;
        if (c.ops?.[0]?.ver !== undefined) x.ver = c.ops[0].ver;
        x.fix = c.seq;
      }
      const r = await doWrite(say(false), {
        table: "lunches",
        row: x.row,
        ver: x.ver,
        revert: { undo: x.fix },
      });
      if (r?.ops?.[0]?.ver !== undefined) x.ver = r.ops[0].ver;
      if (r !== undefined) {
        x.fix = undefined;
        seen.undone++;
      }
    } else if (st.kind === "meal") {
      const r = await doWrite(say(st.two), {
        intent: "insert",
        table: "meals",
        set: { date: DAYS[st.day], kcal: st.kcal },
      });
      if (r !== undefined) live.meals.push({ row: r.ops[0].target.row, ver: r.ops[0].ver });
    } else if (st.kind === "mealFix") {
      const x = pickOf(live.meals, st.pick);
      if (x === undefined) continue;
      await doWrite(say(false), {
        intent: "correct",
        table: "meals",
        row: x.row,
        set: { kcal: st.kcal },
      });
    } else if (st.kind === "budget") {
      const r = await doWrite(say(false), {
        intent: "insert",
        table: "budget",
        valid_from: DAYS[st.day],
        set: { amount: String(st.amount * 1000) },
      });
      if (r !== undefined) live.budget.push({ row: r.ops[0].target.entity, ver: r.ops[0].ver });
    } else if (st.kind === "budgetSet") {
      const x = pickOf(live.budget, st.pick);
      if (x === undefined) continue;
      const to = st.from + 1 + st.len;
      await doWrite(say(st.two ?? false), {
        intent: "update",
        table: "budget",
        entity: x.row,
        valid_from: DAYS[st.from],
        ...(to < DAYS.length ? { valid_to: DAYS[to] } : {}),
        set: { amount: String(st.amount * 1000) },
      });
    } else if (st.kind === "budgetCorrect") {
      const x = pickOf(live.budget, st.pick);
      if (x === undefined) continue;
      await doWrite(say(false), {
        intent: "correct",
        table: "budget",
        entity: x.row,
        set: { amount: String(st.amount * 1000 + 500) },
      });
    } else if (st.kind === "revoke") {
      const x = pickOf(live.lunches, st.pick);
      if (x === undefined) continue;
      const r = await doWrite(say(false), { intent: "revoke", table: "lunches", row: x.row });
      if (r?.ops?.[0]?.ver !== undefined) x.ver = r.ops[0].ver;
    } else if (st.kind === "raced") {
      const on = (set: Any, more: Any = {}) => ({ table: "lunches", set, ...more });
      const r = await doWrite(
        say(false),
        on({ amount: String(st.amount), place: "p0" }, { intent: "insert" }),
      );
      if (r === undefined) continue;
      const { row } = r.ops[0].target;
      await doWrite(say(false), on({ amount: String(st.amount + 5) }, { intent: "correct", row }));
      await doWrite(say(false), on({ place: "park" }, { intent: "correct", row }));
      await doWrite(
        say(false),
        on(
          { amount: String(st.amount + 9), place: "home" },
          { intent: "update", row, ver: r.ops[0].ver },
        ),
      );
    } else if (st.kind === "widened") {
      const on = (from: number, to: number, amount: number, more: Any) => ({
        table: "budget",
        valid_from: DAYS[from],
        valid_to: DAYS[to],
        set: { amount: String(amount) },
        ...more,
      });
      const r = await doWrite(say(false), on(2, 5, st.amount, { intent: "insert" }));
      if (r === undefined) continue;
      const { entity } = r.ops[0].target;
      const update = { intent: "update", entity };
      const stale = { ...update, ver: r.ops[0].ver };
      await doWrite(say(false), on(2, 4, st.amount + 5, update));
      await doWrite(say(false), on(1, 2, st.amount + 9, update));
      await doWrite(say(false), on(0, 3, st.amount + 9, stale));
      await doWrite(say(false), on(2, 3, st.amount + 9, stale));
    } else if (st.kind === "cancel") {
      const id = pickOf(pending, st.pick);
      if (id === undefined) continue;
      try {
        const again = () =>
          resolve(
            s.store,
            ctx(),
            { id, decision: "cancel" } as never,
            { anchor } as never,
          ) as Promise<Any>;
        receipts.push({ first: await again(), again });
        pending.splice(pending.indexOf(id), 1);
        seen.cancelled++;
        await sendAgain();
      } catch (e) {
        if (refused(e)) {
          seen.refused++;
          continue;
        }
        throw e;
      }
    } else {
      // Words not pending deletion already: those would be refused as not found.
      const open = said.filter((t) => !gone.has(t));
      const texts = [...new Set(st.picks.map((i) => pickOf(open, i)))].filter(
        (t): t is string => t !== undefined,
      );
      if (texts.length === 0) continue;
      try {
        const ids = await Promise.all(
          texts.map(
            async (t) =>
              (
                await rows(
                  `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
                   WHERE c.path = 'text' AND c.body LIKE $1`,
                  [`%${JSON.stringify(t)}%`],
                )
              )[0]?.["source_id"] as string,
          ),
        );
        const { binding } = await previewDeletion(s.store, { sources: ids });
        const handle = `dc_${n}_${pending.length}`;
        const again = () =>
          confirmDeletion(s.store, anchor, ctx(), { binding, handle }) as Promise<Any>;
        const r = await again();
        receipts.push({ first: r, again });
        pending.push(r.deletion.id);
        for (const t of texts) gone.add(t);
        seen.confirmed++;
        await sendAgain();
      } catch (e) {
        if (refused(e)) {
          seen.refused++;
          continue;
        }
        throw e;
      }
    }
  }
  const keyed = pending.map((id, i) => ({ id, k: order[i] ?? 0, i }));
  keyed.sort((a, b) => a.k - b.k || a.i - b.i);
  for (const { id } of keyed) {
    await executeDeletion(s.store, anchor, {
      tenant: TENANT as never,
      id,
      now: ctx().now as never,
    });
    await expectAsGiven(s.store, "after an execution");
    seen.executed++;
    await sendAgain();
  }
  // K12: the log replayed from an empty storage gives the same tables, in one batch and one
  // operation per batch (a replay in batches meets an event before a later batch's tombstone).
  for (const batch of [undefined, 1]) {
    await scratch.reset();
    const r = await reconcileLog({
      live: s.store,
      scratch: scratch.store,
      ...(batch !== undefined ? { batch } : {}),
    });
    expect([batch, r.mismatches]).toEqual([batch, []]);
  }
  const st = await rows("SELECT row_id, count(*)::int AS n FROM erased_stretches GROUP BY row_id");
  seen.stretches += st.length;
  if (st.some((x) => (x["n"] as number) > 1)) seen.twoStretches++;
  return dump();
}

async function run(plan: readonly Step[], [first, second]: readonly [number[], number[]]) {
  seen.runs++;
  const a = await play(plan, first);
  // The second order plays the same plan: counted once.
  const counted = { ...seen };
  const b = await play(plan, second);
  Object.assign(seen, counted);
  expect(b).toEqual(a);
}

beforeAll(async () => {
  s = await openReusable("saveslot-delete-erased-prop-");
  scratch = await openReusable("saveslot-delete-erased-prop-scratch-");
});
afterAll(async () => {
  await s?.close();
  await scratch?.close();
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
});

describe("deletions carried out: K12 and the order of execution", () => {
  it("replays the same, and any order of execution gives the same version tables and stretches", async () => {
    // Fixed: two deletions listing one block (a value on two pieces of evidence), in both orders;
    // a state entity's stretch set and its words deleted along with an earlier insert's.
    await run(
      [
        { kind: "lunch", amount: 1, two: true },
        { kind: "delete", picks: [0] },
        { kind: "delete", picks: [1] },
      ],
      [
        [0, 1],
        [1, 0],
      ],
    );
    await run(
      [
        { kind: "budget", day: 0, amount: 5 },
        { kind: "budgetSet", pick: 0, from: 3, len: 0, amount: 4 },
        { kind: "lunch", amount: 2, two: false },
        { kind: "lunchFix", pick: 0, amount: 3, place: false },
        { kind: "delete", picks: [2] },
        { kind: "delete", picks: [0] },
      ],
      [
        [0, 1],
        [1, 0],
      ],
    );
    // A counterexample (seed 3): a state entity inserted, one stretch of it set, the stretch's
    // words deleted, then the insert's, then the entity inserted again: in a replay the first
    // confirmation met the insert's blocks already cleared by the second's tombstone.
    await run(
      [
        { kind: "budget", day: 0, amount: 1 },
        { kind: "budgetSet", pick: 0, from: 0, len: 0, amount: 2 },
        { kind: "delete", picks: [0] },
        { kind: "delete", picks: [0] },
        { kind: "budget", day: 0, amount: 1 },
      ],
      [
        [0, 1],
        [1, 0],
      ],
    );
    // The shapes the replay rule is about, each fixed (03-deletion «The version table when a deletion is executed», "replay"):
    // an interval block cleared alone (a state update a later correction's default interval rests
    // on, its words deleted);
    await run(
      [
        { kind: "budget", day: 0, amount: 5 },
        { kind: "budgetSet", pick: 0, from: 3, len: 2, amount: 4 },
        { kind: "budgetCorrect", pick: 0, amount: 4 },
        { kind: "delete", picks: [1] },
      ],
      [[0], [0]],
    );
    // a write-back whose own blocks are cleared (an undo carrying the insert's value, the insert's
    // words deleted);
    await run(
      [
        { kind: "lunch", amount: 1, two: false },
        { kind: "lunchFix", pick: 0, amount: 3, place: false },
        { kind: "undo", pick: 0 },
        { kind: "delete", picks: [2] },
      ],
      [[0], [0]],
    );
    // a later deletion listing only the earlier one's blocks and its restatement (the insert's two
    // pieces of evidence deleted apart, an undo carrying its value);
    await run(
      [
        { kind: "lunch", amount: 1, two: true },
        { kind: "lunchFix", pick: 0, amount: 3, place: false },
        { kind: "undo", pick: 0 },
        { kind: "delete", picks: [3] },
        { kind: "delete", picks: [2] },
      ],
      [
        [0, 1],
        [1, 0],
      ],
    );
    // an earlier deletion's restatement cleared by the later one's tombstone (a correction back to
    // the first value, the middle one's two pieces of evidence deleted apart).
    await run(
      [
        { kind: "lunch", amount: 1, two: false },
        { kind: "lunchFix", pick: 0, amount: 2, place: false, two: true },
        { kind: "lunchFix", pick: 0, amount: 1, place: false },
        { kind: "delete", picks: [2] },
        { kind: "delete", picks: [1] },
      ],
      [
        [0, 1],
        [1, 0],
      ],
    );
    // The guards below count the generated runs only.
    for (const k of Object.keys(seen) as (keyof typeof seen)[]) seen[k] = 0;
    await fc.assert(
      fc.asyncProperty(steps, orders, (plan, o) => run(plan, o)),
      {
        numRuns: RUNS,
        ...(SEED !== undefined ? { seed: SEED } : {}),
        ...(process.env["PROP_PATH"] ? { path: process.env["PROP_PATH"], endOnFailure: true } : {}),
      },
    );
    // Not degenerate as a whole: deletions are carried out, stretches recorded. Every plan holds
    // the three episodes, so these hold on every seed unless the episodes are refused: each run
    // has a row with two stretches, an undo taken and a cancellation taken.
    expect(seen.executed).toBeGreaterThan(RUNS / 2);
    expect(seen.stretches).toBeGreaterThan(RUNS / 2);
    expect(seen.twoStretches).toBe(RUNS);
    expect(seen.undone).toBeGreaterThanOrEqual(RUNS);
    expect(seen.cancelled).toBeGreaterThanOrEqual(RUNS);
    // Receipts are sent again, and most of what they list is still told.
    expect(seen.sentAgain).toBeGreaterThan(RUNS * 4);
    expect(seen.unknownAgain).toBeLessThan(seen.listedAgain / 10);
    // With writes a deletion put in effect, and ones it turned awaiting.
    expect(seen.putInEffect).toBeGreaterThanOrEqual(RUNS);
    expect(seen.nowAwaiting).toBeGreaterThanOrEqual(RUNS);
  });
});

// Last in the file, after every case: the comparison of the rows as the log last gave them with
// storage ran on rows, not on none (a check of zero rows passes as well). The floor is about a
// quarter of what the default seed compares, for other seeds and run counts.
it("the rows as given were compared with storage on enough rows", () => {
  expect(asGivenSeen.rows).toBeGreaterThanOrEqual(200);
  // Rows pending deletions touch whose replay answers, held to the reading as given.
  expect(asGivenSeen.replayed).toBeGreaterThan(0);
});
