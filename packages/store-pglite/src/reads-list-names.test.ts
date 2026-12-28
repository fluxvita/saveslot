// Which reads the `slot` and `table` filters of `reads.list` keep (04-contract §17 `reads.list`, and
// the paragraph on `nearest`), over reads really made: of several slots at once, of tables that gave
// no row, of tables renamed or dropped since, and of a slot deleted whole. Fictional names and values.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  catalog,
  confirmSlotDeletion,
  createOpsContext,
  createTenant,
  loadRsql,
  pending,
  previewSlotDeletion,
  query,
  readsList,
  removeSlot,
  resolve,
  schemaDraft,
  sources,
  sql,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
let s: ReusableStore;
let dir: string;
let anchor: AnchorStore;
const ctx = () =>
  createOpsContext({
    tenant: `tn_${"7".repeat(26)}`,
    actor: `u_${"4".repeat(26)}`,
    trigger: null,
    task: null,
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: "2026-12-20T09:00:00.000Z",
    confirmation: null,
  });
const table = (name: string, id?: string) => ({
  ...(id === undefined ? {} : { id }),
  name,
  kind: "base",
  description: `one row of ${name}`,
  time: { type: "none" },
  fields: [{ name: "what", type: "text", required: true, description: "what it says" }],
});

beforeAll(async () => {
  await loadRsql();
  s = await openReusable("saveslot-reads-list-names-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
// Three slots, each with `notes` (a row in diary's and ledger's) and `blank`, which has no row.
beforeEach(async () => {
  await s.reset();
  dir = mkdtempSync(join(tmpdir(), "saveslot-reads-list-names-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  for (const slot of ["diary", "ledger", "other"])
    await schemaDraft(s.store, ctx(), {
      document: {
        slot,
        base_version: null,
        timezone: "UTC",
        tables: [table("notes"), table("blank")],
      },
    });
  for (const slot of ["diary", "ledger"])
    await write(s.store, ctx(), {
      sv: 1,
      evidence: [{ kind: "user_message", text: `${slot} as said` }],
      ops: [{ intent: "insert", table: `${slot}.notes`, set: { what: "as said" } }],
    } as never);
}, T);
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const list = (params: Record<string, unknown> = {}): Promise<Any> =>
  readsList(s.store, ctx(), { limit: 200, ...params } as never);
const run = (text: string) => sql(s.store, ctx(), { sql: text } as never);
const both = (a: string, b: string) => run(`SELECT what FROM ${a} UNION ALL SELECT what FROM ${b}`);
/** The code a call is refused with, and the nearest names given. */
const refused = (p: Promise<unknown>) =>
  p.then(
    () => "given",
    (e: { code?: string; detail?: { nearest?: string[] } }) => ({
      code: e.code,
      nearest: e.detail?.nearest,
    }),
  );
/** Switches `slot` to the tables given; what `extra` says besides. */
async function switchTo(slot: string, tables: unknown[], extra: Record<string, unknown> = {}) {
  const now = (await catalog(s.store, ctx(), { level: "schema", slot } as never)) as Any;
  const d = (await schemaDraft(s.store, ctx(), {
    document: { slot, base_version: now.sv, timezone: "UTC", tables, ...extra },
  } as never)) as Any;
  if (d.outcome === "pending")
    await resolve(s.store, ctx(), {
      id: d.item.id,
      decision: "confirm",
      item_ver: d.item.item_ver,
    } as never);
}
const tableId = async (slot: string, name: string): Promise<string> =>
  ((await catalog(s.store, ctx(), { level: "schema", slot } as never)) as Any).document.tables.find(
    (t: Any) => t.name === name,
  ).id;

describe("a read of several slots", () => {
  /** Whether the latest read is kept by each filter. */
  const keptBy = async (filters: Record<string, string>[]) => {
    const latest = (await list()).reads[0].read;
    const out: boolean[] = [];
    for (const f of filters) out.push((await list(f)).reads.some((r: Any) => r.read === latest));
    return out;
  };
  const slots = [{ slot: "diary" }, { slot: "ledger" }, { slot: "other" }];

  it.each([
    ["rows of both", "diary.notes", "ledger.notes"],
    ["rows of one, none of the other", "diary.notes", "ledger.blank"],
    ["no row of either", "diary.blank", "ledger.blank"],
  ])(
    "a statement, %s: in the list of each slot and table it read, of no other",
    async (_, a, b) => {
      await both(a, b);
      expect(await keptBy(slots)).toEqual([true, true, false]);
      const tables = ["diary.notes", "diary.blank", "ledger.notes", "ledger.blank", "other.notes"];
      expect(await keptBy(tables.map((t) => ({ table: t })))).toEqual(
        tables.map((t) => t === a || t === b),
      );
      const latest = (await readsList(s.store, ctx(), {
        slot: "ledger",
        per_connection: 1,
      } as never)) as Any;
      expect(latest.reads.map((r: Any) => r.operation)).toEqual(["sql"]);
    },
    T,
  );

  it(
    "a statement of one slot, a table of which gave no row: in that table's list",
    async () => {
      await both("ledger.notes", "ledger.blank");
      expect(await keptBy(slots)).toEqual([false, true, false]);
      expect(await keptBy([{ table: "ledger.notes" }, { table: "ledger.blank" }])).toEqual([
        true,
        true,
      ]);
    },
    T,
  );

  it(
    "a catalog of them all is in each, as a list of items, a list and a search of sources are",
    async () => {
      await catalog(s.store, ctx(), {});
      expect(await keptBy(slots)).toEqual([true, true, true]);
      await pending(s.store, ctx(), {});
      expect(await keptBy(slots)).toEqual([true, true, true]);
      await sources(s.store, ctx(), { mode: "list" } as never);
      expect(await keptBy(slots)).toEqual([true, true, true]);
      await sources(s.store, ctx(), { mode: "search", q: "marmalade" } as never);
      expect(await keptBy(slots)).toEqual([true, true, true]);
      // Never the text searched for.
      const shapes = await s.store.read(async (tx) =>
        (await tx.query<{ shape: string }>("SELECT shape FROM read_log")).rows.map((r) => r.shape),
      );
      expect(shapes.join()).not.toContain("marmalade");
      await sources(s.store, ctx(), { mode: "list", slot: "ledger" } as never);
      expect(await keptBy(slots)).toEqual([false, true, false]);
    },
    T,
  );
});

describe("a table renamed or dropped since it was read", () => {
  it(
    "is found by every name it had; dropped, it is listed by the last, with its ID",
    async () => {
      const id = await tableId("ledger", "notes");
      const blank = table("blank", await tableId("ledger", "blank"));
      await query(s.store, ctx(), { table: "ledger.notes" } as never);
      await both("ledger.notes", "diary.notes");
      await switchTo("ledger", [table("entries", id), blank]);
      for (const name of ["ledger.notes", "ledger.entries", "entries"]) {
        const r = await list({ table: name });
        expect(r.total).toBe(2);
        expect(r.reads[1].table).toBe("ledger.entries");
        expect(JSON.stringify(r)).not.toContain("dropped_table");
      }
      await switchTo("ledger", [blank], { drop_tables: ["entries"] });
      for (const name of ["ledger.notes", "ledger.entries", "entries"]) {
        const r = await list({ table: name });
        expect(r.total).toBe(2);
        expect(r.reads[1]).toMatchObject({ table: "ledger.entries", dropped_table: id });
        expect(r.reads[1].rows).toEqual([
          expect.objectContaining({
            target: expect.objectContaining({ table: "ledger.entries" }),
            dropped_table: id,
          }),
        ]);
        // The other slot's table is there still.
        const other = r.reads[0].rows.find((x: Any) => x.target.table === "diary.notes");
        expect(other).not.toHaveProperty("dropped_table");
      }
      expect(await refused(list({ table: "ledger.entris" }))).toMatchObject({
        code: "unknown_table",
        nearest: expect.arrayContaining(["ledger.entries"]),
      });
    },
    T,
  );

  it(
    "a name two tables had, one after the other, lists the reads of both, told apart",
    async () => {
      const id = await tableId("ledger", "notes");
      const blank = table("blank", await tableId("ledger", "blank"));
      await query(s.store, ctx(), { table: "ledger.notes" } as never);
      await switchTo("ledger", [blank], { drop_tables: ["notes"] });
      await switchTo("ledger", [blank, table("notes")]);
      await query(s.store, ctx(), { table: "ledger.notes" } as never);
      const r = await list({ table: "ledger.notes" });
      expect(r.reads.map((x: Any) => [x.table, x.dropped_table])).toEqual([
        ["ledger.notes", undefined],
        ["ledger.notes", id],
      ]);
    },
    T,
  );
});

it(
  "an empty slot removed: its reads are listed by its IDs, and the filters do not know its names",
  async () => {
    const id = await tableId("other", "notes");
    const { slots } = (await catalog(s.store, ctx(), {})) as Any;
    const other = slots.find((x: Any) => x.slot === "other").slot_id;
    await query(s.store, ctx(), { table: "other.notes" } as never);
    await removeSlot(s.store, ctx(), { slot_id: other } as never);
    const [latest] = (await list()).reads;
    expect(latest).toMatchObject({ operation: "query", slot: other, table: id });
    expect(latest).not.toHaveProperty("dropped_table");
    expect(await refused(list({ slot: "other" }))).toMatchObject({ code: "not_found" });
    expect(await refused(list({ table: "other.notes" }))).toMatchObject({ code: "unknown_table" });
  },
  T,
);

describe("a slot deleted whole, or in its grace period", () => {
  it.each([false, true])(
    "gives no name and no ID of it, and a read of another slot too is still that slot's (carried out: %s)",
    async (immediate) => {
      const slot = (await catalog(s.store, ctx(), {})) as Any;
      const diary = slot.slots.find((x: Any) => x.slot === "diary").slot_id as string;
      // Its table read had rows, the other slot's had none.
      await both("diary.notes", "ledger.blank");
      const mixed = (await list()).reads[0].read;
      await both("diary.notes", "diary.blank");
      const own = (await list()).reads[0].read;
      const { binding } = await previewSlotDeletion(s.store, ctx(), { slot_id: diary });
      await confirmSlotDeletion(s.store, anchor, ctx(), {
        binding,
        handle: "dc_diary",
        ...(immediate ? { immediate: true } : {}),
      } as never);

      for (const f of [{}, { slot: "ledger" }, { table: "ledger.blank" }, { table: "blank" }]) {
        const r = await list(f);
        const reads = r.reads.map((x: Any) => x.read);
        expect(reads).toContain(mixed);
        expect(reads).not.toContain(own);
        expect(JSON.stringify(r)).not.toContain("diary");
        expect(JSON.stringify(r)).not.toContain(diary);
        expect(JSON.stringify(r)).not.toContain("dropped_table");
      }
      expect(await refused(list({ slot: "diary" }))).toMatchObject({ code: "not_found" });
      const named = (await refused(list({ table: "diary.notes" }))) as Any;
      expect(named.code).toBe("unknown_table");
      expect(named.nearest.join()).not.toContain("diary");
    },
    T,
  );

  it(
    "deleted between two pages of another slot's reads, a later page is expired: they may have read it too",
    async () => {
      for (let i = 0; i < 2; i++) await both("diary.notes", "ledger.notes");
      const page = { slot: "ledger", limit: 1 };
      const first = await list(page);
      expect(first.total).toBeGreaterThan(1);
      const { slots } = (await catalog(s.store, ctx(), {})) as Any;
      const { binding } = await previewSlotDeletion(s.store, ctx(), {
        slot_id: slots.find((x: Any) => x.slot === "diary").slot_id,
      });
      await confirmSlotDeletion(s.store, anchor, ctx(), { binding, handle: "dc_diary" });
      expect(await refused(list({ ...page, position: first.next_position }))).toMatchObject({
        code: "handle_expired",
      });
    },
    T,
  );
});
