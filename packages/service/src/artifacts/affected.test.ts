// `affected_artifacts` in the receipts of `slots.remove` and `schema_draft` (04-contract-types §8.6,
// §5.3; 12-artifacts/04-lifecycle §3, §5), through the operations as a local user session calls
// them. Fictional data.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolve, type StorageBackend, schemaDraft } from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testBackend } from "../../../test-backend/src/index.fixture.ts";
import { APP_FORMAT, APP_SCHEMA, DEFAULT_APP_ROLE, withAppStorage } from "../app-storage.ts";
import { artifactRegisterFile, FileArtifactRegister } from "../artifact-register-file.ts";
import { localServedTenant, type ServedTenant } from "../callers.ts";
import { ContractError } from "../contract-error.ts";
import { Credentials } from "../credentials.ts";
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
import { slotDeletedArtifacts } from "./affected.ts";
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

const served = (
  o: {
    unavailable?: "outdated" | "no_format" | "unopened";
    /** No application-layer storage set up yet (`starting`). */
    starting?: true;
    store?: ServedTenant["store"];
  } = {},
): ServedTenant => ({
  tenant: t.tenant,
  store: o.store ?? t.store,
  anchor: t.anchor,
  connections: {} as never,
  ...(o.starting
    ? {}
    : {
        artifacts: {
          mode: "local",
          role: DEFAULT_APP_ROLE,
          intervals: new CheckIntervals(),
          register,
          ...(o.unavailable !== undefined ? { unavailable: o.unavailable } : {}),
        },
      }),
});

/** An error a read meets: one of its own, or the tenant's connection gone. */
const boom = () => Object.assign(new Error("a read that fails"), { code: "boom" });
const lost = () => Object.assign(new Error("the connection is gone"), { code: "connection_lost" });
/**
 * The tenant's store, every statement `on` matches failing with `error` (by default those on the
 * Artifacts' table: the reads of `affected_artifacts`), everything else as it is.
 */
function failing(
  error: () => Error,
  on: (sql: string) => boolean = (q) => q.includes(`${APP_SCHEMA}.artifacts `),
): ServedTenant["store"] {
  const wrap = (tx: object) =>
    new Proxy(tx, {
      get(x, k) {
        const v = Reflect.get(x, k);
        if (k === "query") {
          return async (sql: string, params?: unknown) => {
            if (on(sql)) throw error();
            return (v as (q: string, p?: unknown) => unknown).call(x, sql, params);
          };
        }
        return typeof v === "function" ? v.bind(x) : v;
      },
    });
  return new Proxy(t.store, {
    get(st, k) {
      const v = Reflect.get(st, k);
      if (k === "read" || k === "write") {
        return (fn: (tx: object) => unknown, ...rest: unknown[]) =>
          (v as (...a: unknown[]) => unknown).call(st, (tx: object) => fn(wrap(tx)), ...rest);
      }
      return typeof v === "function" ? v.bind(st) : v;
    },
  });
}

