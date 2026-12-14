// `affected_artifacts` in the receipts of `slots.remove` and `schema_draft` (04-contract-types §8.6,
// §5.3; 12-artifacts/04-lifecycle §3, §5), through the operations as a local user session calls
// them. Fictional data.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolve, type StorageBackend, schemaDraft } from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testBackend } from "../../../test-backend/src/index.fixture.ts";
import { APP_SCHEMA, DEFAULT_APP_ROLE, withAppStorage } from "../app-storage.ts";
import { artifactRegisterFile, FileArtifactRegister } from "../artifact-register-file.ts";
import type { ServedTenant } from "../callers.ts";
import { CursorKeys } from "../cursor.ts";
import { controlDir } from "../local-control-plane.ts";
import { type HomeLock, initLocalHome } from "../local-init.ts";
import {
  closeLocalTenant,
  type LocalTenant,
  localUserContext,
  openLocalTenant,
} from "../local-tenant.ts";
import { runOperation } from "../operations.ts";
import { CheckIntervals } from "./interval.ts";
import type { ArtifactCall } from "./reads.ts";
import { artifactCreate } from "./writes.ts";

/** A result read loosely, as a caller of the contract does. */
type Loose = ReturnType<typeof JSON.parse>;

const T = 120_000;
const NOW = "2026-12-14T09:00:00.000Z";
const root = mkdtempSync(join(tmpdir(), "saveslot-artifact-affected-"));
const backend: StorageBackend = testBackend();
const noLock: HomeLock = { acquire: async () => ({ release: async () => {} }) };

let t: LocalTenant;
let keys: CursorKeys;
let register: FileArtifactRegister;
/** The slots' IDs, by name. */
const slotIds = new Map<string, string>();
const warned: { event: string; fields: Readonly<Record<string, string>> }[] = [];

const served = (o: { unavailable?: "outdated" } = {}): ServedTenant => ({
  tenant: t.tenant,
  store: t.store,
  anchor: t.anchor,
  connections: {} as never,
  artifacts: {
    mode: "local",
    role: DEFAULT_APP_ROLE,
    intervals: new CheckIntervals(),
    register,
    ...(o.unavailable !== undefined ? { unavailable: o.unavailable } : {}),
  },
});

let tasks = 0;
const ctx = (task?: string) => ({
  ...localUserContext(t, { now: NOW }),
  task: task ?? `task-${++tasks}`,
});
/** An operation as the user session calls it. */
const op = (
  operation: string,
  params: Record<string, unknown>,
  o: { task?: string; tenant?: ServedTenant } = {},
): Promise<Loose> =>
  runOperation({
    tenant: o.tenant ?? served(),
    cursors: keys,
    operation: operation as never,
    call: { ctx: ctx(o.task), params, scopes: [] },
    warn: (event, fields) => warned.push({ event, fields }),
  });

/** An Artifact on `slot` with one query per SQL given, each shown by a table block. */
async function artifact(
  slot: string,
  title: string,
  sqls: Record<string, string>,
): Promise<string> {
  const queries = Object.fromEntries(Object.entries(sqls).map(([k, sql]) => [k, { sql }]));
  const blocks = Object.keys(sqls).map((k) => ({
    id: `b_${k}`,
    type: "table",
    query: k,
    columns: [{ label: "x", column: "x" }],
  }));
  const call: ArtifactCall = {
    tenant: served(),
    ctx: ctx(),
    principal: "user",
    cursors: keys,
    params: { slot, spec: { spec_version: 1, title, queries, blocks } },
  };
  return ((await artifactCreate(call)) as Loose).artifact.id;
}

const stored = (id: string) =>
  t.store.read((tx) =>
    withAppStorage(
      tx,
      DEFAULT_APP_ROLE,
      async (a) =>
        (
          await a.query<{ health: string; updated_at: string; updated_by: string }>(
            `SELECT health, updated_at, updated_by FROM ${APP_SCHEMA}.artifacts WHERE id = $1`,
            [id],
          )
        ).rows[0],
    ),
  );

const SPEND = {
  name: "spend",
  kind: "base",
  description: "one row per purchase",
  time: { type: "none" },
  fields: [
    { name: "item", type: "text", description: "what" },
    { name: "amount", type: "text", description: "how much" },
    { name: "day", type: "text", description: "when" },
  ],
};
const BUDGET = {
  name: "budget",
  kind: "base",
  description: "one row per budget",
  time: { type: "none" },
  fields: [{ name: "cap", type: "text", description: "the limit" }],
};
const PLANTS = {
  name: "plants",
  kind: "base",
  description: "one row per plant",
  time: { type: "none" },
  fields: [{ name: "kind", type: "text", description: "the species" }],
};

