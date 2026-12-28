// Items left open by a switch that changes a field's unit to one of the same dimension (04-contract
// «pending», «Which version the values, units and field names in an item follow»): what the item events recorded before the
// switch is read in the current version, as the values in effect are. The log keeps it as written.
// Fictional names.

import {
  createOpsContext,
  createTenant,
  pending,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

let s: ReusableStore;
let minute = 0;
const ctx = () =>
  createOpsContext({
    tenant: `tn_${"4".repeat(26)}`,
    actor: `u_${"1".repeat(26)}`,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: new Date(Date.UTC(2026, 10, 12, 8, ++minute)).toISOString(),
    confirmation: null,
  });
const w = (ops: unknown[], sv = 1): Promise<Any> => write(s.store, ctx(), { sv, ops });
const detail = (id: string): Promise<Any> => pending(s.store, ctx(), { id } as never);
const decide = (id: string, decision: string, item_ver: string, more: object = {}): Promise<Any> =>
  resolve(s.store, ctx(), { id, decision, item_ver, ...more } as never);
const draft = (base_version: number | null, unit: string): Promise<Any> =>
  schemaDraft(s.store, ctx(), {
    document: {
      slot: "home",
      base_version,
      timezone: "UTC",
      tables: [
        {
          name: "plans",
          kind: "base",
          description: "a plan",
          time: { type: "state", granularity: "date" },
          fields: [
            { name: "x", type: "text", description: "x" },
            { name: "y", type: "quantity", unit, scale: 3, description: "y" },
          ],
        },
      ],
    },
  } as never);
const km = (value: string) => ({ value, unit: "km" });
const m = (value: string) => ({ value, unit: "m" });
/** Version 2, `y` in metres, confirmed: its migration built and switched. */
async function toMetres() {
  await draft(1, "m");
  const items: Any = await pending(s.store, ctx(), { type: "schema_change" } as never);
  const id = items.items[0].id;
  const r = await decide(id, "confirm", (await detail(id)).item_ver);
  expect(r.schema).toMatchObject({ switched: true, sv: 2 });
}
/** A plan from January on, `y` 1 km. */
async function plan() {
  await draft(null, "km");
  const a = await w([
    { intent: "insert", table: "plans", valid_from: "2026-01-01", set: { x: "a", y: km("1") } },
  ]);
  return { on: { table: "plans", entity: a.ops[0].target.entity }, ver: a.ops[0].ver as string };
}
const units = (x: unknown) => [...new Set(JSON.stringify(x).match(/"unit":"\w+"/g) ?? [])];

beforeAll(async () => {
  s = await openReusable("saveslot-pending-values-after-unit-change-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  await createTenant(s.store, ctx());
}, T);

describe("an item open across a change of unit", () => {
  it(
    "a conflict: its candidates, one merged in after the switch among them",
    async () => {
      const { on, ver } = await plan();
      const from = { valid_from: "2026-03-01" };
      await w([{ ...on, intent: "update", ver, ...from, set: { y: km("2") } }]);
      const c = await w([{ ...on, intent: "update", ver, ...from, set: { y: km("3") } }]);
      const id = c.pending[0].id;
      expect((await detail(id)).candidates.map((x: Any) => x.values)).toEqual([{ y: km("3") }]);
      await toMetres();
      const d = await detail(id);
      expect(d).toMatchObject({ status: "open", sv: 2 });
      expect(d.candidates.map((x: Any) => x.values)).toEqual([{ y: m("3000") }]);
      expect(units(d)).toEqual(['"unit":"m"']);

      const again = await w([{ ...on, intent: "update", ver, ...from, set: { y: m("4000") } }], 2);
      expect(again.pending[0]).toMatchObject({ id, merged: true });
      const both = await detail(id);
      expect(both.candidates.map((x: Any) => x.values)).toEqual([
        { y: m("3000") },
        { y: m("4000") },
      ]);
      expect(units(both)).toEqual(['"unit":"m"']);
      const taken = await decide(id, "take_candidate", both.item_ver, { candidate: 1 });
      expect(units(taken)).toEqual(['"unit":"m"']);
    },
    T,
  );

  it(
    "a write awaiting confirmation: what it proposes and what it would overwrite",
    async () => {
      const { on, ver } = await plan();
      const b = await w([
        { ...on, intent: "update", ver, valid_from: "2026-03-01", set: { y: km("2") } },
      ]);
      const c = await w([
        {
          ...on,
          intent: "update",
          ver: b.ops[0].ver,
          valid_from: "2026-02-01",
          valid_to: "2026-06-01",
          set: { y: km("5") },
        },
      ]);
      const id = c.pending[0].id;
      const was = await detail(id);
      expect(was.proposal.set).toEqual({ y: km("5") });
      expect(units(was)).toEqual(['"unit":"km"']);
      await toMetres();
      const d = await detail(id);
      expect(d).toMatchObject({ status: "open", sv: 2, type: "awaiting_confirmation" });
      expect(d.proposal.set).toEqual({ y: m("5000") });
      expect(d.impact.overwritten.map((x: Any) => x.value)).toEqual(
        was.impact.overwritten.map((x: Any) => m(String(Number(x.value.value) * 1000))),
      );
      expect(units(d)).toEqual(['"unit":"m"']);
    },
    T,
  );

  it(
    "an undo awaiting confirmation: what it would overwrite",
    async () => {
      const { on, ver } = await plan();
      const b = await w([
        {
          ...on,
          intent: "update",
          ver,
          valid_from: "2026-03-12",
          valid_to: "2026-05-11",
          set: { x: "c", y: km("2") },
          acknowledge: ["overwrite"],
        },
        { ...on, intent: "revoke", ver, valid_from: "2026-01-31", valid_to: "2026-04-01" },
      ]);
      const c = await w([
        {
          ...on,
          intent: "revoke",
          ver: b.ops[0].ver,
          valid_from: "2026-02-20",
          valid_to: "2026-04-01",
        },
        { ...on, revert: { undo: b.seq } },
      ]);
      const id = c.pending[0].id;
      await toMetres();
      const d = await detail(id);
      expect(d).toMatchObject({ status: "open", sv: 2, type: "awaiting_confirmation" });
      expect(
        d.impact.overwritten.filter((x: Any) => x.field === "y").map((x: Any) => x.value),
      ).toContainEqual(m("2000"));
      expect(units(d)).toEqual(['"unit":"m"']);
    },
    T,
  );

  it(
    "closed before the switch: in the version it was last open in",
    async () => {
      const { on, ver } = await plan();
      const from = { valid_from: "2026-03-01" };
      await w([{ ...on, intent: "update", ver, ...from, set: { y: km("2") } }]);
      const c = await w([{ ...on, intent: "update", ver, ...from, set: { y: km("3") } }]);
      const id = c.pending[0].id;
      await decide(id, "keep_effective", (await detail(id)).item_ver);
      await toMetres();
      const d = await detail(id);
      expect(d).toMatchObject({ status: "resolved", sv: 1 });
      expect(units(d)).toEqual(['"unit":"km"']);
    },
    T,
  );
});
