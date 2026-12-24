// Writes with premises sent again over random histories (04-contract §14 «Exception one»), both
// ways: never written twice, and never answered as sent before once another write changed a premise
// and the caller read it. What is expected is worked out from the history of requests alone: which
// changes the first receipts reported on each entity, by which request, and the last one the caller
// had seen by reading or by writing. The cases it must cover are fixed ones
// (write-resend-premises.test.ts). `PROP_SEED` fixes the seed, `PROP_RUNS` the histories.

import { createOpsContext, query, schemaDraft, write } from "@fluxvita/saveslot-kernel";
import fc from "fast-check";
import { afterAll, beforeAll, expect, it } from "vitest";
import { type Any, DeletionHistory, TENANT } from "./testing/deletion-history.fixture.ts";

const RUNS = Number(process.env["PROP_RUNS"] ?? 20);
const SEED = process.env["PROP_SEED"] !== undefined ? Number(process.env["PROP_SEED"]) : undefined;
const h = new DeletionHistory();
const ME = `u_${"2".repeat(26)}`;
const OTHER = `u_${"3".repeat(26)}`;
const KEYS = ["food", "travel"] as const;
type Key = (typeof KEYS)[number];

type Part =
  | { readonly k: "set"; readonly key: Key; readonly amount: number }
  | { readonly k: "jot"; readonly on: readonly Key[]; readonly byId: boolean };
/** The requests sent, each again and again: every order of a change and what rests on it. */
const BODIES: readonly (readonly Part[])[] = [
  [{ k: "jot", on: ["food"], byId: false }],
  [
    { k: "set", key: "food", amount: 100 },
    { k: "jot", on: ["food"], byId: false },
  ],
  [
    { k: "jot", on: ["food"], byId: true },
    { k: "set", key: "food", amount: 200 },
  ],
  [
    { k: "set", key: "travel", amount: 300 },
    { k: "jot", on: ["food", "travel"], byId: false },
    { k: "jot", on: ["travel"], byId: true },
  ],
];

type Step =
  | { readonly k: "send"; readonly body: number }
  | { readonly k: "mine" | "other"; readonly key: Key; readonly amount: number }
  | { readonly k: "read" };
const step: fc.Arbitrary<Step> = fc.oneof(
  { weight: 5, arbitrary: fc.record({ k: fc.constant("send" as const), body: fc.nat(3) }) },
  {
    weight: 3,
    arbitrary: fc.record({
      k: fc.constantFrom("other" as const, "other" as const, "mine" as const),
      key: fc.constantFrom(...KEYS),
      amount: fc.constantFrom(100, 200, 300, 400),
    }),
  },
  { weight: 2, arbitrary: fc.constant({ k: "read" as const }) },
);

const seen = { sent: 0, replayed: 0, anew: 0, ownChange: 0 };

