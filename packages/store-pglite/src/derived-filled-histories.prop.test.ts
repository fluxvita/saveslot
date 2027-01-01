// A stored derived table over a base table that schema switches fill constants into, over whole
// histories (06-derived «How they are filled at a schema switch»; 03-data-model/03-deletion.md
// «Other»): rows made, corrected, undone and revoked; a field made required with a constant, made
// optional again and filled once more; the table rebuilt; requests deleted, the deletion carried out
// or cancelled, at once or after more steps. After every step the derived table is what its rule
// gives of the rows then, worked out here from the rows and not by the rule. After every deletion,
// while it waits and once it has ended, the log replays from empty and imports from its export to the
// same tables, and nothing a request deleted said is in any table once it is carried out. A state
// table's derived table is computed when read, so that none is stored: not here. A rule that fails
// on the data, and tables an earlier release left behind, are delete-behind-derived.test.ts's.
// Fictional data.

import { JudgeError, loadRsql, query, WriteError } from "@fluxvita/saveslot-kernel";
import { propRuns, soaking } from "@fluxvita/saveslot-reference/testing";
import fc from "fast-check";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import {
  type Any,
  budget,
  confirm,
  ctx,
  draft,
  end,
  holding,
  type Op,
  preview,
  s,
  same,
  startOver,
  text,
  useFilledConstants,
  w,
} from "./testing/filled-constants.fixture.ts";

vi.setConfig({ testTimeout: 1_200_000 });
const SEED = process.env["PROP_SEED"] === undefined ? undefined : Number(process.env["PROP_SEED"]);
/** A soak (scripts/soak-props.ts, nightly on main), or a seed given by hand. */
const SEARCH = soaking() || SEED !== undefined;
fc.configureGlobal({
  interruptAfterTimeLimit: 1_100_000,
  markInterruptAsFailure: true,
  ...(SEED !== undefined ? { seed: SEED } : {}),
  ...(process.env["PROP_PATH"] ? { path: process.env["PROP_PATH"], endOnFailure: true } : {}),
});
useFilledConstants();
beforeAll(async () => {
  await loadRsql();
});

const tally: Record<string, number> = {};
const count = (k: string) => {
  tally[k] = (tally[k] ?? 0) + 1;
};
afterAll(() => console.log(`derived tables over filled histories: ${JSON.stringify(tally)}`));

type Field = "owner" | "note";
const CONSTANT = "given";
/** Grouped by `by`, or the table in one row; the greatest of `max`, or the rows counted. */
const RULES: readonly { readonly by?: Field; readonly max?: Field | "amount" }[] = [
  { by: "owner" },
  { by: "owner", max: "amount" },
  { by: "note", max: "owner" },
  { by: "note" },
  { max: "owner" },
];
const derived = ({ by, max }: (typeof RULES)[number]) => ({
  name: "tally",
  kind: "derived",
  description: "a tally",
  rule: {
    sql: `SELECT ${by === undefined ? "" : `${by} AS g, `}${max === undefined ? "count(*)" : `max(${max})`} AS n FROM budget${by === undefined ? "" : ` GROUP BY ${by}`}`,
    time_dependency: "none",
  },
  fields: [...(by === undefined ? [] : ["g"]), "n"].map((name) => ({ name, description: name })),
});

type Step =
  | { readonly how: "insert"; readonly set: readonly Field[] }
  | { readonly how: "correct"; readonly at: number; readonly set: readonly Field[] }
  | { readonly how: "undo"; readonly at: number }
  | { readonly how: "revoke"; readonly at: number }
  | { readonly how: "fill"; readonly field: Field }
  | { readonly how: "loosen"; readonly field: Field }
  | { readonly how: "rebuild" }
  | {
      readonly how: "delete";
      readonly at: readonly number[];
      readonly end: "executed" | "cancelled";
      /** Ended at once, or after the next steps. */
      readonly waits: boolean;
    };
