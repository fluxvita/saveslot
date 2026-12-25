// Random writes, deletions and cancellations, then every write sent again (04-contract §14 «What a
// replay returns»): each part of the receipt is the same as the first one's, or is left out and
// `omitted` has `deleted_content`; never another value, never `internal`. Then the pending deletions
// carried out, and every write sent again. The writes set stretches of a state entity by its key
// (with an end, or a default one), correct, revoke, undo, write on an old version (a candidate), some
// by two pieces of evidence of which one may be deleted alone; and the same on a table without time.
// A write or a deletion this version refuses is skipped, and counted. Fictional names.

import { query, schemaDraft, write } from "@fluxvita/saveslot-kernel";
import { propRuns } from "@fluxvita/saveslot-reference/testing";
import fc from "fast-check";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { AFTER_DUE, type Any, DeletionHistory } from "./testing/deletion-history.fixture.ts";
import { expectSameOrLeftOut } from "./testing/replayed-receipt.fixture.ts";

vi.setConfig({ testTimeout: 1_800_000 });

const RUNS = propRuns(20);
const SEED =
  process.env["PROP_SEED"] !== undefined
    ? Number(process.env["PROP_SEED"])
    : process.env["PROP_COVERAGE"] === undefined
      ? 20261224
      : undefined;

const h = new DeletionHistory();
const FIELDS = [
  { name: "amount", type: "integer", description: "how much" },
  { name: "note", type: "text", description: "a remark" },
];
const BUDGETS = {
  name: "budgets",
  kind: "base",
  description: "one row per budget",
  time: { type: "state", granularity: "date" },
  fields: [
    { name: "category", type: "text", required: true, description: "what it is for" },
    ...FIELDS,
  ],
  entity_key: ["category"],
};
const MEALS = {
  name: "meals",
  kind: "base",
  description: "one row per meal",
  time: { type: "none" },
  fields: [{ name: "what", type: "text", required: true, description: "what it was" }, ...FIELDS],
};

const DAYS = ["2026-11-01", "2026-11-08", "2026-11-15", "2026-11-22", "2026-11-29"];

type Step =
  | {
      readonly kind: "write";
      readonly state: boolean;
      readonly intent: "update" | "correct" | "revoke";
      readonly field: "amount" | "note" | "both";
      readonly value: number;
      readonly from: number;
      /** Days on from the start to the end; none: a default end. */
      readonly len?: number | undefined;
      /** The version of an earlier write of the row, for a stale one. */
      readonly stale: boolean;
      readonly two: boolean;
    }
  | { readonly kind: "undo"; readonly pick: number }
  | { readonly kind: "delete"; readonly pick: number }
  | { readonly kind: "cancel"; readonly pick: number };

const step: fc.Arbitrary<Step> = fc.oneof(
  {
    weight: 7,
    arbitrary: fc.record({
      kind: fc.constant("write" as const),
      state: fc.boolean(),
      intent: fc.constantFrom("update", "update", "update", "correct", "revoke"),
      field: fc.constantFrom("amount", "note", "both"),
      value: fc.integer({ min: 1, max: 4 }),
      from: fc.nat(DAYS.length - 1),
      len: fc.option(fc.integer({ min: 1, max: 2 }), { nil: undefined }),
      stale: fc.boolean(),
      two: fc.boolean(),
    }) as fc.Arbitrary<Step>,
  },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant("undo" as const), pick: fc.nat(9) }) },
  { weight: 3, arbitrary: fc.record({ kind: fc.constant("delete" as const), pick: fc.nat(19) }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant("cancel" as const), pick: fc.nat(2) }) },
);
/** A write always follows others and precedes a deletion: a plan of none of either shows nothing. */
const plans = fc
  .tuple(
    fc.array(step, { minLength: 4, maxLength: 9 }),
    fc.nat(19),
    fc.array(step, { maxLength: 3 }),
  )
  .map(([a, pick, b]): Step[] => [...a, { kind: "delete", pick }, ...b]);

const seen = { writes: 0, refused: 0, deletions: 0, replays: 0, whole: 0, leftOut: 0, own: 0 };
/** The parts left out, by their path without indexes. */
const parts = new Map<string, number>();

interface Sent {
  readonly body: Any;
  readonly first: Any;
  own?: true;
}

