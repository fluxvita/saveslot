// Writes and decisions on a row a deletion or its cancellation gave a conflict item's candidates
// again (09-event-format «item.refreshed», its `candidates/<k>`; 03-deletion
// «Cancelling a deletion and the grace period»; #1527). Two histories, through the operations:
//
// - A, a row without time: two candidates in one conflict, the words of one deleted, the deletion
//   cancelled (the candidate is put back, given again);
// - B, a state table: a candidate whose interval ends where another write starts, that write's
//   words deleted (the candidate is given again with its new end).
//
// Each in the grace period, after the deletion is carried out and after it is cancelled: a write to
// another field, one to the field in conflict, the three decisions and a revoke of the whole, each
// from a storage of its own; then one more write. Then the same for an item the deletion itself
// opens, for a candidate that loses one field of its group, and for an item on existence.
// Fictional data.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  cancelDeletion,
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  pending,
  previewDeletion,
  query,
  type ReadTx,
  reconcileLog,
  resolve as resolve$,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { registerActors } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expectAsGiven } from "./testing/as-given.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 240_000;
const TENANT = `tn_${"7".repeat(26)}`;
const U = `u_${"1".repeat(26)}`;
const O = `ci_${"2".repeat(26)}`;
const TABLES = [
  {
    name: "lunches",
    kind: "base",
    description: "one row per lunch",
    time: { type: "none" },
    fields: [
      { name: "amount", type: "text", required: true, description: "what it cost" },
      { name: "place", type: "text", description: "where" },
    ],
  },
  {
    name: "budgets",
    kind: "base",
    description: "a budget over time",
    time: { type: "state", granularity: "date" },
    fields: [
      { name: "amount", type: "text", required: true, description: "how much" },
      { name: "place", type: "text", description: "where it is spent" },
    ],
  },
  {
    name: "trips",
    kind: "base",
    description: "a price and what it is for, changed together",
    time: { type: "none" },
    fields: [
      { name: "amount", type: "text", required: true, description: "what it cost" },
      { name: "place", type: "text", description: "where to" },
      { name: "note", type: "text", description: "anything else" },
    ],
    together: [["amount", "place"]],
  },
  {
    name: "plans",
    kind: "base",
    description: "the same over time",
    time: { type: "state", granularity: "date" },
    fields: [
      { name: "amount", type: "text", required: true, description: "what it cost" },
      { name: "place", type: "text", description: "where to" },
      { name: "note", type: "text", description: "anything else" },
    ],
    together: [["amount", "place"]],
  },
];

let s: ReusableStore;
let scratch: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let minute = 0;
let n = 0;
const now = () =>
  new Date(Date.parse("2026-11-10T08:00:00.000Z") + ++minute * 60_000).toISOString();
const ctx = (actor = U) =>
  createOpsContext({
    tenant: TENANT,
    actor,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: now(),
    confirmation: null,
  });
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
type Op = Record<string, unknown>;
const w = (op: Op, text: string, actor = U): Promise<Any> =>
  write(s.store, ctx(actor), { sv: 1, evidence: [{ kind: "user_message", text }], ops: [op] });
const rows = async (q: string, params: unknown[] = []) =>
  (await s.store.read((tx: ReadTx) => tx.query(q, params as never))).rows as Record<
    string,
    unknown
  >[];

/** The row or entity written: how a request names it, and where its values are read. */
interface Target {
  readonly table: "lunches" | "budgets";
  readonly by: { readonly row: string } | { readonly entity: string };
  /** The words whose deletion gives a candidate again. */
  readonly words: string;
}
const DAYS = ["2026-10-15", "2026-11-03", "2026-11-07", "2026-11-20"];

