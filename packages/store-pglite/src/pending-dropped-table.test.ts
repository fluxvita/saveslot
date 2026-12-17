// A closed item on a table a schema switch dropped since (04-contract `pending`; 03-data-model/05-time
// «The return contract»: a table deleted since is taken by that version's definition too): listed, and its detail
// read in the version it was last open in, from that version's definition and physical table. Who
// sees it is judged by the table's ID, the drop changing nothing of it (04-write-and-read «Visible scope»).
// Fictional data.

import {
  catalog,
  createOpsContext,
  createTenant,
  pending,
  ReadError,
  resolve,
  schemaDraft,
  type Visibility,
  write,
} from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"7".repeat(26)}`;
const USER = `u_${"2".repeat(26)}`;

const text = (name: string) => ({ name, type: "text", description: name });
const RUNS = {
  name: "runs",
  kind: "base",
  description: "one row per run",
  time: { type: "none" },
  fields: [text("route")],
};
const NOTES = {
  name: "notes",
  kind: "base",
  description: "notes",
  time: { type: "none" },
  fields: [text("body")],
};

let s: ReusableStore;
let minute = 0;
const ctx = (visibility: Visibility = { kind: "all" }) =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: "w",
    visibility,
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-11-14T09:${String(++minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
let n = 0;
const w = (op: Record<string, unknown>, sv = 1): Promise<Any> =>
  write(s.store, ctx(), {
    sv,
    evidence: [{ kind: "user_message", text: `said ${++n}` }],
    idempotency_key: `k-${n}`,
    ops: [op],
  });
const refusal = (p: Promise<unknown>) =>
  p.then(
    () => "answered",
    (e: unknown) => {
      if (!(e instanceof ReadError)) throw e;
      return { code: e.code, detail: e.detail };
    },
  );

beforeAll(async () => {
  s = await openReusable("saveslot-pending-dropped-table-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  n = 0;
  await createTenant(s.store, ctx());
}, T);

describe("a closed item on a table dropped since", () => {
  it(
    "is listed and read in its version, by that version's definition; a range by table sees it by its ID",
    async () => {
      const created = (await schemaDraft(s.store, ctx(), {
        document: { slot: "home", base_version: null, timezone: "UTC", tables: [RUNS, NOTES] },
      })) as Any;
      const c = (await catalog(s.store, ctx(), { level: "schema", slot: "home" })) as Any;
      const idOf = (name: string) => c.document.tables.find((t: Any) => t.name === name).id;
      const first = await w({ table: "notes", intent: "insert", set: { body: "draft" } });
      const row = first.ops[0].target.row as string;
      const ver = first.ops[0].ver as string;
      await w({ table: "notes", intent: "update", row, ver, set: { body: "kept" } });
      // A second write from the same ver: a candidate, and its item.
      const second = await w({
        table: "notes",
        intent: "update",
        row,
        ver,
        set: { body: "other" },
      });
      const item = second.pending?.[0];
      expect(item?.id).toBeDefined();
      await resolve(s.store, ctx(), {
        id: item.id,
        decision: "keep_effective",
        item_ver: item.item_ver,
      } as never);
      const before = (await pending(s.store, ctx(), { id: item.id })) as Any;
      expect(before.sv).toBe(1);

      // The table dropped by a switch.
      const d = (await schemaDraft(s.store, ctx(), {
        document: {
          slot: "home",
          base_version: 1,
          timezone: "UTC",
          tables: [RUNS],
          drop_tables: ["notes"],
        },
      })) as Any;
      if (d.outcome === "pending") {
        await resolve(s.store, ctx(), {
          id: d.item.id,
          decision: "confirm",
          item_ver: d.item.item_ver,
        } as never);
      }
      const now = (await catalog(s.store, ctx(), { level: "schema", slot: "home" })) as Any;
      expect(now.document.tables.map((t: Any) => t.name)).toEqual(["runs"]);

      // Listed, and its detail as it was before the drop: version 1, the table by its name then.
      const listed = (await pending(s.store, ctx(), { status: "all" })) as Any;
      expect(listed.items.map((x: Any) => [x.id, x.sv])).toContainEqual([item.id, 1]);
      const detail = (await pending(s.store, ctx(), { id: item.id })) as Any;
      expect(detail).toEqual(before);
      expect(detail.target.table).toBe("home.notes");

      // A range by table: by the dropped table's ID, as before the drop.
      const scoped = (tables: string[]): Visibility => ({
        kind: "scoped",
        slots: [
          { slot: created.slot_id, tables: tables.map((table) => ({ table: table as never })) },
        ],
      });
      const withNotes = scoped([idOf("runs"), idOf("notes")]);
      expect((await pending(s.store, ctx(withNotes), { id: item.id })) as Any).toEqual(before);
      expect(
        ((await pending(s.store, ctx(withNotes), { status: "all" })) as Any).items.map(
          (x: Any) => x.id,
        ),
      ).toContain(item.id);
      const runsOnly = scoped([idOf("runs")]);
      expect(await refusal(pending(s.store, ctx(runsOnly), { id: item.id }))).toEqual(
        await refusal(pending(s.store, ctx(runsOnly), { id: `pi_${"0".repeat(16)}` })),
      );
      expect(
        ((await pending(s.store, ctx(runsOnly), { status: "all" })) as Any).items.map(
          (x: Any) => x.id,
        ),
      ).not.toContain(item.id);
    },
    T,
  );
});