let tasks = 0;
const ctx = (task?: string) => ({
  ...localUserContext(t, { now: NOW }),
  task: task ?? `task-${++tasks}`,
});
/** An operation as the user session calls it. */
const op = (
  operation: string,
  params: Record<string, unknown>,
  o: { task?: string; tenant?: ServedTenant; scopes?: string[] } = {},
): Promise<Loose> =>
  runOperation({
    tenant: o.tenant ?? served(),
    cursors: keys,
    operation: operation as never,
    call: { ctx: ctx(o.task), params, scopes: (o.scopes ?? []) as never },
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

  it(
    "a read of the list that fails, the connection lost included: removed all the same, no list, logged",
    async () => {
      for (const [slot, error, code] of [
        ["lawn", boom, "boom"],
        ["pond", lost, "connection_lost"],
      ] as const) {
        const r0 = (await schemaDraft(t.store, ctx(), {
          document: { slot, base_version: null, timezone: "UTC", tables: [PLANTS] },
        } as never)) as unknown as { slot_id: string };
        await artifact(slot, "Beds", { q: "SELECT kind AS x FROM plants" });
        warned.length = 0;
        const r = await op(
          "slots.remove",
          { slot_id: r0.slot_id },
          { tenant: served({ store: failing(error) }) },
        );
        expect(r).toMatchObject({ name: slot });
        expect(r).not.toHaveProperty("affected_artifacts");
        expect(warned).toContainEqual({
          event: "affected_artifacts_unlisted",
          fields: { operation: "slots.remove", reason: "failed", code },
        });
      }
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

  it(
    "a read of the list that fails: the receipt all the same, no list, logged",
    async () => {
      await schemaDraft(t.store, ctx(), {
        document: { slot: "receipts", base_version: null, timezone: "UTC", tables: [SPEND] },
      } as never);
      await artifact("receipts", "Days", { q: "SELECT day AS x FROM spend" });
      const doc = await changing("receipts", "spend", (sp) => {
        sp.fields = sp.fields.filter((f: Loose) => f.name !== "day");
        sp.drop_fields = ["day"];
        return sp;
      });
      warned.length = 0;
      const r = await op(
        "schema_draft",
        { document: doc },
        { task: "drop-note", tenant: served({ store: failing(boom) }) },
      );
      expect(r.outcome).toBeDefined();
      expect(r).not.toHaveProperty("affected_artifacts");
      expect(warned).toContainEqual({
        event: "affected_artifacts_unlisted",
        fields: { operation: "schema_draft", reason: "failed", code: "boom" },
      });
    },
    T,
  );
});

describe("a privacy deletion's preview and receipt (12-artifacts/04-lifecycle §4)", () => {
  /** A slot of its own with one record written, its source, and two Artifacts on it. */
  async function notebook(name: string) {
    const created = (await schemaDraft(t.store, ctx(), {
      document: {
        slot: name,
        base_version: null,
        timezone: "UTC",
        tables: [
          {
            name: `${name}_pages`,
            kind: "base",
            description: "one row per page",
            time: { type: "none" },
            fields: [{ name: "text", type: "text", description: "what is on it" }],
          },
        ],
      },
    } as never)) as unknown as { slot_id: string };
    const written = await op("write", {
      sv: 1,
      evidence: [{ kind: "user_message", text: "a page the user wants forgotten" }],
      ops: [{ table: `${name}.${name}_pages`, intent: "insert", set: { text: "a secret" } }],
    });
    const source = ((await op("sources", { slot: name })).sources as Loose[])[0]?.id as string;
    const a = await artifact(name, "Pages", { q: `SELECT text AS x FROM ${name}_pages` });
    const b = await artifact(name, "Count", { q: `SELECT count(*) AS x FROM ${name}_pages` });
    const op0 = written.ops[0] as { target: { row: string }; ver: string };
    return {
      slot: created.slot_id,
      source,
      ids: [a, b].sort(),
      row: op0.target.row,
      ver: op0.ver,
      name,
    };
  }

  it(
    "the preview and the receipt list the Artifacts that reference the slot; the receipt as at the confirmation",
    async () => {
      const n = await notebook("notebook");
      const preview = await op("deletion_preview", { kind: "privacy", sources: [n.source] });
      expect(ids(preview)).toEqual(n.ids);
      expect(preview.affected_artifacts.map((x: Loose) => x.title).sort()).toEqual([
        "Count",
        "Pages",
      ]);
      // One of them deleted between the preview and the confirmation: the receipt has the other.
      const gone = n.ids[0] as string;
      const got = await op("artifact.get", { artifact: gone });
      await op("artifact.delete", { artifact: gone, base_rev: got.artifact.rev_token });
      const again = await op("deletion_preview", { confirm: preview.confirm });
      expect(ids(again)).toEqual([n.ids[1]]);
      const receipt = await op("delete", { confirm: again.confirm });
      expect(ids(receipt)).toEqual([n.ids[1]]);
    },
    T,
  );

  it(
    "one shared has the number of accounts it is shared with now, in the previews and the receipts",
    async () => {
      const n = await notebook("photobook");
      const [one, two] = n.ids as [string, string];
      const restores = (await t.anchor.read(t.tenant)).restoreCount;
      const share = (k: number, artifact: string, more: Loose = {}) =>
        t.store.write((tx) =>
          withAppStorage(tx, DEFAULT_APP_ROLE, (a) =>
            a.query(
              `INSERT INTO ${APP_SCHEMA}.artifact_shares
                 (id, artifact_id, kind, viewer, confirmed_by, confirmed_at, hash, content,
                  restore_count, withdrawn_at)
               VALUES ($1, $2, 'account', $3, $4, $5, 'h', '{}', $6, $7)`,
              [
                `sh_${String(k).padStart(16, "0")}`,
                artifact,
                `vw_${String(k).padStart(16, "0")}`,
                t.user,
                NOW,
                more.restores ?? restores,
                more.withdrawn ?? null,
              ],
            ),
          ),
        );
      await share(1, one);
      await share(2, one);
      // Neither withdrawn nor made before a restore: those give nothing.
      await share(3, one, { withdrawn: NOW });
      await share(4, two, { restores: restores + 1 });
      const shared = (r: Loose) => r.affected_artifacts.map((x: Loose) => [x.id, x.shared_with]);
      const expected = [
        [one, 2],
        [two, undefined],
      ];
      const preview = await op("deletion_preview", { kind: "privacy", sources: [n.source] });
      expect(shared(preview)).toEqual(expected);
      expect(preview.affected_artifacts[1]).not.toHaveProperty("shared_with");
      const whole = await op(
        "deletion_preview",
        { kind: "slot", slot_id: n.slot },
        { scopes: ["saveslot.delete"] },
      );
      expect(shared(whole)).toEqual(expected);
      expect(shared(await op("delete", { confirm: preview.confirm }))).toEqual(expected);
      const listed = await slotDeletedArtifacts(served(), n.slot, () => {});
      expect(shared({ affected_artifacts: listed })).toEqual(expected);
    },
    T,
  );

  it(
    "no key when no Artifact references the slot; the storage unusable: no list, the reason logged",
    async () => {
      await schemaDraft(t.store, ctx(), {
        document: {
          slot: "scratch",
          base_version: null,
          timezone: "UTC",
          tables: [
            {
              name: "scratch_notes",
              kind: "base",
              description: "one row per note",
              time: { type: "none" },
              fields: [{ name: "text", type: "text", description: "the note" }],
            },
          ],
        },
      } as never);
      await op("write", {
        sv: 1,
        evidence: [{ kind: "user_message", text: "a scratch note" }],
        ops: [{ table: "scratch.scratch_notes", intent: "insert", set: { text: "x" } }],
      });
      const source = ((await op("sources", { slot: "scratch" })).sources as Loose[])[0]
        ?.id as string;
      const none = await op("deletion_preview", { kind: "privacy", sources: [source] });
      expect(none).not.toHaveProperty("affected_artifacts");
      const n = await notebook("journal");
      warned.length = 0;
      const unusable = await op(
        "deletion_preview",
        { kind: "privacy", sources: [n.source] },
        { tenant: served({ unavailable: "outdated" }) },
      );
      expect(unusable).not.toHaveProperty("affected_artifacts");
      expect(warned).toContainEqual({
        event: "affected_artifacts_unlisted",
        fields: { operation: "deletion_preview", reason: "outdated" },
      });
      // Found so only when read: a format not this version's, on the storage itself.
      const format = (v: string) =>
        t.store.write((tx) =>
          tx.query(`UPDATE ${APP_SCHEMA}.app_meta SET value = $1 WHERE key = 'format'`, [v]),
        );
      warned.length = 0;
      await format("99");
      try {
        const read = await op("deletion_preview", { kind: "privacy", sources: [n.source] });
        expect(read).not.toHaveProperty("affected_artifacts");
        expect(warned).toContainEqual({
          event: "affected_artifacts_unlisted",
          fields: { operation: "deletion_preview", reason: "outdated" },
        });
      } finally {
        await format(String(APP_FORMAT));
      }
    },
    T,
  );

  it(
    "a delete: the list in its receipt, and again when it is sent again; the storage unusable: none, logged as delete",
    async () => {
      const n = await notebook("diary");
      const preview = await op("deletion_preview", { kind: "privacy", sources: [n.source] });
      warned.length = 0;
      const unusable = await op(
        "delete",
        { confirm: preview.confirm },
        { tenant: served({ unavailable: "outdated" }), task: "forget-diary" },
      );
      expect(unusable).not.toHaveProperty("affected_artifacts");
      expect(warned).toContainEqual({
        event: "affected_artifacts_unlisted",
        fields: { operation: "delete", reason: "outdated" },
      });
      // Sent again (the same handle, the same task): replayed, and the list read again.
      const again = await op("delete", { confirm: preview.confirm }, { task: "forget-diary" });
      expect(again.replayed).toBe(true);
      expect(ids(again)).toEqual(n.ids);
    },
    T,
  );

  it(
    "preview_outdated: the new preview it gives lists the Artifacts too",
    async () => {
      const n = await notebook("ledgerbook");
      const preview = await op("deletion_preview", { kind: "privacy", sources: [n.source] });
      // A row the preview lists, written since by another source.
      await op("write", {
        sv: 1,
        evidence: [{ kind: "user_message", text: "the page says something else now" }],
        ops: [
          {
            table: `${n.name}.${n.name}_pages`,
            intent: "update",
            row: n.row,
            ver: n.ver,
            set: { text: "plain" },
          },
        ],
      });
      const e = await op("delete", { confirm: preview.confirm }).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(ContractError);
      const detail = (e as ContractError).detail as Loose;
      expect((e as ContractError).code).toBe("preview_outdated");
      expect(detail.confirm).toMatch(/^dc_/);
      expect((detail.preview.affected_artifacts as Loose[]).map((x) => x.id)).toEqual(n.ids);
    },
    T,
  );

  it(
    "after the confirmation commits, a read of the list that fails or meets the connection gone: the receipt all the same, no list, logged; sent again, the list",
    async () => {
      for (const [name, error, code] of [
        ["almanac", boom, "boom"],
        ["logbook", lost, "connection_lost"],
      ] as const) {
        const n = await notebook(name);
        const preview = await op("deletion_preview", { kind: "privacy", sources: [n.source] });
        warned.length = 0;
        const task = `forget-${name}`;
        const r = await op(
          "delete",
          { confirm: preview.confirm },
          { task, tenant: served({ store: failing(error) }) },
        );
        expect(r.replayed).not.toBe(true);
        expect(r).not.toHaveProperty("affected_artifacts");
        expect(warned).toContainEqual({
          event: "affected_artifacts_unlisted",
          fields: { operation: "delete", reason: "failed", code },
        });
        expect(warned.map((w) => w.event)).not.toContain("tenant_connection_lost");
        // It was carried out: sent again, the receipt replayed, the list read at the resend.
        const again = await op("delete", { confirm: preview.confirm }, { task });
        expect(again.replayed).toBe(true);
        expect(ids(again)).toEqual(n.ids);
      }
    },
    T,
  );

  it(
    "a preview, by its sources or by its handle, whose list fails to be read: the preview all the same, logged",
    async () => {
      const n = await notebook("scrapbook");
      warned.length = 0;
      const bySources = await op(
        "deletion_preview",
        { kind: "privacy", sources: [n.source] },
        { tenant: served({ store: failing(lost) }) },
      );
      expect(bySources.confirm).toMatch(/^dc_/);
      expect(bySources).not.toHaveProperty("affected_artifacts");
      const byHandle = await op(
        "deletion_preview",
        { confirm: bySources.confirm },
        { tenant: served({ store: failing(boom) }) },
      );
      expect(byHandle.confirm).toBe(bySources.confirm);
      expect(byHandle).not.toHaveProperty("affected_artifacts");
      expect(warned.filter((w) => w.event === "affected_artifacts_unlisted")).toEqual([
        {
          event: "affected_artifacts_unlisted",
          fields: { operation: "deletion_preview", reason: "failed", code: "connection_lost" },
        },
        {
          event: "affected_artifacts_unlisted",
          fields: { operation: "deletion_preview", reason: "failed", code: "boom" },
        },
      ]);
    },
    T,
  );

  it(
    "preview_outdated on a preview by its handle: the new preview lists the Artifacts; its list failing, the new handle kept",
    async () => {
      const n = await notebook("sketchbook");
      const preview = await op("deletion_preview", { kind: "privacy", sources: [n.source] });
      const rewrite = (text: string, ver: string) =>
        op("write", {
          sv: 1,
          evidence: [{ kind: "user_message", text: "the page says something else now" }],
          ops: [
            {
              table: `${n.name}.${n.name}_pages`,
              intent: "update",
              row: n.row,
              ver,
              set: { text },
            },
          ],
        });
      const w = await rewrite("plain", n.ver);
      const e = await op("deletion_preview", { confirm: preview.confirm }).catch((x: unknown) => x);
      expect((e as ContractError).code).toBe("preview_outdated");
      const d = (e as ContractError).detail as Loose;
      expect(d.confirm).toMatch(/^dc_/);
      expect((d.preview.affected_artifacts as Loose[]).map((x) => x.id)).toEqual(n.ids);
      // Outdated again, its list failing to be read: the new preview and handle all the same.
      await rewrite("plainer", (w.ops[0] as { ver: string }).ver);
      warned.length = 0;
      const f = await op(
        "deletion_preview",
        { confirm: d.confirm },
        { tenant: served({ store: failing(boom) }) },
      ).catch((x: unknown) => x);
      expect((f as ContractError).code).toBe("preview_outdated");
      const fd = (f as ContractError).detail as Loose;
      expect(fd.confirm).toMatch(/^dc_/);
      expect(fd.confirm).not.toBe(d.confirm);
      expect(fd.preview).toBeDefined();
      expect(fd.preview).not.toHaveProperty("affected_artifacts");
      expect(warned).toContainEqual({
        event: "affected_artifacts_unlisted",
        fields: { operation: "deletion_preview", reason: "failed", code: "boom" },
      });
    },
    T,
  );

  it(
    "the storage starting, of no format, not opened: the preview and the deletion without the list, the reason logged",
    async () => {
      for (const [name, o, reason] of [
        ["daybook", { starting: true }, "starting"],
        ["casebook", { unavailable: "no_format" }, "no_format"],
        ["notepad", { unavailable: "unopened" }, "unopened"],
      ] as const) {
        const n = await notebook(name);
        warned.length = 0;
        const preview = await op(
          "deletion_preview",
          { kind: "privacy", sources: [n.source] },
          { tenant: served(o) },
        );
        expect(preview).not.toHaveProperty("affected_artifacts");
        const task = `forget-${name}`;
        const r = await op("delete", { confirm: preview.confirm }, { task, tenant: served(o) });
        expect(r).not.toHaveProperty("affected_artifacts");
        expect(r.replayed).not.toBe(true);
        expect(warned.filter((w) => w.event === "affected_artifacts_unlisted")).toEqual([
          {
            event: "affected_artifacts_unlisted",
            fields: { operation: "deletion_preview", reason },
          },
          { event: "affected_artifacts_unlisted", fields: { operation: "delete", reason } },
        ]);
        // Carried out: sent again, replayed.
        expect((await op("delete", { confirm: preview.confirm }, { task })).replayed).toBe(true);
      }
    },
    T,
  );
});

// What runOperation reads for the answer after the operation's write returned is read on a write
// committed: a connection lost there is no `busy` ("certainly committed nothing", 04-contract §13).
describe("a read for the answer after the write committed", () => {
  const deadlock = () => Object.assign(new Error("deadlock detected"), { sqlState: "40P01" });
  it.each([
    ["the connection lost", lost, "tenant_connection_lost", { code: "connection_lost" }, "desk"],
    ["ended for a deadlock", deadlock, "deadlock", {}, "bench"],
  ] as const)(
    "%s on it: internal (it may have taken effect), not unavailable; the write kept",
    async (_what, error, event, fields, name) => {
      const real = localServedTenant(t, await Credentials.load(join(root, "home")));
      const issued = (await runOperation({
        tenant: real,
        cursors: keys,
        operation: "connections.issue",
        call: { ctx: ctx(), params: { name }, scopes: [] },
        warn: () => {},
      })) as Loose;
      warned.length = 0;
      const e = await runOperation({
        tenant: {
          ...real,
          store: failing(error, (q) => q.includes("FROM slots WHERE frozen_by IS NULL")),
        },
        cursors: keys,
        operation: "connections.update",
        call: { ctx: ctx(), params: { id: issued.id, name: `${name}-2` }, scopes: [] },
        warn: (event, fields) => warned.push({ event, fields }),
      }).catch((x: unknown) => x);
      expect((e as ContractError).code).toBe("internal");
      expect(warned).toContainEqual({
        event,
        fields: { tenant: t.tenant, ...fields, after: "effect" },
      });
      const listed = (await op("connections.list", {})) as Loose;
      expect(listed.connections.map((c: Loose) => c.name)).toContain(`${name}-2`);
    },
    T,
  );
});