/** A: 45; 35 seen it; 30 and 25 each having seen 45 only: two candidates in one item. */
async function lunch(): Promise<Target> {
  const a = await w(
    { intent: "insert", table: "lunches", set: { amount: "45", place: "home" } },
    "lunch was 45",
  );
  const row = a.ops[0].target.row as string;
  const correct = (amount: string, actor = U) =>
    w(
      { intent: "correct", table: "lunches", row, ver: a.ops[0].ver, set: { amount } },
      `it was ${amount}`,
      actor,
    );
  await correct("35");
  await correct("30", O);
  await correct("25", O);
  return { table: "lunches", by: { row }, words: "it was 30" };
}

/**
 * B: 5 from 10-01; 4 from 11-10; 6 over [11-02, 11-06); 3 from 11-02 to the next change, having
 * seen the first two only: a candidate over [11-02, 11-10), its end the 4's start.
 */
async function budget(): Promise<Target> {
  const a = await w(
    { intent: "insert", table: "budgets", valid_from: "2026-10-01", set: { amount: "5" } },
    "5 from october",
  );
  const entity = a.ops[0].target.entity as string;
  const update = (
    ver: string,
    from: string,
    to: string | undefined,
    amount: string,
    text: string,
  ) =>
    w(
      {
        intent: "update",
        table: "budgets",
        entity,
        ver,
        valid_from: from,
        ...(to !== undefined ? { valid_to: to } : {}),
        set: { amount },
      },
      text,
    );
  const b = await update(a.ops[0].ver, "2026-11-10", undefined, "4", "4 from the tenth");
  await update(b.ops[0].ver, "2026-11-02", "2026-11-06", "6", "6 for a few days");
  await update(b.ops[0].ver, "2026-11-02", undefined, "3", "3 from the second");
  return { table: "budgets", by: { entity }, words: "4 from the tenth" };
}

const readAt = async (t: Target, valid_at?: string): Promise<Any> => {
  const r = await query(s.store, ctx(), {
    table: t.table,
    ...(valid_at !== undefined ? { valid_at } : {}),
  } as never);
  return (r.rows as Any[]).find((x) =>
    "row" in t.by ? x.row === t.by.row : x.entity === t.by.entity,
  );
};
const current = (t: Target) => readAt(t, t.table === "budgets" ? DAYS[0] : undefined);
/** The amount shown: of the row, or on each of `DAYS`. */
const shown = async (t: Target): Promise<(string | undefined)[]> => {
  if (t.table === "lunches") return [(await readAt(t))?.values.amount];
  const out: (string | undefined)[] = [];
  for (const d of DAYS) out.push((await readAt(t, d))?.values.amount);
  return out;
};

const deleteWords = async (...texts: string[]): Promise<Any> => {
  const sources: string[] = [];
  for (const text of texts)
    sources.push(
      (
        await rows(
          `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
           WHERE c.path = 'text' AND c.body LIKE $1`,
          [`%${JSON.stringify(text)}%`],
        )
      )[0]?.["source_id"] as string,
    );
  const { binding } = await previewDeletion(s.store, { sources });
  return confirmDeletion(s.store, anchor, ctx(), { binding, handle: `dc_${++n}` });
};
const execute = (id: string) =>
  executeDeletion(s.store, anchor, { tenant: TENANT as never, id, now: now() });

type When = "in the grace period" | "carried out" | "cancelled";
async function deletionTo(t: Target, when: When, words = t.words) {
  const id = (await deleteWords(words)).deletion.id as string;
  if (when === "carried out") await execute(id);
  if (when === "cancelled")
    await cancelDeletion(s.store, anchor, ctx(), {
      id,
      request: { content: JSON.stringify({ id, decision: "cancel" }) },
    });
}

