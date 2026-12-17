// `lookup`'s conditions through the whole call (04-contract §10 `lookup` «Words are matched against four things»):
// at most one per word. A word that is a value of one enum field gives that field's `IN` in the
// statements; a word that is a value of two enum fields of the table gives none, and the call
// still answers. `conditionsOf` alone is covered in the kernel; this holds that the statements use
// it. Fictional names and values.

import {
  createOpsContext,
  createTenant,
  loadRsql,
  lookup,
  resolve,
  schemaDraft,
} from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"5".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const NOW = "2026-12-07T03:00:00.000Z";
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

// "train" is a value of both `mode` and `topic`; "bus" only of `mode`.
const TRIPS = {
  name: "trips",
  kind: "base",
  description: "one row per trip",
  time: { type: "none" },
  fields: [
    { name: "mode", type: "enum", description: "how", values: ["train", "bus"] },
    { name: "topic", type: "enum", description: "what for", values: ["train", "rest"] },
    { name: "note", type: "text", description: "a remark" },
  ],
};

let s: ReusableStore;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: null,
    visibility: { kind: "all" } as never,
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: NOW,
    confirmation: null,
  });
const ask = (about: string): Promise<Any> => lookup(s.store, ctx(), { about });

beforeAll(async () => {
  await loadRsql();
  s = await openReusable("saveslot-lookup-conditions-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  await createTenant(s.store, ctx());
  const d: Any = await schemaDraft(s.store, ctx(), {
    document: { slot: "travel", base_version: null, timezone: "Asia/Shanghai", tables: [TRIPS] },
  });
  if (d.outcome === "pending")
    await resolve(s.store, ctx(), {
      id: d.item.id,
      decision: "confirm",
      item_ver: d.item.item_ver,
    });
}, T);

describe("lookup's conditions, at most one per word", () => {
  it(
    "a word that is a value of two fields: answered, and no condition in the statements",
    async () => {
      const r = await ask("train");
      expect(r.status).toBe("answered");
      expect(r.table).toBe("travel.trips");
      expect(r.filters ?? []).toEqual([]);
      expect(r.queries.summary.sql).not.toContain(" IN ");
      expect(r.queries.summary.params).toEqual([]);
      expect(r.queries.rows.sql).not.toContain(" IN ");
    },
    T,
  );

  it(
    "a word on one field gives its IN, beside a word on two that gives none",
    async () => {
      const r = await ask("train bus");
      expect(r.status).toBe("answered");
      expect(r.filters).toEqual([{ field: "mode", values: ["bus"] }]);
      expect(r.queries.summary.sql).toContain(" IN ");
      expect(r.queries.summary.params).toEqual(["bus"]);
      expect(r.queries.rows.params).toEqual(["bus"]);
    },
    T,
  );
});
