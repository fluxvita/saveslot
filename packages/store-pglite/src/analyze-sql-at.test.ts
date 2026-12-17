// SQL analysis with one slot bound at an earlier version, and the name changes of a schema draft
// (02-architecture §4 «Contract operations and internal operations»: `analyzeSql` `at`,
// `draftNameChanges`). The service binds an Artifact's queries at a draft's base version and
// compares what they resolve to with what the draft drops or renames (12-artifacts/04-lifecycle §5).
// Fictional names.

import {
  analyzeSql,
  catalog,
  createOpsContext,
  createTenant,
  draftNameChanges,
  loadRsql,
  resolve,
  schemaDraft,
  UnknownVersion,
} from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"8".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;

const EXPENSES = {
  name: "expenses",
  kind: "base",
  description: "one row per expense",
  time: { type: "none" },
  fields: [
    { name: "label", type: "text", description: "what for" },
    { name: "note", type: "text", description: "a remark" },
  ],
};
const SETTINGS = {
  name: "settings",
  kind: "base",
  description: "one row per setting",
  time: { type: "none" },
  fields: [{ name: "key", type: "text", required: true, description: "the setting" }],
};
const RUNS = {
  name: "runs",
  kind: "base",
  description: "one row per run",
  time: { type: "none" },
  fields: [{ name: "km", type: "text", description: "the distance" }],
};

let s: ReusableStore;
let minute = 0;
const ctx = (visibility: unknown = { kind: "all" }) =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: "schema",
    visibility: visibility as never,
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-11-05T03:${String(++minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const draft = (document: unknown): Promise<Any> => schemaDraft(s.store, ctx(), { document });
/** Submits `document` and, when it waits, confirms it: the slot's next version. Its receipt. */
async function change(document: unknown): Promise<Any> {
  const d = await draft(document);
  if (d.outcome === "pending")
    await resolve(s.store, ctx(), {
      id: d.item.id,
      decision: "confirm",
      item_ver: d.item.item_ver,
    });
  return d;
}
const slotId = async (name: string): Promise<string> =>
  ((await catalog(s.store, ctx(), { level: "schema", slot: name })) as Any).document.slot_id ??
  ((await catalog(s.store, ctx(), { level: "list" })) as Any).slots.find(
    (x: Any) => x.slot === name,
  ).slot_id;
const tableId = async (slot: string, name: string): Promise<string> =>
  ((await catalog(s.store, ctx(), { level: "schema", slot })) as Any).document.tables.find(
    (t: Any) => t.name === name,
  ).id;
/** `expenses` of the ledger at `base`, its fields named as given (IDs kept). */
const expensesAs = async (base: number, label: string, note: string, extra: object = {}) => ({
  slot: "ledger",
  base_version: base,
  timezone: "Asia/Shanghai",
  tables: [
    {
      ...EXPENSES,
      id: await tableId("ledger", "expenses"),
      fields: [
        { ...EXPENSES.fields[0], id: "f1", name: label },
        { ...EXPENSES.fields[1], id: "f2", name: note },
      ],
      ...extra,
    },
  ],
});
/** `expenses` of the ledger at `base` without `note` (dropped). */
const withoutNote = async (base: number) => {
  const d = await expensesAs(base, "label", "note");
  const [t] = d.tables;
  return { ...d, tables: [{ ...t, fields: [t?.fields[0]], drop_fields: ["note"] }] };
};
const at = (slot: string, sv: number) => ({ slot: slot as `sl_${string}`, sv });
const analyze = (sql: string, o: { at?: ReturnType<typeof at>; visibility?: unknown } = {}) =>
  analyzeSql(s.store, ctx(o.visibility), { sql, paramCount: 0, ...(o.at ? { at: o.at } : {}) });
const refusal = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
  } catch (e) {
    return (e as { code?: string; name: string }).code ?? (e as Error).name;
  }
  return "bound";
};

let LEDGER: string;
let HEALTH: string;