const update = async (t: Target, set: Op): Promise<string> => {
  const r = await w(
    {
      intent: "update",
      table: t.table,
      ...t.by,
      ver: (await current(t)).ver,
      ...(t.table === "budgets" ? { valid_from: "2026-11-02", valid_to: "2026-11-06" } : {}),
      set,
    },
    `words ${++n}`,
  );
  const f = Object.values(r.ops[0].fields as Record<string, Any>)[0];
  return [f]
    .flat()
    .map((x: Any) => x.result as string)
    .join(",");
};
const conflict = async (): Promise<Any> => {
  const id = (
    await rows("SELECT id FROM pending_items WHERE state = 'open' AND type = 'conflict'")
  )[0]?.["id"] as string;
  return pending(s.store, ctx(), { id });
};
const decide = async (decision: string, candidate?: number): Promise<string> => {
  const item = await conflict();
  const r = await resolve$(s.store, ctx(), {
    id: item.id,
    item_ver: item.item_ver,
    decision,
    ...(candidate !== undefined ? { candidate } : {}),
  } as never);
  return (r as Any).status;
};
const code = async (f: () => Promise<unknown>): Promise<string> => {
  try {
    await f();
    return "taken";
  } catch (e) {
    const x = e as Any;
    return `${x.code} ${x.detail?.reason}${x.detail?.kind === undefined ? "" : ` ${x.detail.kind}`}`;
  }
};

async function fresh() {
  await s.reset();
  rmSync(dir, { recursive: true, force: true });
  dir = mkdtempSync(join(tmpdir(), "saveslot-regiven-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await registerActors(s.store, [O]);
  await schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version: null, timezone: "UTC", tables: TABLES },
  });
}
/** The log replayed into an empty store gives the same tables; the rows read as given agree. */
async function sameFromEmpty() {
  await expectAsGiven(s.store, "write-regiven-candidates");
  await scratch.reset();
  expect((await reconcileLog({ live: s.store, scratch: scratch.store })).mismatches).toEqual([]);
}

beforeAll(async () => {
  s = await openReusable("saveslot-regiven-");
  scratch = await openReusable("saveslot-regiven-scratch-");
  dir = mkdtempSync(join(tmpdir(), "saveslot-regiven-anchor-"));
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
  rmSync(dir, { recursive: true, force: true });
}, T);

const PENDING = "invalid_argument pending_deletion_target";
/** What the amounts are after each decision: the candidate taken is the one given again. */
const CASES = [
  {
    name: "A, two candidates, one deleted",
    build: lunch,
    after: {
      "in the grace period": { live: [1], plain: ["35"] },
      "carried out": { live: [1], plain: ["35"], take: ["25"], previous: ["45"] },
      cancelled: { live: [0, 1], plain: ["35"], take: ["30"], previous: ["45"] },
    },
  },
  {
    name: "B, a candidate's end deleted (state table)",
    build: budget,
    after: {
      "in the grace period": { live: [0], plain: ["5", "6", "5", "5"] },
      "carried out": {
        live: [0],
        plain: ["5", "6", "5", "5"],
        take: ["5", "3", "3", "3"],
        previous: ["5", "5", "5", "5"],
      },
      cancelled: {
        live: [0],
        plain: ["5", "6", "5", "4"],
        take: ["5", "3", "3", "4"],
        previous: ["5", "5", "5", "4"],
      },
    },
  },
] as const;