/** The catalog's document of `slot`, for its IDs. */
const documentOf = async (slot: string): Promise<Loose> =>
  (await op("catalog", { level: "schema", slot })).document;
/** A draft on `slot`'s current version changing its table `name` by `f`, with the rest given. */
async function changing(
  slot: string,
  name: string,
  f: (table: Loose) => Loose,
  rest: Record<string, unknown> = {},
): Promise<Loose> {
  const d = await documentOf(slot);
  const table = d.tables.find((x: Loose) => x.name === name);
  return {
    slot: d.slot,
    base_version: d.base_version,
    timezone: d.timezone,
    tables: [f(structuredClone(table))],
    ...rest,
  };
}
const confirm = (r: Loose) =>
  resolve(t.store, ctx(), { id: r.item.id, decision: "confirm", item_ver: r.item.item_ver });
const ids = (r: Loose) => (r.affected_artifacts ?? []).map((a: Loose) => a.id);

beforeAll(async () => {
  const home = join(root, "home");
  await initLocalHome({ home, backend, lock: noLock, now: NOW });
  const r = await openLocalTenant({ home, backend, now: () => NOW });
  if (!r.ok) throw new Error(r.failure);
  t = r.tenant;
  keys = await CursorKeys.open(home, NOW);
  register = new FileArtifactRegister(artifactRegisterFile(controlDir(home)));
  for (const [slot, tables] of [
    ["money", [SPEND, BUDGET]],
    ["garden", [PLANTS]],
    ["attic", [PLANTS]],
    ["shed", [PLANTS]],
  ] as const) {
    const r = (await schemaDraft(t.store, ctx(), {
      document: { slot, base_version: null, timezone: "UTC", tables },
    } as never)) as unknown as { slot_id: string };
    slotIds.set(slot, r.slot_id);
  }
}, T);

afterAll(async () => {
  await closeLocalTenant(t).catch(() => {});
  rmSync(root, { recursive: true, force: true });
}, T);

describe("slots.remove", () => {
  it(
    "lists the Artifacts that reference the slot, by ID, their health made source_removed; again on a second removal",
    async () => {
      const a = await artifact("garden", "Plants", { q: "SELECT kind AS x FROM plants" });
      const b = await artifact("garden", "Count", { q: "SELECT count(*) AS x FROM plants" });
      const other = await artifact("money", "Elsewhere", { q: "SELECT item AS x FROM spend" });
      const before = await stored(a);
      const slot = slotIds.get("garden");
      const r = await op("slots.remove", { slot_id: slot });
      expect(r.affected_artifacts).toEqual(
        [
          { id: a, title: "Plants" },
          { id: b, title: "Count" },
        ].sort((x, y) => (x.id < y.id ? -1 : 1)),
      );
      expect(await stored(a)).toEqual({ ...before, health: "source_removed" });
      expect((await stored(b))?.health).toBe("source_removed");
      expect((await stored(other))?.health).toBe("ok");
      // Removing it again gives the same result, the list included.
      expect(await op("slots.remove", { slot_id: slot })).toEqual(r);
    },
    T,
  );

  it(
    "no key when none reference it",
    async () => {
      const r = await op("slots.remove", { slot_id: slotIds.get("attic") });
      expect(r).not.toHaveProperty("affected_artifacts");
    },
    T,
  );

  it(
    "the storage unusable: removed all the same, no list, the reason logged",
    async () => {
      await artifact("shed", "Tools", { q: "SELECT kind AS x FROM plants" });
      warned.length = 0;
      const r = await op(
        "slots.remove",
        { slot_id: slotIds.get("shed") },
        { tenant: served({ unavailable: "outdated" }) },
      );
      expect(r).toMatchObject({ name: "shed" });
      expect(r).not.toHaveProperty("affected_artifacts");
      expect(warned).toContainEqual({
        event: "affected_artifacts_unlisted",
        fields: { operation: "slots.remove", reason: "outdated" },
      });
    },
    T,
  );
});