beforeAll(async () => {
  await loadRsql();
  s = await openReusable("saveslot-analyze-sql-at-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  await createTenant(s.store, ctx());
  await draft({
    slot: "ledger",
    base_version: null,
    timezone: "Asia/Shanghai",
    tables: [EXPENSES, SETTINGS],
  });
  await draft({ slot: "health", base_version: null, timezone: "Asia/Shanghai", tables: [RUNS] });
  LEDGER = await slotId("ledger");
  HEALTH = await slotId("health");
}, T);

describe("analyzeSql bound at an earlier version (`at`)", () => {
  it(
    "binds the slot as it was: a field dropped since resolves there and not now",
    async () => {
      await change(await withoutNote(1));
      const sql = "SELECT note FROM expenses";
      expect(await refusal(analyze(sql))).toBe("sql_rejected");
      expect((await analyze(sql, { at: at(LEDGER, 1) })).fields).toEqual([
        { slot: LEDGER, table: await tableId("ledger", "expenses"), field: "f2" },
      ]);
    },
    T,
  );

  it(
    "at the current version, the same as without `at`",
    async () => {
      await change(await expensesAs(1, "label", "memo"));
      const sql = "SELECT memo, label FROM expenses";
      expect(await analyze(sql, { at: at(LEDGER, 2) })).toEqual(await analyze(sql));
    },
    T,
  );

  it(
    "a version above the current one, none of that number, or one never switched to: UnknownVersion",
    async () => {
      const sql = "SELECT label FROM expenses";
      for (const sv of [2, 0, -1]) {
        await expect(analyze(sql, { at: at(LEDGER, sv) })).rejects.toBeInstanceOf(UnknownVersion);
      }
      // A draft waiting for confirmation took version 2, never switched to.
      const pending = await draft(await expensesAs(1, "label", "memo"));
      expect(pending).toMatchObject({ outcome: "pending", target_sv: 2 });
      await expect(analyze(sql, { at: at(LEDGER, 2) })).rejects.toBeInstanceOf(UnknownVersion);
    },
    T,
  );

  it(
    "old names are counted back from that version: the 10 versions retired before it",
    async () => {
      // `note` renamed n1 … n12: version k + 1 calls it n<k>; version 13 is current.
      let name = "note";
      for (let k = 1; k <= 12; k++) {
        await change(await expensesAs(k, "label", `n${k}`));
        name = `n${k}`;
      }
      expect(name).toBe("n12");
      const binds = async (old: string, sv?: number) =>
        (await refusal(
          analyze(`SELECT ${old} FROM expenses`, sv !== undefined ? { at: at(LEDGER, sv) } : {}),
        )) === "bound";
      // At the current version (13): versions 3 … 12 retired before it, n2 … n11; not note, n1.
      expect(await binds("n2", 13)).toBe(true);
      expect(await binds("n1", 13)).toBe(false);
      expect(await binds("note", 13)).toBe(false);
      expect(await binds("n2")).toBe(true);
      expect(await binds("n1")).toBe(false);
      // At version 8 (field named n7): versions 1 … 7 before it, so note … n6; never n8 or later.
      for (const old of ["note", "n1", "n6", "n7"]) expect(await binds(old, 8)).toBe(true);
      expect(await binds("n8", 8)).toBe(false);
      expect(await binds("n12", 8)).toBe(false);
      // At version 12 (n11): versions 2 … 11, so n1 … n10; note (version 1) is the 11th back.
      expect(await binds("n1", 12)).toBe(true);
      expect(await binds("note", 12)).toBe(false);
    },
    T,
  );

  it(
    "a query of two slots: only `at.slot` at that version, the other at its current one",
    async () => {
      await change(await withoutNote(1));
      // health gains a field after; bound at its current version, the field is there.
      await change({
        slot: "health",
        base_version: 1,
        timezone: "Asia/Shanghai",
        tables: [
          {
            ...RUNS,
            id: await tableId("health", "runs"),
            fields: [
              { ...RUNS.fields[0], id: "f1" },
              { name: "place", type: "text", description: "where" },
            ],
          },
        ],
      });
      const sql = "SELECT e.note, r.place FROM ledger.expenses e, health.runs r";
      expect(await refusal(analyze(sql))).toBe("sql_rejected");
      const r = await analyze(sql, { at: at(LEDGER, 1) });
      // In the order of their slot IDs, which are random.
      expect(r.fields).toEqual(
        expect.arrayContaining([
          { slot: LEDGER, table: await tableId("ledger", "expenses"), field: "f2" },
          { slot: HEALTH, table: await tableId("health", "runs"), field: "f2" },
        ]),
      );
      expect(r.fields).toHaveLength(2);
      // health at an earlier version is not asked for: its version 1 has no `place`.
      expect(await refusal(analyze(sql, { at: at(HEALTH, 1) }))).toBe("sql_rejected");
    },
    T,
  );

  it(
    "a slot out of the call's range is not bound, at any version",
    async () => {
      const ledgerOnly = { kind: "scoped", slots: [{ slot: LEDGER }] };
      expect(
        await refusal(
          analyze("SELECT km FROM health.runs", { at: at(HEALTH, 1), visibility: ledgerOnly }),
        ),
      ).toBe("sql_rejected");
    },
    T,
  );
});

describe("the slot's name at that version", () => {
  it(
    "after the slot is renamed, the old name qualifies a table at the old version, and only there",
    async () => {
      await change({
        slot: "ledger",
        base_version: 1,
        timezone: "Asia/Shanghai",
        rename_to: "books",
      });
      const old = "SELECT label FROM ledger.expenses";
      expect(await refusal(analyze(old))).toBe("sql_rejected");
      expect((await analyze(old, { at: at(LEDGER, 1) })).qualifiedSlots).toEqual([LEDGER]);
      expect(
        await refusal(analyze("SELECT label FROM books.expenses", { at: at(LEDGER, 1) })),
      ).toBe("sql_rejected");
      expect((await analyze("SELECT label FROM books.expenses")).qualifiedSlots).toEqual([LEDGER]);
    },
    T,
  );
});

describe("qualifiedSlots", () => {
  it(
    "names the slots a table is written with by the slot's name, not those of bare names",
    async () => {
      expect((await analyze("SELECT label FROM expenses")).qualifiedSlots).toEqual([]);
      expect((await analyze("SELECT label FROM ledger.expenses")).qualifiedSlots).toEqual([LEDGER]);
      // Both in one statement: only the qualified one.
      expect(
        (await analyze("SELECT e.label, r.km FROM expenses e, health.runs r")).qualifiedSlots,
      ).toEqual([HEALTH]);
      expect(
        (await analyze("SELECT e.label, k.key FROM ledger.expenses e, settings k")).qualifiedSlots,
      ).toEqual([LEDGER]);
    },
    T,
  );
});

describe("draftNameChanges", () => {
  it(
    "the fields and tables a draft drops or renames, by ID, with its base version, pending or applied",
    async () => {
      const expenses = await tableId("ledger", "expenses");
      const settings = await tableId("ledger", "settings");
      const d = await draft({
        ...(await expensesAs(1, "label", "memo")),
        drop_tables: ["settings"],
      });
      expect(d.outcome).toBe("pending");
      const pending = await draftNameChanges(s.store, d.draft);
      expect(pending).toEqual({
        slot: LEDGER,
        baseVersion: 1,
        tables: [settings],
        fields: [{ table: expenses, field: "f2" }],
        slotRenamed: false,
      });
      await resolve(s.store, ctx(), {
        id: d.item.id,
        decision: "confirm",
        item_ver: d.item.item_ver,
      });
      expect(await draftNameChanges(s.store, d.draft)).toEqual(pending);
    },
    T,
  );

  it(
    "a slot renamed; a draft with no name change; one that created its slot; none",
    async () => {
      const renamed = await draft({
        slot: "ledger",
        base_version: 1,
        timezone: "Asia/Shanghai",
        rename_to: "books",
      });
      expect(await draftNameChanges(s.store, renamed.draft)).toMatchObject({
        slot: LEDGER,
        slotRenamed: true,
        tables: [],
        fields: [],
      });
      const created = await draft({
        slot: "garden",
        base_version: null,
        timezone: "Asia/Shanghai",
        tables: [SETTINGS],
      });
      expect(await draftNameChanges(s.store, created.draft)).toBeUndefined();
      expect(await draftNameChanges(s.store, `d_${"0".repeat(16)}` as never)).toBeUndefined();
    },
    T,
  );
});