async function run(steps: readonly Step[]): Promise<void> {
  await h.begin();
  try {
    await schemaDraft(h.store, h.ctx(), {
      document: {
        slot: "money",
        base_version: null,
        timezone: "UTC",
        tables: [
          {
            name: "keyed",
            kind: "base",
            description: "a budget for each category over time",
            time: { type: "state", granularity: "date" },
            entity_key: ["category"],
            fields: [
              { name: "category", type: "text", required: true, description: "the category" },
              { name: "amount", type: "integer", description: "how much" },
            ],
          },
          {
            name: "jots",
            kind: "base",
            description: "what was decided",
            time: { type: "none" },
            fields: [{ name: "text", type: "text", required: true, description: "the decision" }],
          },
        ],
      },
    } as Any);
    const ctx = (actor: string) =>
      createOpsContext({
        tenant: TENANT,
        actor,
        trigger: null,
        task: "tidy",
        visibility: { kind: "all" },
        idempotency_window: 86_400_000,
        idempotency_key_window: 86_400_000,
        now: h.now(),
        confirmation: null,
      } as Any);
    /** The last change of each entity, and the last one the caller has seen, as operations. */
    const last: Record<string, number> = {};
    const known: Record<string, number> = {};
    const ids: Record<string, string> = {};
    let texts = 0;
    let jots = 0;
    const read = async (actor: string) => {
      await query(h.store, ctx(actor), { table: "money.keyed" } as Any);
      if (actor === ME) Object.assign(known, last);
    };
    const opOf = (p: Part): Any =>
      p.k === "set"
        ? {
            intent: "update",
            table: "keyed",
            entity_key: { category: p.key },
            set: { category: p.key, amount: p.amount },
            valid_from: "2026-11-01",
          }
        : {
            intent: "insert",
            table: "jots",
            set: { text: "as the budget says" },
            premises: p.on.map((key) => ({
              table: "keyed",
              ...(p.byId ? { entity: ids[key] } : { entity_key: { category: key } }),
            })),
          };
    const post = (actor: string, text: string, parts: readonly Part[]) =>
      write(h.store, ctx(actor), {
        sv: 1,
        evidence: [{ kind: "user_message", text }],
        ops: parts.map(opOf),
      } as Any) as Promise<Any>;
    /** Takes in what a new write's receipt reports; what the caller knew when each premise was judged. */
    const took = (r: Any, actor: string, parts: readonly Part[]): Record<string, number> => {
      const rests: Record<string, number> = {};
      parts.forEach((p, i) => {
        if (p.k === "jot") {
          jots++;
          for (const [j, key] of p.on.entries()) rests[`${i}/${j}`] = known[key] as number;
          return;
        }
        const op = r.ops[i];
        ids[p.key] = op.target.entity;
        const changed = Object.values(op.fields as Record<string, Any[]>)
          .flat()
          .some((x) => x.result === "applied");
        if (!changed) return;
        last[p.key] = r.seq;
        if (actor === ME) known[p.key] = r.seq;
      });
      return rests;
    };
    for (const [n, key] of KEYS.entries()) {
      const parts = [{ k: "set" as const, key, amount: 1 + n }];
      took(await post(ME, `first ${key}`, parts), ME, parts);
    }
    /** The latest new write of each body: its operation, and what its premises rested on. */
    const latest = new Map<number, { seq: number; rests: Record<string, number> }>();
    const list = async () =>
      ((await query(h.store, ctx(ME), { table: "money.jots" } as Any)) as Any).rows.length;
    for (const s of steps) {
      if (s.k === "read") await read(ME);
      else if (s.k !== "send") {
        const actor = s.k === "mine" ? ME : OTHER;
        if (actor === OTHER) await read(OTHER);
        const parts = [{ k: "set" as const, key: s.key, amount: s.amount }];
        took(await post(actor, `change ${++texts}`, parts), actor, parts);
      } else {
        const parts = BODIES[s.body] as readonly Part[];
        const before = latest.get(s.body);
        const premises = parts.flatMap((p, i) =>
          p.k === "jot" ? p.on.map((key, j) => ({ at: `${i}/${j}`, key })) : [],
        );
        // Sent before, and nothing the caller has learnt since is another's change of a premise.
        const same =
          before !== undefined &&
          premises.every(
            ({ at, key }) => known[key] === before.rests[at] || known[key] === before.seq,
          );
        const r = await post(ME, `body ${s.body}`, parts);
        seen.sent++;
        expect({ replayed: r.replayed === true, ...(same ? { seq: r.seq } : {}) }).toEqual({
          replayed: same,
          ...(same ? { seq: before.seq } : {}),
        });
        if (same) {
          seen.replayed++;
          if (premises.some(({ at, key }) => known[key] !== before.rests[at])) seen.ownChange++;
        } else {
          if (before !== undefined) seen.anew++;
          latest.set(s.body, { seq: r.seq, rests: took(r, ME, parts) });
        }
      }
    }
    expect(await list()).toBe(jots);
  } finally {
    h.end();
  }
}

beforeAll(() => h.open(), 120_000);
afterAll(() => h.close());

it("sent again: once when nothing seen changed, anew when another's change was read", async () => {
  await fc.assert(fc.asyncProperty(fc.array(step, { minLength: 6, maxLength: 24 }), run), {
    numRuns: RUNS,
    ...(SEED !== undefined ? { seed: SEED } : {}),
  });
  console.log(JSON.stringify(seen));
  expect(seen.replayed).toBeGreaterThan(RUNS);
  expect(seen.anew).toBeGreaterThan(RUNS / 4);
  expect(seen.ownChange).toBeGreaterThan(RUNS / 4);
}, 1_800_000);
