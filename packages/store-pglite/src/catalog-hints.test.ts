// The hints of `catalog`'s `list` level on PGlite (04-contract §10 `catalog`, «Hints at the list level»;
// 04-contract-types §4.2 `hints`), and `lookup` matching the values of counted `text` fields by the
// same rule (04-contract §10 `lookup`): which fields count, the order of the common values, the
// latest record not after today, the order of magnitude of rows, none for a slot without rows; a
// payee in the user's words finds its table and gives its condition; tables tied on a value give
// `ambiguous`, recorded as `catalog` is. Fictional data.

import {
  appendOperation,
  applyEvents,
  catalog,
  compileNewSlot,
  createOpsContext,
  createTenant,
  eventsOf,
  loadRsql,
  readBufferOf,
  write,
} from "@fluxvita/saveslot-kernel";
import { createSlotEvents, lookupInTx, SLOT } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setHintsForEvals } from "../../kernel/src/read/hints.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"8".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const NOW = "2026-11-05T03:30:00.000Z";

const DOCUMENT = {
  slot: "ledger",
  base_version: null,
  timezone: "Asia/Shanghai",
  tables: [
    {
      name: "expenses",
      kind: "base",
      description: "one row per expense",
      aliases: ["spending", "花销"],
      time: { type: "event", field: "date" },
      fields: [
        { name: "date", type: "date", required: true, description: "the day" },
        { name: "category", type: "enum", description: "kind", values: ["food", "rent"] },
        { name: "payee", type: "text", description: "paid to" },
        { name: "note", type: "text", description: "free text" },
        { name: "amount", type: "integer", description: "how much" },
      ],
    },
    {
      name: "refunds",
      kind: "base",
      description: "one row per refund",
      time: { type: "event", field: "date" },
      fields: [
        { name: "date", type: "date", required: true, description: "the day" },
        { name: "payee", type: "text", description: "refunded by" },
      ],
    },
    {
      name: "settings",
      kind: "base",
      description: "timeless",
      time: { type: "none" },
      fields: [{ name: "key", type: "text", required: true, description: "a key" }],
    },
  ],
};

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
    now: `2026-11-05T03:${String(++minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });
const list = async () =>
  (await catalog(s.store, ctx(), {})) as unknown as {
    slots: { slot: string; hints?: Record<string, unknown> }[];
    hints_omitted?: number;
  };
const lookup = (about: string) =>
  s.store.read((tx) =>
    lookupInTx(tx, {
      actor: USER as never,
      task: null,
      now: NOW as never,
      visibility: { kind: "all" },
      params: { about },
      newRead: () => `rd_${String(++minute).padStart(16, "0")}` as never,
    }),
  );

beforeAll(async () => {
  await loadRsql();
  s = await openReusable("saveslot-catalog-hints-", { buffered: true });
  await s.reset();
  readBufferOf(s.store).take();
  await createTenant(s.store, ctx());
  const compiled = compileNewSlot({
    document: structuredClone(DOCUMENT),
    slotId: SLOT,
    nextTableNumber: 1,
    nextRuleNumber: 1,
    existingSlotNames: [],
  });
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.error));
  const events = createSlotEvents({
    compiled: compiled.compiled as never,
    changes: compiled.changes as never,
  });
  (events[0] as { blocks: Record<string, unknown> }).blocks["draft"] = structuredClone(DOCUMENT);
  await s.store.write(async (tx) => {
    const op = await appendOperation(tx, {
      actor: USER as never,
      now: "2026-11-05T00:00:30.000Z" as never,
      events,
    });
    await applyEvents(tx, eventsOf(op));
  });
}, T);
afterAll(async () => {
  await s?.close();
}, T);

describe("hints at the list level", () => {
  it("none for a slot whose base tables have no rows", async () => {
    expect((await list()).slots[0]).not.toHaveProperty("hints");
  });

  it(
    "common values by count, then recency, then code point; the latest not after today; rows",
    async () => {
      const ops = Array.from({ length: 12 }, (_, k) => {
        const i = k + 1;
        return {
          intent: "insert",
          table: "expenses",
          set: {
            // 盒马鲜生 and Uber come 3 times each: 盒马鲜生's rows are the latest, so it comes first
            // (row IDs are random, so a tie on the date would not be a fixed order).
            date: i >= 7 && i <= 9 ? "2026-11-04" : `2026-11-0${1 + (i % 3)}`,
            category: i <= 8 ? "food" : "rent",
            payee: i <= 6 ? "Hema" : i <= 9 ? "盒马鲜生" : "Uber",
            note: `n${i}`,
            amount: i,
          },
        };
      });
      // A planned expense after today: counted in the values, not in `latest`.
      ops.unshift({
        intent: "insert",
        table: "expenses",
        set: { date: "2026-12-01", category: "rent", payee: "Hema", note: "plan", amount: 1 },
      });
      await write(s.store, ctx(), { sv: 1, ops });
      await write(s.store, ctx(), {
        sv: 1,
        ops: [{ intent: "insert", table: "settings", set: { key: "a" } }],
      });
      const [slot] = (await list()).slots;
      // `note` repeats nothing (13 distinct of 13), `key` has one value: neither counts.
      expect(slot?.hints).toEqual({
        common: ["food", "Hema", "rent", "盒马鲜生", "Uber"],
        latest: "2026-11-04",
        rows_about: "10+",
      });
    },
    T,
  );
});

describe("lookup matches the values of counted text fields", () => {
  it("a payee in the words finds its table, and is its condition", async () => {
    const { result } = await lookup("Hema this month");
    expect(result.status).toBe("answered");
    if (result.status !== "answered") return;
    expect(result.table).toBe("ledger.expenses");
    expect(result.matched).toContainEqual({
      term: "Hema",
      kind: "text_value",
      table: "ledger.expenses",
      field: "payee",
      value: "Hema",
    });
    expect(result.filters).toEqual([{ field: "payee", values: ["Hema"] }]);
  });

  it("a value inside a Han run of the words matches; a part of a value does not", async () => {
    const { result } = await lookup("盒马鲜生的账");
    expect(result.status).toBe("answered");
    if (result.status === "answered")
      expect(result.filters).toEqual([{ field: "payee", values: ["盒马鲜生"] }]);
    expect((await lookup("盒马")).result.status).toBe("no_match");
  });

  it("a text field that does not count is not matched", async () => {
    expect((await lookup("n7")).result.status).toBe("no_match");
  });
});

describe("an ambiguous answer on text values", () => {
  it("is recorded once as catalog is: the candidate tables' IDs, not the words", async () => {
    // "Uber" now counts in refunds too: the two tables tie on it.
    await write(s.store, ctx(), {
      sv: 1,
      ops: Array.from({ length: 10 }, (_, k) => ({
        intent: "insert",
        table: "refunds",
        set: { date: `2026-11-0${1 + (k % 4)}`, payee: "Uber" },
      })),
    });
    const out = await lookup("Uber");
    expect(out.result.status).toBe("ambiguous");
    if (out.result.status !== "ambiguous") return;
    expect(out.result.candidates.map((c) => c.table)).toEqual([
      "ledger.expenses",
      "ledger.refunds",
    ]);
    expect(out.entries).toHaveLength(1);
    const [entry] = out.entries;
    expect(entry).toMatchObject({ operation: "catalog", rows: [], coarse: [], lastRead: [] });
    const shape = JSON.parse(entry?.shape ?? "{}") as { slots: string[]; tables: string[] };
    expect(shape.slots).toEqual([SLOT]);
    expect(shape.tables).toHaveLength(2);
    expect(JSON.stringify(out.entries)).not.toContain("Uber");
  });

  it("no_match is not recorded", async () => {
    expect((await lookup("weather")).entries).toEqual([]);
  });
});

describe("the eval runner's switch", () => {
  it("off: no hints, and lookup takes no text values; on again: both", async () => {
    setHintsForEvals(false);
    try {
      expect((await list()).slots[0]).not.toHaveProperty("hints");
      expect((await lookup("Hema")).result.status).toBe("no_match");
    } finally {
      setHintsForEvals(true);
    }
    expect((await list()).slots[0]).toHaveProperty("hints");
    expect((await lookup("Hema")).result.status).toBe("answered");
  });
});