async function run(plan: readonly Step[]): Promise<void> {
  await h.begin();
  try {
    await schemaDraft(h.store, h.ctx(), {
      document: { slot: "money", base_version: null, timezone: "UTC", tables: [BUDGETS, MEALS] },
    } as Any);
    const sent: Sent[] = [];
    const words: string[] = [];
    const pending: string[] = [];
    /** Each table's row, and the versions its writes gave, oldest first. */
    const row: Record<string, { id: string; vers: string[] } | undefined> = {};
    const send = async (op: Any, two: boolean): Promise<Any> => {
      const n = sent.length + words.length;
      const said = [`word ${n}x said`, ...(two ? [`word ${n}y said`] : [])];
      const body = {
        sv: 1,
        evidence: said.map((text) => ({ kind: "user_message", text })),
        ops: [op],
        idempotency_key: `key-${n}`,
      };
      for (const t of ["money.budgets", "money.meals"])
        await query(h.store, h.ctx(), { table: t } as Any);
      try {
        const first = await write(h.store, h.ctx(), body as Any);
        sent.push({ body, first });
        words.push(...said);
        seen.writes++;
        return first;
      } catch {
        seen.refused++;
        return undefined;
      }
    };
    const note = (t: string, r: Any) => {
      const op = r?.ops[0];
      if (op === undefined) return;
      const x = row[t] ?? { id: op.target.entity ?? op.target.row, vers: [] as string[] };
      if (op.ver !== undefined) x.vers.push(op.ver);
      row[t] = x;
    };
    note(
      "budgets",
      await send(
        {
          intent: "update",
          table: "budgets",
          entity_key: { category: "food" },
          set: { category: "food", amount: 9 },
          valid_from: DAYS[0],
        },
        false,
      ),
    );
    note(
      "meals",
      await send({ intent: "insert", table: "meals", set: { what: "soup", amount: 9 } }, false),
    );
    for (const s of plan) {
      if (s.kind === "write") {
        const t = s.state ? "budgets" : "meals";
        const at = row[t];
        const set = {
          ...(s.field !== "note" ? { amount: s.value } : {}),
          ...(s.field !== "amount" ? { note: `n${s.value}` } : {}),
        };
        const period = s.state && s.intent !== "correct";
        note(
          t,
          await send(
            {
              intent: s.intent,
              table: t,
              ...(s.state ? { entity_key: { category: "food" } } : { row: at?.id }),
              ...(s.stale && at?.vers[0] !== undefined ? { ver: at.vers[0] } : {}),
              ...(s.intent !== "revoke" ? { set } : {}),
              ...(period ? { valid_from: DAYS[s.from] } : {}),
              ...(period && s.len !== undefined && DAYS[s.from + s.len] !== undefined
                ? { valid_to: DAYS[s.from + s.len] }
                : {}),
            },
            s.two,
          ),
        );
      } else if (s.kind === "undo") {
        const of = sent[s.pick % sent.length]?.first;
        const target = of.ops[0].target;
        const t = (target.table as string).split(".")[1] as string;
        note(
          t,
          await send(
            {
              intent: "correct",
              table: t,
              ...(target.entity !== undefined ? { entity: target.entity } : { row: target.row }),
              revert: { undo: of.seq },
            },
            false,
          ),
        );
      } else if (s.kind === "delete") {
        const word = words[s.pick % words.length] as string;
        const d = await h.privacy(word).catch(() => undefined);
        if (d === undefined || d.error !== undefined) seen.refused++;
        else {
          pending.push(d.id);
          seen.deletions++;
        }
      } else if (pending.length > 0) {
        const [id] = pending.splice(s.pick % pending.length, 1);
        await h.withdraw(id as string).catch(() => {
          pending.push(id as string);
          seen.refused++;
        });
      }
    }
    const again = async (step: string) => {
      for (const x of sent) {
        // Deleted itself: nothing of it is given back; once carried out its key is gone with it.
        if (x.own) continue;
        const r = (await write(h.store, h.ctx(), x.body)) as Any;
        expect(r.replayed, `${step}: #${x.first.seq} not written again`).toBe(true);
        seen.replays++;
        if (r.original_deleted !== undefined) {
          x.own = true;
          seen.own++;
          continue;
        }
        const absent = expectSameOrLeftOut(x.first, r);
        if (absent.length === 0) seen.whole++;
        else seen.leftOut++;
        for (const p of absent) {
          const k = p.replace(/\/\d+/g, "").replace(/\/(amount|note|category|what)\b/g, "/<field>");
          parts.set(k, (parts.get(k) ?? 0) + 1);
        }
      }
    };
    await again("pending");
    await h.due(AFTER_DUE);
    await again("carried out");
  } finally {
    h.end();
  }
}

beforeAll(() => h.open(), 120_000);
afterAll(() => h.close());

it("a write sent again: each part as the first receipt gave it, or left out and said so", async () => {
  await fc.assert(fc.asyncProperty(plans, run), {
    numRuns: RUNS,
    ...(SEED !== undefined ? { seed: SEED } : {}),
  });
  console.log(JSON.stringify({ ...seen, parts: Object.fromEntries(parts) }));
  // The generator still makes what the rule is about; each case is fixed in replay-after-deletion.test.ts.
  expect(seen.leftOut).toBeGreaterThan(RUNS / 2);
  expect(seen.whole).toBeGreaterThan(RUNS);
});
