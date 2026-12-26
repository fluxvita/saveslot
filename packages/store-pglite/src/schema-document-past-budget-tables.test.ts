// A slot whose schema document is past slot_definition's result over MCP takes a table on the
// document without its tables (03-data-model/07 «Schema document format»: a table not listed does
// not change; 05-surfaces «Result budget»: what `too_large` gives for such a slot): seventy-odd
// linked tables, made as a version without the rule on a document's size did, and a draft of the
// slot level with the new table alone. The new table is added; the other tables and the slot's
// description stay as they were. Fictional names.

import {
  catalog,
  createOpsContext,
  createTenant,
  type LinkedProvider,
  linkedProviders,
  schemaDraft,
} from "@fluxvita/saveslot-kernel";
import { unsupportedProvider } from "@fluxvita/saveslot-kernel/testing";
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
const TENANT = `tn_${"5".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
/** The result budget over MCP, in bytes (05 §3; contract-core RESULT_BUDGET). */
const RESULT_BUDGET = 36_000;
const LINKED = 75;
const DESCRIPTION = "what the watch measures, one slot for all of it";
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

/** A provider that resolves every target to one event table. */
const provider: LinkedProvider = {
  ...unsupportedProvider(),
  resolve: async () => ({
    outcome: "resolved",
    resolution: {
      fields: [{ name: "at", type: "zoned_datetime", description: "when it was measured" }],
      time: { type: "event", field: "at" },
      structure_version: "1",
    },
  }),
};
const providers = linkedProviders({ channels: provider });

let s: ReusableStore;
let minute = 0;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: null,
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-12-07T03:${String(++minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });
const draft = async (document: unknown): Promise<Any> =>
  schemaDraft(s.store, ctx(), { document }, { linked: providers });
const now = async (): Promise<Any> =>
  ((await catalog(s.store, ctx(), { level: "schema", slot: "watch" })) as Any).document;

/** A linked table of about six hundred bytes in the document. */
const linked = (i: number) => ({
  name: `watch_${i}`,
  kind: "linked",
  description: `readings ${i} from the watch `.padEnd(480, "r"),
  link: { provider: "channels", target: `watch/t${i}` },
});

beforeAll(async () => {
  s = await openReusable("saveslot-schema-document-past-budget-tables-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  await createTenant(s.store, ctx());
  rule.off = true;
  try {
    await draft({
      slot: "watch",
      base_version: null,
      timezone: "Asia/Shanghai",
      description: DESCRIPTION,
      tables: Array.from({ length: LINKED }, (_, i) => linked(i)),
    });
  } finally {
    rule.off = false;
  }
}, T);

describe("a slot past slot_definition's budget, given a table on its document without tables", () => {
  it(
    "adds the table; the other tables and the description stay",
    async () => {
      const before = await now();
      expect(before.tables).toHaveLength(LINKED);
      expect(JSON.stringify(before).length).toBeGreaterThan(RESULT_BUDGET);
      // What too_large gives over MCP for it: the document without `tables`.
      const { tables: _, ...head } = before;
      expect(Object.keys(head).sort()).toEqual(["base_version", "description", "slot", "timezone"]);
      const r = await draft({
        ...head,
        tables: [
          {
            name: "meals",
            kind: "base",
            description: "one row per meal",
            time: { type: "event", field: "date" },
            fields: [
              { name: "date", type: "date", required: true, description: "the day" },
              { name: "what", type: "text", required: true, description: "what was eaten" },
            ],
          },
        ],
      });
      expect(r.changes.map((c: Any) => c.change)).toEqual(["add_table"]);
      const after = await now();
      expect(after.description).toBe(DESCRIPTION);
      expect(after.tables.map((t: Any) => t.name)).toEqual([
        ...before.tables.map((t: Any) => t.name),
        "meals",
      ]);
      expect(after.tables.slice(0, LINKED)).toEqual(before.tables);
    },
    T,
  );
});
