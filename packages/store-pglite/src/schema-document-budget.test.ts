// A draft whose schema document would not fit slot_definition's result over MCP is refused
// (04-contract `schema_draft` «too_large», `schema_document`), from the op every entry calls: a
// new slot past it, a change that takes a slot past it; and a slot already past it, as one made
// before the rule, is not held to it. Nothing is logged by a refusal. Fictional names.

import {
  catalog,
  createOpsContext,
  createTenant,
  issueConnection,
  readTail,
  renameConnection,
  schemaDraft,
} from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

/** The rule off, to make a slot past the budget as a version without it did. */
const rule = vi.hoisted(() => ({ off: false }));
vi.mock("../../kernel/src/ops/schema-document-budget.ts", async (original) => {
  const real = await original<typeof import("../../kernel/src/ops/schema-document-budget.ts")>();
  return {
    ...real,
    refuseTooLargeDocument: async (
      ...a: Parameters<typeof real.refuseTooLargeDocument>
    ): Promise<void> => {
      if (!rule.off) await real.refuseTooLargeDocument(...a);
    },
  };
});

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

/** The largest number of tables a new slot named `slot` may have, made by `as`. */
async function largestOnce(as: string, slot: string): Promise<number> {
  for (let n = 40; n > 0; n--) {
    try {
      await schemaDraft(s.store, ctx(as), { document: { ...doc(n), slot } });
      return n;
    } catch (e) {
      expect(e).toMatchObject({ code: "too_large" });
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
    "who set the slot's policy, and what they are called, takes nothing of its room",
    async () => {
      const c = await issueConnection(s.store, ctx(), {
        name: "short",
        via: "token",
        scopes: ["saveslot.read", "saveslot.write", "saveslot.schema"],
      } as never);
      const n = await largest(c.id);
      // The same number of tables fits whoever made the slot: the measure is the document's.
      expect(n).toBe(await largestOnce(USER, "big2"));
      // The policy's setter renamed, long: a change of the same size is still taken.
      await renameConnection(s.store, ctx(), { id: c.id as never, name: "n".repeat(1_000) });
      const d = ((await catalog(s.store, ctx(), { level: "schema", slot: "big" })) as Any).document;
      const same = structuredClone(d);
      same.tables[0].description = `${same.tables[0].description.slice(0, -1)}x`;
      const r = (await schemaDraft(s.store, ctx(), { document: same })) as Any;
      expect(r.changes.map((x: Any) => x.change)).toEqual(["change_description"]);
    },
    T,
  );

  describe("a slot already past it", () => {
    const now = async () =>
      ((await catalog(s.store, ctx(), { level: "schema", slot: "big" })) as Any).document;
    const draft = async (document: Any) => (await schemaDraft(s.store, ctx(), { document })) as Any;
    beforeEach(async () => {
      rule.off = true;
      try {
        await draft(doc(40));
      } finally {
        rule.off = false;
      }
      expect(JSON.stringify(await now()).length).toBeGreaterThan(RESULT_BUDGET);
    }, T);

    it(
      "takes a new table, and a trim that leaves it past the budget",
      async () => {
        const d = await now();
        const grown = await draft({ ...d, tables: [...d.tables, table(99)] });
        expect(grown.changes.map((x: Any) => x.change)).toEqual(["add_table"]);
        const wide = await now();
        expect(wide.tables).toHaveLength(41);
        wide.tables[0].description = "table 0";
        const trimmed = await draft(wide);
        expect(trimmed.changes.map((x: Any) => x.change)).toEqual(["change_description"]);
        const after = await now();
        expect(after.tables[0].description).toBe("table 0");
        expect(JSON.stringify(after).length).toBeGreaterThan(RESULT_BUDGET);
      },
      T,
    );

    it(
      "takes a draft of the same size when its version gains a digit",
      async () => {
        for (let v = 1; v < 10; v++) {
          const d = await now();
          expect(d.base_version).toBe(v);
          d.tables[0].description = `${d.tables[0].description.slice(0, -1)}${v}`;
          await draft(d);
        }
        expect((await now()).base_version).toBe(10);
      },
      T,
    );
  });
});
