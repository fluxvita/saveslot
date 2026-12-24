// What `pending` and a write's receipt say each candidate of a conflict item would change: the
// stretches that candidate would overwrite or fill, not another's. Fictional names.

import {
  createOpsContext,
  createTenant,
  pending,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const T = 120_000;
let s: ReusableStore;
let second = 0;
let said = 0;
const ctx = () =>
  createOpsContext({
    tenant: `tn_${"4".repeat(26)}`,
    actor: `u_${"1".repeat(26)}`,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: new Date(Date.UTC(2026, 10, 10, 8) + ++second * 1000).toISOString(),
    confirmation: null,
  });
beforeAll(async () => {
  s = await openReusable("saveslot-candidate-impact-");
  await createTenant(s.store, ctx());
  const text = (name: string) => ({ name, type: "text", description: "one line" });
  await schemaDraft(s.store, ctx(), {
    document: {
      slot: "home",
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "plans",
          kind: "base",
          description: "a plan over time",
          time: { type: "state", granularity: "date" },
          fields: [text("x"), text("y")],
        },
      ],
    },
  });
}, T);
afterAll(async () => {
  await s?.close();
}, T);

const w = async (op: Record<string, unknown>): Promise<Any> =>
  write(s.store, ctx(), {
    sv: 1,
    evidence: [{ kind: "user_message", text: `said ${++said}.` }],
    ops: [{ table: "plans", ...op }],
  } as never);

/** The first day of each stretch it would change on `x`. */
const starts = (impact: Any): string[] =>
  [...(impact?.overwritten ?? []), ...(impact?.filled_gaps ?? [])]
    .filter((x) => x.field === "x")
    .map((x) => x.valid.valid_from)
    .sort();

it(
  "a candidate's stretch that starts where another candidate's write ends on another field",
  async () => {
    const a = await w({
      intent: "insert",
      valid_from: "2026-01-05",
      valid_to: "2026-03-01",
      set: { x: "a", y: "a" },
    });
    const { entity } = a.ops[0].target;
    const seen = { intent: "update", entity, ver: a.ops[0].ver };
    await w({ ...seen, valid_from: "2026-02-01", valid_to: "2026-02-10", set: { x: "b" } });
    // Its `y` takes effect, so the entity has a value to 04-01; its `x` is candidate 0.
    const first = await w({
      ...seen,
      valid_from: "2026-01-05",
      valid_to: "2026-04-01",
      set: { x: "c", y: "c" },
      acknowledge: ["overwrite"],
    });
    expect(first.ops[0].fields).toMatchObject({
      x: [{ result: "candidate" }],
      y: [{ result: "applied" }],
    });
    const other = await w({
      ...seen,
      valid_from: "2026-01-20",
      valid_to: "2026-05-01",
      set: { x: "d" },
    });
    const id = first.pending[0].id;
    expect(other.pending[0].id).toBe(id);
    const d: Any = await pending(s.store, ctx(), { id });
    expect(d.candidates.map((c: Any) => c.valid.valid_to)).toEqual(["2026-04-01", "2026-05-01"]);
    // From 04-01 on, only candidate 1 has anything to say.
    expect(starts(d.candidate_impact["1"])).toContain("2026-04-01");
    expect(starts(d.candidate_impact["0"])).toEqual(starts(first.ops[0].fields.x[0].impact));
    expect(starts(d.candidate_impact["0"])).not.toContain("2026-04-01");
    expect(starts(other.ops[0].fields.x[0].impact)).toEqual(starts(d.candidate_impact["1"]));
  },
  T,
);
