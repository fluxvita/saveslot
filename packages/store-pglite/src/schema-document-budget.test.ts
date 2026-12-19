// A draft whose schema document would not fit slot_definition's result over MCP is refused
// (04-contract `schema_draft` «too_large», `schema_document`), from the op every entry calls: a
// new slot past it, a change that takes a slot past it; and a slot already past it (here by its
// policy's setter's new, long name) can still be trimmed, while a draft that grows it is refused.
// Nothing is logged by a refusal. Fictional names.

import {
  catalog,
  createOpsContext,
  createTenant,
  issueConnection,
  readTail,
  renameConnection,
  schemaDraft,
} from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"8".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
/** The result budget over MCP, in bytes (05 §3; contract-core RESULT_BUDGET). */
const RESULT_BUDGET = 36_000;

let s: ReusableStore;
let minute = 0;
const ctx = (actor: string = USER) =>
  createOpsContext({
    tenant: TENANT,
    actor,
    trigger: null,
    task: null,
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-11-05T03:${String(++minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const tail = async () => s.store.read(async (tx) => (await readTail(tx))?.seq ?? 0);

/** A table of about a kilobyte and a half. */
const table = (i: number) => ({
  name: `t${i}`,
  kind: "base",
  description: `table ${i} `.padEnd(500, "d"),
  time: { type: "none" },
  fields: [{ name: "a", type: "text", description: `field of ${i} `.padEnd(500, "e") }],
});
const doc = (n: number, base: number | null = null) => ({
  slot: "big",
  base_version: base,
  timezone: "UTC",
  tables: Array.from({ length: n }, (_, i) => table(i)),
});

beforeAll(async () => {
  s = await openReusable("saveslot-schema-document-budget-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  await createTenant(s.store, ctx());
}, T);

/** The largest number of tables a new slot may have here, found by trying. */
async function largest(as: string): Promise<number> {
  for (let n = 40; n > 0; n--) {
    const before = await tail();
    try {
      await schemaDraft(s.store, ctx(as), { document: doc(n) });
      return n;
    } catch (e) {
      expect(e).toMatchObject({
        code: "too_large",
        detail: { reason: "schema_document", limit_bytes: RESULT_BUDGET },
      });
      // A refusal logs nothing.
      expect(await tail()).toBe(before);
    }
  }
  throw new Error("no slot fits");
}

describe("a schema document over slot_definition's result (too_large, schema_document)", () => {
  it(
    "a new slot past it is refused, the largest that fits is taken; a change past it is refused",
    async () => {
      const n = await largest(USER);
      expect(n).toBeGreaterThan(10);
      expect(n).toBeLessThan(40);
      const d = ((await catalog(s.store, ctx(), { level: "schema", slot: "big" })) as Any).document;
      // One table more: refused, with the measure it would have, past the budget.
      const before = await tail();
      const grown = { ...d, tables: [...d.tables, table(99)] };
      const refused = await schemaDraft(s.store, ctx(), { document: grown }).catch((e) => e);
      expect(refused).toMatchObject({
        code: "too_large",
        detail: { reason: "schema_document", limit_bytes: RESULT_BUDGET },
      });
      expect(refused.detail.actual_bytes).toBeGreaterThan(RESULT_BUDGET);
      expect(await tail()).toBe(before);
    },
    T,
  );

  it(
    "a slot already past it can be trimmed; a draft that grows it is refused",
    async () => {
      const c = await issueConnection(s.store, ctx(), {
        name: "short",
        via: "token",
        scopes: ["saveslot.read", "saveslot.write", "saveslot.schema"],
      } as never);
      const n = await largest(c.id);
      // The policy's setter renamed, long: the slot's document is now past the budget by the
      // measure, though nothing of it changed.
      await renameConnection(s.store, ctx(), { id: c.id as never, name: "n".repeat(1_000) });
      const d = ((await catalog(s.store, ctx(), { level: "schema", slot: "big" })) as Any).document;
      // Past it now: a short alias more is refused.
      const longer = structuredClone(d);
      longer.tables[0].aliases = ["x"];
      await expect(schemaDraft(s.store, ctx(), { document: longer })).rejects.toMatchObject({
        code: "too_large",
        detail: { reason: "schema_document" },
      });
      // Trimmed: one table dropped, smaller than now, taken though still past the budget.
      const trimmed = { ...d, tables: d.tables.slice(1), drop_tables: [d.tables[0].name] };
      const r = (await schemaDraft(s.store, ctx(), { document: trimmed })) as Any;
      expect(r.changes.map((x: Any) => x.change)).toEqual(["drop_table"]);
      // Grown: refused.
      const now = ((await catalog(s.store, ctx(), { level: "schema", slot: "big" })) as Any)
        .document;
      const before = await tail();
      await expect(
        schemaDraft(s.store, ctx(), { document: { ...now, tables: [...now.tables, table(99)] } }),
      ).rejects.toMatchObject({ code: "too_large", detail: { reason: "schema_document" } });
      expect(await tail()).toBe(before);
      expect(n).toBeGreaterThan(10);
    },
    T,
  );
});