describe("schema_draft", () => {
  it(
    "a field or a table dropped or renamed: the Artifacts whose queries refer to it; pending, sent again, confirmed",
    async () => {
      const items = await artifact("money", "Items", { q: "SELECT item AS x FROM spend" });
      const amounts = await artifact("money", "Amounts", {
        q: "SELECT max(amount) AS x FROM spend",
      });
      const caps = await artifact("money", "Caps", { q: "SELECT cap AS x FROM budget" });
      // Only the amount renamed: the Artifact that reads it.
      const doc = await changing("money", "spend", (s) => {
        s.fields.find((f: Loose) => f.name === "amount").name = "cost";
        return s;
      });
      const r = await op("schema_draft", { document: doc }, { task: "rename-amount" });
      expect(r.outcome).toBe("pending");
      expect(ids(r)).toEqual([amounts]);
      expect(r.affected_artifacts).toEqual([{ id: amounts, title: "Amounts" }]);
      // Sent again: the same list.
      const again = await op("schema_draft", { document: doc }, { task: "rename-amount" });
      expect(again.replayed).toBe(true);
      expect(again.affected_artifacts).toEqual(r.affected_artifacts);
      await confirm(r);
      // After it took effect, the draft read again still gives it (bound at its base version).
      expect(
        (await op("schema_draft", { document: doc }, { task: "rename-amount" })).affected_artifacts,
      ).toEqual(r.affected_artifacts);
      // A table dropped.
      const dropDoc = {
        ...(await changing("money", "spend", (s) => s)),
        tables: [],
        drop_tables: ["budget"],
      };
      const drop = await op("schema_draft", { document: dropDoc }, { task: "drop-budget" });
      expect(ids(drop)).toEqual([caps]);
      expect(ids(drop)).not.toContain(items);
      // Confirmed, the table is gone; the draft sent again still lists it: bound at the base version.
      await confirm(drop);
      const dropAgain = await op("schema_draft", { document: dropDoc }, { task: "drop-budget" });
      expect(dropAgain.replayed).toBe(true);
      expect(ids(dropAgain)).toEqual([caps]);
    },
    T,
  );

  it(
    "a query broken before the draft is not counted, though it names what the draft renames",
    async () => {
      const broken = await artifact("money", "Broken", { q: "SELECT item AS x, day FROM spend" });
      const fine = await artifact("money", "Fine", { q: "SELECT item AS x FROM spend" });
      const dropDay = await op("schema_draft", {
        document: await changing("money", "spend", (s) => {
          s.fields = s.fields.filter((f: Loose) => f.name !== "day");
          s.drop_fields = ["day"];
          return s;
        }),
      });
      if (dropDay.outcome === "pending") await confirm(dropDay);
      const renameItem = await op("schema_draft", {
        document: await changing("money", "spend", (s) => {
          s.fields.find((f: Loose) => f.name === "item").name = "thing";
          return s;
        }),
      });
      expect(ids(renameItem)).toContain(fine);
      expect(ids(renameItem)).not.toContain(broken);
    },
    T,
  );

  it(
    "the slot renamed: only the queries that write the slot's name, one with both forms counted for its qualified part",
    async () => {
      const doc = await documentOf("money");
      const qualified = await artifact("money", "Qualified", {
        q: `SELECT count(*) AS x FROM ${doc.slot}.spend`,
      });
      const bare = await artifact("money", "Bare", { q: "SELECT count(*) AS x FROM spend" });
      const both = await artifact("money", "Both", {
        q: `SELECT count(*) AS x FROM ${doc.slot}.spend s, spend t`,
      });
      const renameDoc = {
        slot: doc.slot,
        base_version: doc.base_version,
        timezone: doc.timezone,
        rename_to: "wallet",
      };
      const r = await op("schema_draft", { document: renameDoc }, { task: "rename-slot" });
      expect(ids(r)).toEqual([qualified, both].sort());
      expect(ids(r)).not.toContain(bare);
      // Confirmed, the slot has its new name; the draft sent again lists the same.
      await confirm(r);
      const again = await op("schema_draft", { document: renameDoc }, { task: "rename-slot" });
      expect(again.replayed).toBe(true);
      expect(ids(again)).toEqual(ids(r));
    },
    T,
  );

  it(
    "no name change: no key, and the storage is not asked",
    async () => {
      // The ledger is called wallet since the test before.
      warned.length = 0;
      const r = await op(
        "schema_draft",
        {
          document: await changing("wallet", "spend", (s) => {
            s.fields.push({ name: "shop", type: "text", description: "where" });
            return s;
          }),
        },
        { tenant: served({ unavailable: "outdated" }) },
      );
      expect(r).not.toHaveProperty("affected_artifacts");
      expect(warned.filter((w) => w.event === "affected_artifacts_unlisted")).toEqual([]);
    },
    T,
  );
});