const at = fc.nat({ max: 11 });
const field = fc.constantFrom<Field>("owner", "note");
const set = fc.subarray<Field>(["owner", "note"]);
const step: fc.Arbitrary<Step> = fc.oneof(
  { weight: 3, arbitrary: fc.record({ how: fc.constant("insert" as const), set }) },
  { weight: 3, arbitrary: fc.record({ how: fc.constant("correct" as const), at, set }) },
  {
    weight: 2,
    arbitrary: fc.record({ how: fc.constantFrom("undo" as const, "revoke" as const), at }),
  },
  {
    weight: 3,
    arbitrary: fc.record({ how: fc.constantFrom("fill" as const, "loosen" as const), field }),
  },
  { weight: 1, arbitrary: fc.constant({ how: "rebuild" as const }) },
  {
    weight: 3,
    arbitrary: fc.record({
      how: fc.constant("delete" as const),
      at: fc.uniqueArray(at, { minLength: 1, maxLength: 2 }),
      end: fc.constantFrom("executed" as const, "cancelled" as const),
      waits: fc.boolean(),
    }),
  },
);
interface History {
  readonly kind: "none" | "event";
  readonly rule: number;
  readonly steps: readonly Step[];
}

/**
 * What this version does not do yet, of a deletion or its cancellation: the kinds a history here may
 * come to, each with where the scope names it. Not `schema_const`, which no row here may be refused for,
 * nor `row_changes_unlisted`, a row gone wrong.
 */
const NOT_YET: readonly string[] = [
  // 07-scope-v1 «Deletions refused whole in this version» and «Cancellations in this version»: a row
  // written or decided on after a deletion; one a deletion was carried out on. The soak came to these.
  "ops_after_deletion",
  "executed_deletion_on_row",
  // 07-scope-v1 «Deletions refused whole in this version»; not come to so far.
  // An open item, neither a conflict nor awaiting, would be superseded or refreshed.
  "pending_items_touched",
  // The awaiting item the deletion would open is a revert's or a revoke's proposal.
  "awaiting_not_a_write",
  // Candidates or members would go back to an item an earlier deletion superseded or took them from.
  "items_restored",
  // A write awaiting would be a conflict's candidate in the replay.
  "succeeded_as_conflict",
  // There and in 07-scope-v1 «Cancellations in this version»; not come to so far.
  // A restatement would give an (event, target) an index it did not have.
  "item_numbered_anew",
  // 07-scope-v1 «Cancellations in this version»; not come to so far.
  // The cancellation would open an item of its own for a candidate or a member.
  "cancellation_opens_item",
];
/** Refused by the rules, or not done yet: the request leaves nothing. Anything else is the test's failure. */
const refused = (e: unknown) => {
  if (!(e instanceof WriteError || e instanceof JudgeError)) throw e;
  if ((e as Any).code === "internal") {
    const { reason, kind } = (e as Any).detail ?? {};
    if (reason !== "not_implemented" || !NOT_YET.includes(kind)) throw e;
    count(`not done yet: ${kind}`);
  }
  // A rule never fails on these data, and no switch leaves a derived table to refuse a deletion for.
  expect(JSON.stringify((e as Any).detail ?? {})).not.toMatch(/rule_eval_failed|schema_const/);
  count("a step refused");
};

