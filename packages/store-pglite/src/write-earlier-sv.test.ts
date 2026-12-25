// A write at an earlier `sv`, after a schema switch, applied in the current version's shape
// (03-data-model/07-schema-evolution.md «Principles»): the pipeline gives apply the slot's versions
// it read (write/derive-step.ts `known`), and they are the current version and its definition, not
// the request's. An update at version 1 of a row last written at version 2 keeps the field version 2
// added. Fictional names.

import {
  catalog,
  createOpsContext,
  createTenant,
  query,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"8".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;

const NOTES = {
  name: "notes",
  kind: "base",
  description: "one row per note",
  time: { type: "none" },
  fields: [{ name: "a", type: "text", description: "first" }],
};

let s: ReusableStore;
let minute = 0;
const ctx = (task: string | null = null) =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task,
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-11-05T03:${String(++minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const w = (params: unknown): Promise<Any> => write(s.store, ctx("w"), params);

beforeAll(async () => {
  s = await openReusable("saveslot-write-earlier-sv-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx("schema"), {
    document: { slot: "ledger", base_version: null, timezone: "Asia/Shanghai", tables: [NOTES] },
  });
}, T);

describe("a write at an earlier sv after a switch", () => {
  it(
    "updates a row written at the current version in the current version's shape",
    async () => {
      const c = (await catalog(s.store, ctx("schema"), { level: "schema", slot: "ledger" })) as Any;
      const id = c.document.tables.find((t: Any) => t.name === "notes").id;
      // Version 2 adds `b`.
      const d = (await schemaDraft(s.store, ctx("schema"), {
        document: {
          slot: "ledger",
          base_version: 1,
          timezone: "Asia/Shanghai",
          tables: [
            {
              ...NOTES,
              id,
              fields: [
                { ...NOTES.fields[0], id: "f1" },
                { name: "b", type: "text", description: "second" },
              ],
            },
          ],
        },
      })) as Any;
      if (d.outcome === "pending") {
        await resolve(s.store, ctx("schema"), {
          id: d.item.id,
          decision: "confirm",
          item_ver: d.item.item_ver,
        });
      }
      const at2 = await w({
        sv: 2,
        ops: [{ intent: "insert", table: "notes", set: { a: "x", b: "kept" } }],
      });
      expect(at2.status).toBe("saved");

      // At version 1, which has no `b`: the row's `b` written at version 2 stays.
      const at1 = await w({
        sv: 1,
        ops: [
          {
            intent: "update",
            table: "notes",
            row: at2.ops[0].target.row,
            ver: at2.ops[0].ver,
            set: { a: "y" },
          },
        ],
      });
      expect(at1.status).toBe("saved");
      const read = await query(s.store, ctx("r"), { table: "notes" });
      expect(read.rows.map((x: Any) => x.values)).toEqual([{ a: "y", b: "kept" }]);
    },
    T,
  );
});