describe.each(CASES)("$name", ({ build, after }) => {
  describe.each(["in the grace period", "carried out", "cancelled"] as const)("%s", (when) => {
    const want = after[when] as {
      live: readonly number[];
      plain: readonly string[];
      take?: readonly string[];
      previous?: readonly string[];
    };
    const start = async () => {
      await fresh();
      const t = await build();
      await deletionTo(t, when);
      expect(await shown(t)).toEqual(want.plain);
      return t;
    };

    it(
      "writes to another field, then to the field in conflict: applied, one after another",
      async () => {
        const t = await start();
        expect(await update(t, { place: "cafe" })).toBe("applied");
        expect(await update(t, { place: "park" })).toBe("applied");
        expect((await conflict()).candidates.map((c: Any) => c.index)).toEqual(want.live);
        expect(await update(t, { amount: "50" })).toBe("applied");
        expect(await update(t, { place: "home" })).toBe("applied");
        await sameFromEmpty();
      },
      T,
    );

    it(
      "each decision: as recorded, and the row still taken writes",
      async () => {
        for (const [decision, amounts] of [
          ["keep_effective", want.plain],
          ["take_candidate", want.take],
          ["take_previous", want.previous],
        ] as const) {
          const t = await start();
          const pick = decision === "take_candidate" ? want.live[0] : undefined;
          if (when === "in the grace period") {
            // No decision on a row a pending deletion affects, a write to it before or not.
            expect(await code(() => decide(decision, pick))).toBe(PENDING);
            expect(await update(t, { place: "cafe" })).toBe("applied");
            expect(await code(() => decide(decision, pick))).toBe(PENDING);
          } else {
            expect(await decide(decision, pick)).toBe("resolved");
            expect({ decision, amounts: await shown(t) }).toEqual({ decision, amounts });
          }
          expect(await update(t, { place: "park" })).toBe("applied");
          expect(await update(t, { place: "home" })).toBe("applied");
          await sameFromEmpty();
        }
      },
      T,
    );

    it(
      "a revoke of the whole, after a write: taken",
      async () => {
        const t = await start();
        expect(await update(t, { place: "cafe" })).toBe("applied");
        const r = await w(
          { intent: "revoke", table: t.table, ...t.by, ver: (await current(t)).ver },
          "drop it",
        );
        expect(r.status).toBe("saved");
        expect(await current(t)).toBeUndefined();
        await sameFromEmpty();
      },
      T,
    );
  });
});

describe("an item the deletion itself opened", () => {
  /**
   * 5 from 10-01; 4 over [11-10, 11-20); 3 over [09-01, 12-01), having seen the 5 only: a candidate
   * against the 4. With the words of the 4 deleted no conflict is left, and as it covers the start
   * the 5 has, it awaits a confirmation, in an item the deletion opens.
   */
  const covering = async (): Promise<Target> => {
    const a = await w(
      { intent: "insert", table: "budgets", valid_from: "2026-10-01", set: { amount: "5" } },
      "5 from october",
    );
    const entity = a.ops[0].target.entity as string;
    const over = (from: string, to: string, amount: string, text: string) =>
      w(
        {
          intent: "update",
          table: "budgets",
          entity,
          ver: a.ops[0].ver,
          valid_from: from,
          valid_to: to,
          set: { amount },
        },
        text,
      );
    await over("2026-11-10", "2026-11-20", "4", "4 for ten days");
    await over("2026-09-01", "2026-12-01", "3", "3 from september");
    return { table: "budgets", by: { entity }, words: "4 for ten days" };
  };

  it.each(["in the grace period", "carried out", "cancelled"] as const)(
    "%s: writes, each decision and a revoke are taken",
    async (when) => {
      for (const decision of when === "cancelled"
        ? ["keep_effective", "take_candidate", "take_previous"]
        : ["confirm", "reject"]) {
        await fresh();
        const t = await covering();
        await deletionTo(t, when);
        // The history is the one meant: the deletion's own operation opened the item.
        const own = await rows(
          `SELECT e.type FROM log_events e JOIN log_events h ON h.seq = e.op
           WHERE h.type = 'deletion.confirmed' AND e.type IN ('item.created', 'item.merged')`,
        );
        expect(own).toEqual([{ type: "item.created" }]);
        expect(await update(t, { place: "cafe" })).toBe("applied");
        const open = await rows("SELECT id, type FROM pending_items WHERE state = 'open'");
        expect(open.map((x) => x["type"])).toEqual([
          when === "cancelled" ? "conflict" : "awaiting_confirmation",
        ]);
        const item: Any = await pending(s.store, ctx(), { id: open[0]?.["id"] as string });
        const got = await code(() =>
          resolve$(s.store, ctx(), {
            id: item.id,
            item_ver: item.item_ver,
            decision,
          } as never),
        );
        expect({ decision, got }).toEqual({
          decision,
          got: when === "in the grace period" ? PENDING : "taken",
        });
        expect(await update(t, { place: "park" })).toBe("applied");
        await w(
          { intent: "revoke", table: t.table, ...t.by, ver: (await current(t)).ver },
          "drop it",
        );
        expect(await current(t)).toBeUndefined();
        await sameFromEmpty();
      }
    },
    T,
  );
});