async function run({ kind, rule, steps }: History): Promise<void> {
  await startOver();
  const { by, max } = RULES[rule] as (typeof RULES)[number];
  /** Of each field: optional, or required, given a constant where it had no value. */
  const required = { owner: false, note: false };
  let more = 0;
  const define = async (filled?: Field) => {
    const own = (f: Field) =>
      text(f, {
        ...(required[f] ? { required: true } : {}),
        ...(f === filled ? { backfill: { const: CONSTANT } } : {}),
      });
    const extra = Array.from({ length: more }, (_, i) => text(`more${i}`));
    await draft([
      budget([text("amount", { required: true }), own("owner"), own("note"), ...extra], kind),
      derived(RULES[rule] as (typeof RULES)[number]),
    ]);
  };
  const said: { words: string; mark: string; seq: number; row: Op; gone: boolean }[] = [];
  const made: { target: Op; ver: string }[] = [];
  const waiting: { id: string; end: "executed" | "cancelled"; of: (typeof said)[number][] }[] = [];
  let k = 0;

  const values = async (table: string): Promise<Any[]> =>
    ((await query(s.store, ctx(), { table, limit: 200 } as never)) as Any).rows.map(
      (r: Any) => r.values,
    );
  /**
   * The derived table is what its rule gives, by this file's own reckoning: a row for each group
   * with rows in it, and none for the table in one row while the table has none (06-derived).
   */
  const right = async (after: string) => {
    const groups = new Map<string | null, string[]>();
    for (const r of await values("budget")) {
      const g = by === undefined ? null : (r[by] ?? null);
      const taken = max === undefined ? "a row" : (r[max] ?? null);
      groups.set(g, [...(groups.get(g) ?? []), ...(taken === null ? [] : [taken])]);
    }
    const due = [...groups].map(([g, of]) => ({
      ...(by === undefined ? {} : { g }),
      n: max === undefined ? String(of.length) : (of.sort().at(-1) ?? null),
    }));
    const order = (x: readonly Any[]) => x.map((r) => JSON.stringify(r)).sort();
    expect(order(await values("tally")), `the derived table after ${after}`).toEqual(order(due));
  };
  const say = async (op: Op, given: readonly Field[]) => {
    const words = `word${String(++k).padStart(2, "0")}said`;
    // Of a few values, so that rows share a group; what tells a request is its amount.
    const amount = `amount${String(k).padStart(2, "0")}`;
    const r = await w(words, [
      {
        table: "budget",
        ...op,
        ...(op["revert"] !== undefined || op["intent"] === "revoke"
          ? {}
          : {
              set: {
                amount,
                ...Object.fromEntries(given.map((f) => [f, `${f}${k % 3}`])),
                ...(kind === "event" && op["intent"] === "insert" ? { on: "2026-04-02" } : {}),
              },
            }),
      },
    ]);
    said.push({ words, mark: amount, seq: r.seq, row: r.ops[0].target, gone: false });
    return r.ops[0];
  };
  const finish = async () => {
    const d = waiting.pop();
    if (d === undefined) return;
    let how = d.end;
    try {
      await end(how, d.id);
    } catch (e) {
      // One whose cancellation is refused is still pending, and is carried out when it is due.
      if (how === "executed") throw e;
      refused(e);
      await right("a cancellation refused");
      how = "executed";
      await end(how, d.id);
      count("carried out, its cancellation refused");
    }
    count(`a deletion ${how}`);
    if (how === "executed")
      expect(await holding(d.of.flatMap((x) => [x.words, x.mark]))).toEqual([]);
    else for (const x of d.of) x.gone = false;
    await right(`a deletion ${how}`);
    await same();
  };
  const take = async (x: Step) => {
    if (x.how === "insert") {
      // A required field has to be given.
      const o = await say({ intent: "insert" }, [
        ...new Set([...x.set, ...(["owner", "note"] as const).filter((f) => required[f])]),
      ]);
      made.push({ target: o.target, ver: o.ver });
    } else if (x.how === "correct" || x.how === "revoke") {
      const row = made[x.at % Math.max(1, made.length)];
      if (row === undefined) return;
      const now = (
        (await query(s.store, ctx(), { table: "budget", ...row.target } as never)) as Any
      ).rows[0]?.ver;
      const o = await say(
        { ...row.target, ver: now ?? row.ver, intent: x.how },
        x.how === "correct" ? x.set : [],
      );
      row.ver = o.ver ?? row.ver;
    } else if (x.how === "undo") {
      const of = said[x.at % Math.max(1, said.length)];
      if (of === undefined || of.gone) return;
      await say({ ...of.row, revert: { undo: of.seq } }, []);
    } else if (x.how === "delete") {
      const of = [...new Set(x.at.map((i) => said[i % Math.max(1, said.length)]))].filter(
        (y) => y !== undefined && !y.gone,
      ) as (typeof said)[number][];
      if (of.length === 0 || waiting.length > 0) return;
      const d = await confirm(await preview(...of.map((y) => y.words)), `dc_${++k}`);
      for (const y of of) y.gone = true;
      waiting.push({ id: d.deletion.id, end: x.end, of });
      count("a deletion confirmed");
      if (required.owner || required.note) count("a deletion after a constant was filled in");
      await right("a deletion confirmed");
      // One ended at once is replayed once it has ended; in a soak, while it waits too.
      if (x.waits || SEARCH) await same();
      if (!x.waits) await finish();
      return;
    } else {
      // A switch is refused beside a deletion that waits.
      await finish();
      if (x.how === "rebuild") more++;
      else {
        if (required[x.field] === (x.how === "fill")) return;
        required[x.field] = x.how === "fill";
      }
      const reads = x.how === "fill" && (x.field === by || x.field === max);
      const lacking =
        x.how === "fill" && (await values("budget")).some((r) => (r[x.field] ?? null) === null);
      await define(x.how === "fill" ? x.field : undefined);
      count(x.how);
      if (reads && lacking) count("a field the rule reads filled with a constant");
    }
    await right(x.how);
  };

  await define();
  for (const x of steps) await take(x).catch(refused);
  await finish();
  await same();
}

