// An Artifact whose slot is frozen by a whole slot's deletion, or removed, while a call is under way
// (12-artifacts/04-lifecycle §2, §3; 04-contract §18 «Health check», «Visibility»):
// - a health check that read the slot live, then ran its queries on a slot gone, stores
//   `source_removed`, as the freezing or removal wrote, not `broken`;
// - a connection sending again a request it made before the slot went is answered `not_found`
//   (`artifact`), as every read of it is, not given the Artifact back.
// The freezing or removal is done between the call's reads, through the service as the user calls
// it. Fictional data.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createOpsContext,
  issueConnection,
  type StorageBackend,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { slotDeletionEntriesForTests } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testBackend } from "../../../test-backend/src/index.fixture.ts";
import { APP_SCHEMA, DEFAULT_APP_ROLE, withAppStorage } from "../app-storage.ts";
import { artifactRegisterFile, FileArtifactRegister } from "../artifact-register-file.ts";
import type { ServedTenant } from "../callers.ts";
import { ContractError } from "../contract-error.ts";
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
import { type ArtifactCall, artifactGet, artifactHealth } from "./reads.ts";
import { artifactCreate, artifactUpdate } from "./writes.ts";

/** A result read loosely, as a caller of the contract does. */
type Loose = ReturnType<typeof JSON.parse>;

const T = 120_000;
const NOW = "2026-12-14T09:00:00.000Z";
const root = mkdtempSync(join(tmpdir(), "saveslot-artifact-frozen-races-"));
const backend: StorageBackend = testBackend();
const noLock: HomeLock = { acquire: async () => ({ release: async () => {} }) };

let t: LocalTenant;
let keys: CursorKeys;
let register: FileArtifactRegister;
let laptop: `ci_${string}`;
let was = false;

const served = (store = t.store): ServedTenant => ({
  tenant: t.tenant,
  store,
  anchor: t.anchor,
  connections: {} as never,
  artifacts: { mode: "local", role: DEFAULT_APP_ROLE, intervals: new CheckIntervals(), register },
});

let tasks = 0;
/** A call as the user session, or as `laptop` (every slot), with a task of its own or `task`. */
const call = (
  params: Record<string, unknown>,
  o: {
    as?: "user" | "connection";
    task?: string;
    store?: LocalTenant["store"];
    /** A connection's range: every slot unless given. */
    slots?: string[];
  } = {},
): ArtifactCall => {
  const task = o.task ?? `task-${++tasks}`;
  return {
    tenant: served(o.store),
    ctx:
      o.as === "connection"
        ? createOpsContext({
            tenant: t.tenant,
            actor: laptop,
            trigger: null,
            task,
            visibility:
              o.slots === undefined
                ? { kind: "all" }
                : { kind: "scoped", slots: o.slots.map((slot) => ({ slot })) },
            idempotency_window: 600_000,
            idempotency_key_window: 86_400_000,
            now: NOW,
            confirmation: null,
          } as never)
        : { ...localUserContext(t, { now: NOW }), task },
    principal: o.as ?? "user",
    cursors: keys,
    params,
  };
};

/** An operation as the user session calls it, a whole slot's deletion let through. */
const op = (operation: string, params: Record<string, unknown>): Promise<Loose> =>
  runOperation({
    tenant: served(),
    cursors: keys,
    operation: operation as never,
    call: {
      ctx: { ...localUserContext(t, { now: NOW }), task: `task-${++tasks}` },
      params,
      scopes: ["saveslot.delete"],
    },
    warn: () => {},
    wholeSlotDeletion: true,
  });

/** How a slot goes: its whole deletion confirmed (frozen), or removed (an empty slot only). */
const GOES = {
  frozen: async (slot: string) => {
    const preview = await op("deletion_preview", { kind: "slot", slot_id: slot });
    await op("delete", { confirm: preview.confirm });
  },
  removed: async (slot: string) => {
    await op("slots.remove", { slot_id: slot });
  },
} as const;

/** A slot of one table, with one row or none; its ID. */
async function slotWith(name: string, rows: number): Promise<string> {
  const ctx = () => localUserContext(t, { now: NOW });
  const made = (await schemaDraft(t.store, ctx(), {
    document: {
      slot: name,
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "spend",
          kind: "base",
          description: "one row per purchase",
          time: { type: "none" },
          fields: [
            { name: "item", type: "text", required: true, description: "what" },
            { name: "amount", type: "decimal", scale: 2, description: "how much" },
          ],
        },
      ],
    },
  } as never)) as unknown as { slot_id: string };
  for (let i = 0; i < rows; i++) {
    await write(t.store, ctx(), {
      sv: 1,
      evidence: [{ kind: "user_message", text: "groceries" }],
      ops: [
        { table: `${name}.spend`, intent: "insert", set: { item: "groceries", amount: "40.00" } },
      ],
    } as never);
  }
  return made.slot_id;
}