describe("other shapes in which a deletion gives a candidate again", () => {
  const stateOf = async (id: string): Promise<Any> =>
    ((await query(s.store, ctx(), { table: "trips" })).rows as Any[]).find((x) => x.row === id);
  /** One row, "45 / home", then 35; `ver` is the first version, `seen` the second. */
  const trip = async () => {
    const a = await w(
      { intent: "insert", table: "trips", set: { amount: "45", place: "home" } },
      "45 for home",
    );
    return { row: a.ops[0].target.row as string, ver: a.ops[0].ver as string };
  };
  const target = { table: "lunches", by: { row: "" }, words: "" } as const;
  const regiven = async () =>
    (
      await rows(
        `SELECT 1 FROM log_events e JOIN log_content c ON c.seq = e.seq
         WHERE e.type = 'item.refreshed' AND c.path LIKE 'candidates/%'`,
      )
    ).length;

  it.each(["in the grace period", "carried out"] as const)(
    "a candidate of a field group loses one of its fields, %s: writes, each decision and a revoke are taken",
    async (when) => {
      for (const decision of ["keep_effective", "take_candidate", "take_previous"] as const) {
        await fresh();
        const { row, ver } = await trip();
        const change = async (set: Op, from: string, evidence: string[], by?: Op) =>
          write(s.store, ctx(), {
            sv: 1,
            evidence: evidence.map((text) => ({ kind: "user_message", text })),
            ops: [
              {
                intent: "update",
                table: "trips",
                row,
                ver: from,
                set,
                ...(by !== undefined ? { evidence_by_field: by } : {}),
              },
            ],
          } as never);
        await change({ amount: "35" }, ver, ["it was 35"]);
        await change({ amount: "30", place: "coast" }, ver, ["it was 30", "to the coast"], {
          amount: [0],
          place: [1],
        });
        await deletionTo({ ...target }, when, "to the coast");
        expect(await regiven()).toBe(1);
        const note = async (x: string) =>
          change({ note: x }, (await stateOf(row)).ver, [`note ${x} ${++n}`]);
        await note("a");
        await note("b");
        const got = await code(() =>
          decide(decision, decision === "take_candidate" ? 0 : undefined),
        );
        expect({ decision, got }).toEqual({
          decision,
          got: when === "in the grace period" ? PENDING : "taken",
        });
        if (when === "carried out") {
          // The candidate is what is left of it: the amount, not the place deleted.
          const { amount, place } = (await stateOf(row)).values;
          expect({ decision, amount, place }).toEqual({
            decision,
            amount: { keep_effective: "35", take_candidate: "30", take_previous: "45" }[decision],
            place: "home",
          });
        }
        await note("c");
        await w({ intent: "revoke", table: "trips", row, ver: (await stateOf(row)).ver }, "drop");
        expect(await stateOf(row)).toBeUndefined();
        await sameFromEmpty();
      }
    },
    T,
  );

  // The cancellation gives the candidate its lost fields again (03-deletion «Cancelling a deletion
  // and the grace period»). Each entry: the deletions, and the order they are cancelled in; of two,
  // the later first, as the earlier one is refused while the later is pending (07-scope-v1 §7).
  it.each(
    ["trips", "plans"].flatMap((table) =>
      [
        { name: "one field", deletions: [["to the coast"]], order: [0] },
        {
          name: "one field and the row's creation",
          deletions: [["45 for home", "to the coast"]],
          order: [0],
        },
        {
          name: "each field, by two deletions",
          deletions: [["to the coast"], ["it was 30"]],
          order: [1, 0],
        },
      ].map((x) => ({ table, ...x })),
    ),
  )(
    "table $table, a candidate of a field group loses $name, cancelled: whole again; writes, each decision and a revoke are taken",
    async ({ table, deletions, order }) => {
      const isState = table === "plans";
      const days = isState ? { valid_from: "2026-10-01", valid_to: "2026-12-01" } : {};
      for (const decision of ["keep_effective", "take_candidate", "take_previous"] as const) {
        await fresh();
        const a = await w(
          {
            intent: "insert",
            table,
            ...(isState ? { valid_from: "2026-10-01" } : {}),
            set: { amount: "45", place: "home" },
          },
          "45 for home",
        );
        const by = isState
          ? { entity: a.ops[0].target.entity as string }
          : { row: a.ops[0].target.row as string };
        const read = async (): Promise<Any> =>
          (
            (
              await query(s.store, ctx(), {
                table,
                ...(isState ? { valid_at: DAYS[0] } : {}),
              } as never)
            ).rows as Any[]
          )[0];
        const change = (set: Op, ver: string, evidence: string[], fields?: Op): Promise<Any> =>
          write(s.store, ctx(), {
            sv: 1,
            evidence: evidence.map((text) => ({ kind: "user_message", text })),
            ops: [
              {
                intent: "update",
                table,
                ...by,
                ver,
                ...days,
                set,
                ...(fields !== undefined ? { evidence_by_field: fields } : {}),
              },
            ],
          } as never);
        await change({ amount: "35", place: "hill" }, a.ops[0].ver, ["35 for the hill"]);
        await change(
          { amount: "30", place: "coast" },
          a.ops[0].ver,
          ["it was 30", "to the coast", "until december"],
          { amount: [0], place: [1], ...(isState ? { valid: [2] } : {}) },
        );
        const whole = (await conflict()).candidates;
        const ids: string[] = [];
        for (const words of deletions) ids.push((await deleteWords(...words)).deletion.id);
        for (const k of order)
          await cancelDeletion(s.store, anchor, ctx(), {
            id: ids[k] as string,
            request: { content: JSON.stringify({ id: ids[k], decision: "cancel" }) },
          });
        expect((await conflict()).candidates).toEqual(whole);
        const note = async (x: string) => {
          const r = await change({ note: x }, (await read()).ver, [`note ${x} ${++n}`]);
          expect(r.status).toBe("saved");
        };
        await note("a");
        await note("b");
        expect(await decide(decision, decision === "take_candidate" ? 0 : undefined)).toBe(
          "resolved",
        );
        expect({ decision, values: (await read()).values }).toEqual({
          decision,
          values: {
            ...{
              keep_effective: { amount: "35", place: "hill" },
              take_candidate: { amount: "30", place: "coast" },
              take_previous: { amount: "45", place: "home" },
            }[decision],
            note: "b",
          },
        });
        await note("c");
        await w({ intent: "revoke", table, ...by, ver: (await read()).ver }, "drop");
        expect(await read()).toBeUndefined();
        await sameFromEmpty();
      }
    },
    T,
  );

  it(
    "an item on existence (two changes sent on a row revoked since), one put back by a cancellation: each decision is taken, and the row restored takes writes",
    async () => {
      for (const decision of ["keep_effective", "take_candidate", "take_previous"] as const) {
        await fresh();
        const { row, ver } = await trip();
        await w({ intent: "revoke", table: "trips", row, ver }, "drop it");
        for (const amount of ["1", "2"])
          await w(
            { intent: "update", table: "trips", row, ver, set: { amount } },
            `it is ${amount}`,
          );
        await deletionTo({ ...target }, "cancelled", "it is 1");
        expect(await regiven()).toBe(1);
        expect((await conflict()).candidates.map((c: Any) => c.index)).toEqual([0, 1]);
        expect(await decide(decision, decision === "take_candidate" ? 0 : undefined)).toBe(
          "resolved",
        );
        const after = await stateOf(row);
        expect({ decision, amount: after?.values.amount }).toEqual({
          decision,
          amount: { keep_effective: undefined, take_candidate: "1", take_previous: "45" }[decision],
        });
        if (after !== undefined)
          await w(
            { intent: "update", table: "trips", row, ver: after.ver, set: { note: "a" } },
            "one more thing",
          );
        await sameFromEmpty();
      }
    },
    T,
  );

  it.each([
    [1, "2"],
    [2, "3"],
  ] as const)(
    "the candidate of index %i taken after the one of index 0 left: the next write is on a row that is there",
    async (index, amount) => {
      await fresh();
      const { row, ver } = await trip();
      await w({ intent: "revoke", table: "trips", row, ver }, "drop it");
      for (const x of ["1", "2", "3"])
        await w({ intent: "update", table: "trips", row, ver, set: { amount: x } }, `it is ${x}`);
      await execute((await deleteWords("45 for home", "it is 1")).deletion.id);
      expect((await conflict()).candidates.map((c: Any) => c.index)).toEqual([1, 2]);
      expect(await decide("take_candidate", index)).toBe("resolved");
      const taken = await stateOf(row);
      expect(taken.values.amount).toBe(amount);
      await w(
        { intent: "update", table: "trips", row, ver: taken.ver, set: { amount: "9" } },
        "it is 9",
      );
      expect((await stateOf(row)).values.amount).toBe("9");
      // The write's own record of its target: a row that was there, not one it made.
      const [target] = await rows(
        `SELECT c.body FROM log_events e JOIN log_content c ON c.seq = e.seq
         WHERE e.type = 'write.base' AND c.path = 'target' ORDER BY e.seq DESC LIMIT 1`,
      );
      expect(JSON.parse(target?.["body"] as string)).toMatchObject({ row });
      expect(JSON.parse(target?.["body"] as string)).not.toHaveProperty("created");
      await sameFromEmpty();
    },
    T,
  );
});