/**
 * What every run reaches: each rule, the filled field read by it or not, on one kind of table or the
 * other in turn; in a search, on both.
 */
const insert = (...given: Field[]): Step => ({ how: "insert", set: given });
const FIXED: readonly History[] = [
  // The only row deleted, then another made: the table in one row has none in between.
  {
    kind: "none",
    rule: 4,
    steps: [
      insert(),
      { how: "delete", at: [0], end: "executed", waits: false },
      insert(),
      { how: "fill", field: "owner" },
      { how: "loosen", field: "owner" },
    ],
  },
  ...RULES.flatMap((_, rule) =>
    (["none", "event"] as const)
      .filter((_, i) => SEARCH || i === rule % 2)
      .map((kind) => ({
        kind,
        rule,
        steps: [
          insert("owner", "note"),
          insert("note"),
          insert(),
          { how: "fill", field: "owner" },
          { how: "delete", at: [0], end: "cancelled", waits: false },
          { how: "fill", field: "note" },
          // The one that gave the values, and one the switches filled.
          { how: "delete", at: [0, 1], end: "executed", waits: false },
          { how: "loosen", field: "owner" },
          { how: "correct", at: 2, set: ["note"] },
          insert("note"),
          { how: "fill", field: "owner" },
          { how: "delete", at: [3], end: "executed", waits: true },
          { how: "rebuild" as const },
        ] satisfies readonly Step[],
      })),
  ),
];

/** Each is reached by the fixed histories, every run. */
const REACHED = [
  "fill",
  "loosen",
  "rebuild",
  "a field the rule reads filled with a constant",
  "a deletion after a constant was filled in",
  "a deletion executed",
  "a deletion cancelled",
];

it.each(FIXED.map((h, i) => [i + 1, h.kind, h.rule + 1, h] as const))(
  "a stored derived table is what its rule gives after every step of fixed history %i (%s, rule %i)",
  async (_i, _kind, _rule, h) => {
    await run(h);
  },
);
it("the fixed histories reach what they are for", () => {
  for (const k of REACHED) expect([k, tally[k] ?? 0]).not.toEqual([k, 0]);
  // None of the steps of these is refused: they would then reach less than they say.
  expect(tally["a step refused"] ?? 0).toBe(0);
});

// Found by the soak (seeds 278777585 and -1011053763): each comes to what this version does not do yet.
const COMES_TO: readonly (readonly [string, readonly string[], History])[] = [
  [
    "cancelling a deletion whose row was revoked since",
    ["not done yet: ops_after_deletion", "carried out, its cancellation refused"],
    {
      kind: "none",
      rule: 0,
      steps: [
        insert(),
        { how: "correct", at: 0, set: [] },
        { how: "rebuild" },
        { how: "delete", at: [0], end: "cancelled", waits: true },
        { how: "revoke", at: 0 },
        insert(),
        { how: "fill", field: "owner" },
      ],
    },
  ],
  [
    "deleting a second request on a row a deletion was carried out on",
    ["not done yet: executed_deletion_on_row"],
    {
      kind: "none",
      rule: 0,
      steps: [
        insert(),
        { how: "correct", at: 0, set: [] },
        insert(),
        { how: "fill", field: "owner" },
        { how: "undo", at: 0 },
        { how: "undo", at: 0 },
        { how: "delete", at: [0], end: "executed", waits: false },
        { how: "delete", at: [4], end: "executed", waits: false },
      ],
    },
  ],
];
it.each(COMES_TO)(
  "a stored derived table is what its rule gives after every step: %s",
  async (_name, to, h) => {
    const before = { ...tally };
    await run(h);
    for (const k of to) expect([k, (tally[k] ?? 0) - (before[k] ?? 0)]).toEqual([k, 1]);
  },
);

// On a pull request the fixed histories are the guard.
it.runIf(SEARCH)(
  "a stored derived table is what its rule gives after every step of a random history",
  async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.record({
          kind: fc.constantFrom("none" as const, "event" as const),
          rule: fc.nat({ max: RULES.length - 1 }),
          steps: fc.array(step, { minLength: 6, maxLength: 14 }),
        }),
        run,
      ),
      { numRuns: propRuns(40) },
    );
  },
);