/** A Spec over `spend` of slot `name`. */
const spend = (name: string) => ({
  slot: name,
  spec: {
    spec_version: 1,
    title: `Spending in ${name}`,
    queries: { total: { sql: "SELECT count(*) AS n FROM spend" } },
    blocks: [
      { id: "kpis", type: "stats", query: "total", items: [{ label: "Rows", column: "n" }] },
    ],
  },
});

/** The health stored for `id`, as application-layer storage holds it. */
const storedHealth = (id: string) =>
  t.store.read((tx) =>
    withAppStorage(tx, DEFAULT_APP_ROLE, async (a) => {
      const r = await a.query<{ health: string }>(
        `SELECT health FROM ${APP_SCHEMA}.artifacts WHERE id = $1`,
        [id],
      );
      return r.rows[0]?.health;
    }),
  );

/** The store, with `then` run before its read number `at`, once: between a call's reads. */
function between(at: number, then: () => Promise<void>): LocalTenant["store"] {
  let n = 0;
  return new Proxy(t.store, {
    get(target, prop) {
      const v = Reflect.get(target, prop, target);
      if (prop === "read")
        return async (f: never) => {
          if (++n === at) await then();
          return (v as (f: never) => unknown).call(target, f);
        };
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
}

/** The store, with `then` run before its first write, once: after a save's trial run, before it is saved. */
function beforeWrite(then: () => Promise<void>): LocalTenant["store"] {
  let done = false;
  return new Proxy(t.store, {
    get(target, prop) {
      const v = Reflect.get(target, prop, target);
      if (prop === "write")
        return async (f: never) => {
          if (!done) {
            done = true;
            await then();
          }
          return (v as (f: never) => unknown).call(target, f);
        };
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
}

/** The Artifacts and revisions stored, by ID: what a refused save must leave as it was. */
const stored = () =>
  t.store.read((tx) =>
    withAppStorage(tx, DEFAULT_APP_ROLE, async (a) => {
      const r = await a.query<{ id: string; rev: number }>(
        `SELECT artifact_id AS id, rev FROM ${APP_SCHEMA}.artifact_revisions ORDER BY artifact_id, rev`,
      );
      return r.rows.map((x) => `${x.id}@${x.rev}`);
    }),
  );

const refusal = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    if (e instanceof ContractError) return { code: e.code, ...e.detail };
    throw e;
  }
  return undefined;
};

beforeAll(async () => {
  was = slotDeletionEntriesForTests(true);
  const home = join(root, "home");
  await initLocalHome({ home, backend, lock: noLock, now: NOW });
  const r = await openLocalTenant({ home, backend, now: () => NOW });
  if (!r.ok) throw new Error(r.failure);
  t = r.tenant;
  keys = await CursorKeys.open(home, NOW);
  register = new FileArtifactRegister(artifactRegisterFile(controlDir(home)));
  laptop = (
    await issueConnection(t.store, localUserContext(t, { now: NOW }), {
      name: "laptop",
      via: "token",
    })
  ).id;
}, T);

afterAll(async () => {
  slotDeletionEntriesForTests(was);
  await closeLocalTenant(t).catch(() => {});
  rmSync(root, { recursive: true, force: true });
}, T);

describe("a health check across its slot going (04-lifecycle §2, §3)", () => {
  // A deletion freezes a slot with data; removal takes an empty one.
  for (const [how, rows] of [
    ["frozen", 1],
    ["removed", 0],
  ] as const) {
    it(
      `${how} between its reads: source_removed stored, not broken`,
      async () => {
        const name = `health_${how}`;
        const slot = await slotWith(name, rows);
        const made = (await artifactCreate(call(spend(name)))) as Loose;
        const id = made.artifact.id as string;
        expect(await storedHealth(id)).toBe("ok");
        // Its first read sees the slot live (`seen`); the slot goes before the next, its queries.
        const answered = (await artifactHealth(
          call({ artifact: id }, { store: between(2, () => GOES[how](slot)) }),
        )) as Loose;
        // The call did straddle it: its queries failed on a slot gone, so it concluded broken.
        expect(answered).toMatchObject({ health: "broken" });
        expect(answered.problems.length).toBeGreaterThan(0);
        // What is stored is what the slot's going wrote.
        expect(await storedHealth(id)).toBe("source_removed");
      },
      T,
    );
  }
});

describe("a connection's request sent again once its slot is gone (04-contract §18 «Visibility»)", () => {
  for (const [how, rows] of [
    ["frozen", 1],
    ["removed", 0],
  ] as const) {
    it(
      `${how}: not_found (artifact), the Artifact not handed back; before, replayed`,
      async () => {
        const name = `replay_${how}`;
        const slot = await slotWith(name, rows);
        const request = { ...spend(name), idempotency_key: `make-${how}` };
        const made = (await artifactCreate(call(request, { as: "connection" }))) as Loose;
        expect(made.replayed).toBeUndefined();
        // Sent again while the slot is there: the first receipt.
        expect(await artifactCreate(call(request, { as: "connection" }))).toMatchObject({
          replayed: true,
          artifact: { id: made.artifact.id },
        });
        await GOES[how](slot);
        const again = await refusal(artifactCreate(call(request, { as: "connection" })));
        // The very refusal a read of it gets.
        const read = await refusal(
          artifactGet(call({ artifact: made.artifact.id }, { as: "connection" })),
        );
        expect(read).toMatchObject({ code: "not_found", reason: "artifact" });
        expect(again).toEqual(read);
        expect(JSON.stringify(again)).not.toContain(made.artifact.id);
      },
      T,
    );
  }
});

describe("the same request sent again, by others or on a slot still there", () => {
  it(
    "the user session: replayed, its slot frozen or not (the user sees it always)",
    async () => {
      const name = "replay_user";
      const slot = await slotWith(name, 1);
      const request = { ...spend(name), idempotency_key: "make-user" };
      const made = (await artifactCreate(call(request))) as Loose;
      await GOES.frozen(slot);
      expect(await artifactCreate(call(request))).toMatchObject({
        replayed: true,
        artifact: { id: made.artifact.id },
      });
    },
    T,
  );

  it(
    "a connection whose range no longer holds the slot, still there: not_found (artifact), as its reads",
    async () => {
      const name = "replay_range";
      const slot = await slotWith(name, 1);
      const request = { ...spend(name), idempotency_key: "make-range" };
      const made = (await artifactCreate(call(request, { as: "connection" }))) as Loose;
      const narrow = { as: "connection" as const, slots: [`sl_${"0".repeat(16)}`] };
      const again = await refusal(artifactCreate(call(request, narrow)));
      const read = await refusal(artifactGet(call({ artifact: made.artifact.id }, narrow)));
      expect(read).toMatchObject({ code: "not_found", reason: "artifact" });
      expect(again).toEqual(read);
      expect(slot).toMatch(/^sl_/);
    },
    T,
  );
});

describe("a save across its slot going: nothing saved (04-lifecycle §2, §3)", () => {
  for (const [how, rows] of [
    ["frozen", 1],
    ["removed", 0],
  ] as const) {
    it(
      `${how} between a create's trial run and its save: not_found (slot), no Artifact and no revision added`,
      async () => {
        const name = `save_${how}`;
        const slot = await slotWith(name, rows);
        const made = (await artifactCreate(call(spend(name)))) as Loose;
        const before = await stored();
        // Create: its trial run reads the slot live; the slot goes before the save's transaction.
        const created = await refusal(
          artifactCreate(
            call(
              { ...spend(name), spec: { ...spend(name).spec, title: "Another" } },
              { store: beforeWrite(() => GOES[how](slot)) },
            ),
          ),
        );
        expect(created).toMatchObject({ code: "not_found", reason: "slot" });
        expect(await stored()).toEqual(before);
        expect(await storedHealth(made.artifact.id)).toBe("source_removed");
      },
      T,
    );

    it(
      `${how} between an update's trial run and its save: not_found (artifact), no revision added`,
      async () => {
        const name = `update_${how}`;
        const slot = await slotWith(name, rows);
        const made = (await artifactCreate(call(spend(name)))) as Loose;
        const before = await stored();
        const updated = await refusal(
          artifactUpdate(
            call(
              {
                artifact: made.artifact.id,
                base_rev: made.artifact.rev_token,
                spec: { ...spend(name).spec, title: "Renamed" },
              },
              { store: beforeWrite(() => GOES[how](slot)) },
            ),
          ),
        );
        expect(updated).toMatchObject({ code: "not_found", reason: "artifact" });
        expect(await stored()).toEqual(before);
      },
      T,
    );
  }
});