describe("the row's creation deleted as well as what gives the candidate again", () => {
  const now$ = (t: Target) => readAt(t, t.table === "budgets" ? DAYS[1] : undefined);
  /** The creation's words in the same deletion (B), or in one after a cancellation (A). */
  const HISTORIES = [
    {
      name: "A",
      build: async (when: When) => {
        const t = await lunch();
        await deletionTo(t, "cancelled");
        await deletionTo(t, when, "lunch was 45");
        return t;
      },
      decided: { keep_effective: "35", take_candidate: "30" },
    },
    {
      name: "B",
      build: async (when: When) => {
        const t = await budget();
        const id = (await deleteWords("5 from october", t.words)).deletion.id as string;
        if (when === "carried out") await execute(id);
        return t;
      },
      decided: { keep_effective: "6", take_candidate: "3" },
    },
  ] as const;
  it.each(HISTORIES)(
    "$name: a write and a revoke are taken in the grace period and after, a decision after",
    async ({ build, decided }) => {
      for (const when of ["in the grace period", "carried out"] as const)
        for (const decision of ["keep_effective", "take_candidate"] as const) {
          await fresh();
          const t = await build(when);
          const set = async (place: string) => {
            const { ver } = await now$(t);
            const span =
              t.table === "budgets" ? { valid_from: "2026-11-02", valid_to: "2026-11-06" } : {};
            await w(
              { intent: "update", table: t.table, ...t.by, ver, ...span, set: { place } },
              `at ${place} ${++n}`,
            );
            expect((await now$(t)).values.place).toBe(place);
          };
          await set("cafe");
          const index = (await conflict()).candidates[0].index as number;
          const got = await code(() =>
            decide(decision, decision === "take_candidate" ? index : undefined),
          );
          const pendingStill = when === "in the grace period";
          expect({ when, decision, got, amount: (await now$(t)).values.amount }).toEqual({
            when,
            decision,
            got: pendingStill ? PENDING : "taken",
            amount: pendingStill ? decided.keep_effective : decided[decision],
          });
          await set("bar");
          await sameFromEmpty();
          const { ver } = await now$(t);
          await w({ intent: "revoke", table: t.table, ...t.by, ver }, "drop");
          expect(await now$(t)).toBeUndefined();
          await sameFromEmpty();
        }
    },
    T,
  );
});

describe("a required field with a constant for what is there, on an entity a deletion gave a candidate again", () => {
  it.each(["carried out", "cancelled"] as const)(
    "%s: the version switches, and every stretch has the constant",
    async (when) => {
      await fresh();
      const t = await budget();
      await deletionTo(t, when);
      const amounts = await shown(t);
      await schemaDraft(s.store, ctx(), {
        document: {
          slot: "home",
          base_version: 1,
          timezone: "UTC",
          tables: TABLES.map((x) =>
            x.name === "budgets"
              ? {
                  ...x,
                  fields: [
                    ...x.fields,
                    {
                      name: "currency",
                      type: "text",
                      required: true,
                      backfill: { const: "EUR" },
                      description: "in what",
                    },
                  ],
                }
              : x,
          ),
        },
      } as never);
      for (const { id } of await rows(
        "SELECT id FROM pending_items WHERE state = 'open' AND type = 'schema_change'",
      )) {
        const item: Any = await pending(s.store, ctx(), { id: id as string });
        await resolve$(s.store, ctx(), {
          id: item.id,
          item_ver: item.item_ver,
          decision: "confirm",
        } as never);
      }
      expect(
        (await rows("SELECT current_sv FROM slots")).map((x) => Number(x["current_sv"])),
      ).toEqual([2]);
      expect(await shown(t)).toEqual(amounts);
      for (const d of DAYS) expect((await readAt(t, d)).values.currency).toBe("EUR");
      await sameFromEmpty();
    },
    T,
  );
});

describe("what this version still refuses on such a row", () => {
  it(
    "a value a person decided against does not come back: after the deletion ran, a second one on the row is refused",
    async () => {
      await fresh();
      const t = await budget();
      expect(await decide("keep_effective")).toBe("resolved");
      await deletionTo(t, "carried out");
      expect(await shown(t)).toEqual(["5", "6", "5", "5"]);
      // Were it taken as the row reads today, the 3 decided against would come into effect: its
      // entry in the item, by which the decision is read, was cleared with the deletion.
      expect(await code(() => deleteWords("6 for a few days"))).toBe(
        "internal not_implemented executed_deletion_on_row",
      );
      expect(await shown(t)).toEqual(["5", "6", "5", "5"]);
      // Writing to it first changes nothing there.
      expect(await update(t, { place: "cafe" })).toBe("applied");
      expect(await code(() => deleteWords("6 for a few days"))).toBe(
        "internal not_implemented executed_deletion_on_row",
      );
      await sameFromEmpty();
    },
    T,
  );

  it(
    "a deletion, and a cancellation, on the row written after a deletion gave a candidate again",
    async () => {
      await fresh();
      const t = await budget();
      const id = (await deleteWords(t.words)).deletion.id as string;
      expect(await update(t, { place: "cafe" })).toBe("applied");
      expect(await update(t, { place: "park" })).toBe("applied");
      expect(await code(() => deleteWords("6 for a few days"))).toBe(
        "internal not_implemented ops_after_deletion",
      );
      expect(
        await code(() =>
          cancelDeletion(s.store, anchor, ctx(), {
            id,
            request: { content: JSON.stringify({ id, decision: "cancel" }) },
          }),
        ),
      ).toBe("internal not_implemented ops_after_deletion");
    },
    T,
  );
});
