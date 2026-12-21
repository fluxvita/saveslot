// The Artifacts of a slot frozen by a whole slot's deletion (12-artifacts/04-lifecycle §2, §3;
// 03-evaluation §2; 04-contract §18 «Visibility»): from the confirmation on, answered as for a
// removed slot, to a user session and to a connection; after a cancellation, as usual again. The
// deletion is confirmed through the service, as a local user session calls it; the cancellation is
// done as its step will do it (the slot unfrozen, the deletion cancelled). Fictional data.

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
import {
  type ArtifactCall,
  artifactEvaluate,
  artifactGet,
  artifactHealth,
  artifactList,
} from "./reads.ts";
import { artifactCreate, artifactDelete, artifactUpdate } from "./writes.ts";

/** A result read loosely, as a caller of the contract does. */
type Loose = ReturnType<typeof JSON.parse>;

const T = 120_000;
const NOW = "2026-12-14T09:00:00.000Z";
const root = mkdtempSync(join(tmpdir(), "saveslot-artifact-frozen-"));
const backend: StorageBackend = testBackend();
const noLock: HomeLock = { acquire: async () => ({ release: async () => {} }) };

let t: LocalTenant;
let keys: CursorKeys;
let register: FileArtifactRegister;
let money: string;
let laptop: `ci_${string}`;
/** The Artifacts on `money`: one kept throughout, one its owner deletes while it is frozen. */
let kept: { id: string; token: string };
let doomed: { id: string; token: string };
/** The whole slot's deletion confirmed. */
let deletion: string;
let was = false;

const SPEND = {
  spec_version: 1,
  title: "Spending",
  queries: {
    total: { sql: "SELECT sum(amount) AS total FROM spend" },
    daily: { sql: "SELECT day, sum(amount) AS total FROM spend GROUP BY day ORDER BY day" },
  },
  blocks: [
    { id: "kpis", type: "stats", query: "total", items: [{ label: "Spent", column: "total" }] },
    { id: "trend", type: "chart", query: "daily", kind: "bar", x: "day", y: ["total"] },
  ],
};

const served = (): ServedTenant => ({
  tenant: t.tenant,
  store: t.store,
  anchor: t.anchor,
  connections: {} as never,
  artifacts: {
    mode: "local",
    role: DEFAULT_APP_ROLE,
    intervals: new CheckIntervals(),
    register,
  },
});

let tasks = 0;
/** A call as the user session, or as `laptop` seeing every slot; each with a task of its own. */
const call = (
  params: Record<string, unknown>,
  as: "user" | "connection" = "user",
): ArtifactCall => ({
  tenant: served(),
  ctx:
    as === "connection"
      ? createOpsContext({
          tenant: t.tenant,
          actor: laptop,
          trigger: null,
          task: `task-${++tasks}`,
          visibility: { kind: "all" },
          idempotency_window: 600_000,
          idempotency_key_window: 86_400_000,
          now: NOW,
          confirmation: null,
        } as never)
      : { ...localUserContext(t, { now: NOW }), task: `task-${++tasks}` },
  principal: as,
  cursors: keys,
  params,
});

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

const refusal = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    if (e instanceof ContractError) return { code: e.code, ...e.detail };
    throw e;
  }
  return undefined;
};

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

const NOT_FOUND = { code: "not_found", reason: "artifact" };

beforeAll(async () => {
  was = slotDeletionEntriesForTests(true);
  const home = join(root, "home");
  await initLocalHome({ home, backend, lock: noLock, now: NOW });
  const r = await openLocalTenant({ home, backend, now: () => NOW });
  if (!r.ok) throw new Error(r.failure);
  t = r.tenant;
  keys = await CursorKeys.open(home, NOW);
  register = new FileArtifactRegister(artifactRegisterFile(controlDir(home)));
  const ctx = () => localUserContext(t, { now: NOW });
  money = (
    (await schemaDraft(t.store, ctx(), {
      document: {
        slot: "money",
        base_version: null,
        timezone: "Asia/Shanghai",
        tables: [
          {
            name: "spend",
            kind: "base",
            description: "one row per purchase",
            time: { type: "none" },
            fields: [
              { name: "item", type: "text", required: true, description: "what" },
              { name: "amount", type: "decimal", scale: 2, description: "how much" },
              { name: "day", type: "date", description: "when" },
            ],
          },
        ],
      },
    } as never)) as unknown as { slot_id: string }
  ).slot_id;
  await write(t.store, ctx(), {
    sv: 1,
    evidence: [{ kind: "user_message", text: "groceries" }],
    ops: [
      {
        table: "spend",
        intent: "insert",
        set: { item: "groceries", amount: "40.00", day: "2026-12-02" },
      },
    ],
  } as never);
  laptop = (await issueConnection(t.store, ctx(), { name: "laptop", via: "token" })).id;
  for (const title of ["Spending", "Spending, to delete"]) {
    const c = (await artifactCreate(call({ slot: "money", spec: { ...SPEND, title } }))) as Loose;
    const a = { id: c.artifact.id as string, token: c.artifact.rev_token as string };
    if (title === "Spending") kept = a;
    else doomed = a;
  }
}, T);

afterAll(async () => {
  slotDeletionEntriesForTests(was);
  await closeLocalTenant(t).catch(() => {});
  rmSync(root, { recursive: true, force: true });
}, T);

describe("the Artifacts of a slot frozen by a whole slot's deletion", () => {
  it(
    "before: as usual, with the slot's name; the health stored ok",
    async () => {
      const g = (await artifactGet(call({ artifact: kept.id }))) as Loose;
      expect(g.artifact).toMatchObject({ slot: money, slot_name: "money", health: "ok" });
      const e = (await artifactEvaluate(call({ artifact: kept.id }))) as Loose;
      expect(e.queries["total"].status).toBe("ok");
    },
    T,
  );

  it(
    "confirmed: the slot frozen, the Artifacts listed in the receipt, their health stored source_removed",
    async () => {
      const preview = await op("deletion_preview", { kind: "slot", slot_id: money });
      const receipt = await op("delete", { confirm: preview.confirm });
      deletion = receipt.deletion.id;
      expect(receipt.affected_artifacts.map((a: Loose) => a.id).sort()).toEqual(
        [kept.id, doomed.id].sort(),
      );
      const frozen = await t.store.read(
        async (tx) =>
          (
            await tx.query<{ frozen_by: string | null }>(
              "SELECT frozen_by FROM slots WHERE id = $1",
              [money],
            )
          ).rows[0]?.frozen_by,
      );
      expect(frozen).toBe(deletion);
      expect(await storedHealth(kept.id)).toBe("source_removed");
    },
    T,
  );

  it(
    "a user session: listed and got without slot_name, every query source_removed, health source_removed",
    async () => {
      const l = (await artifactList(call({}))) as Loose;
      expect(l.total).toBe(2);
      for (const a of l.artifacts) {
        expect(a).not.toHaveProperty("slot_name");
        expect(a).toMatchObject({ slot: money, health: "source_removed" });
      }
      // By its ID, as a removed slot's; not by its name, which names no slot now.
      expect(((await artifactList(call({ slot: money }))) as Loose).total).toBe(2);
      expect(await refusal(artifactList(call({ slot: "money" })))).toMatchObject({
        code: "not_found",
        reason: "slot",
      });
      const g = (await artifactGet(call({ artifact: kept.id }))) as Loose;
      expect(g.artifact).not.toHaveProperty("slot_name");
      expect(g.artifact.health).toBe("source_removed");
      const e = (await artifactEvaluate(call({ artifact: kept.id }))) as Loose;
      expect(e.queries).toEqual({
        total: { status: "source_removed" },
        daily: { status: "source_removed" },
      });
      expect(e).not.toHaveProperty("blocks_meta");
      const ge = (await artifactGet(call({ artifact: kept.id, evaluate: true }))) as Loose;
      expect(Object.values(ge.evaluation.queries)).toEqual([
        { status: "source_removed" },
        { status: "source_removed" },
      ]);
      expect(await artifactHealth(call({ artifact: kept.id }))).toEqual({
        health: "source_removed",
      });
      // What the confirmation stored is what a read concludes.
      expect(await storedHealth(kept.id)).toBe("source_removed");
    },
    T,
  );

  it(
    "a connection whose range is every slot: not listed, not_found in every operation",
    async () => {
      expect(await artifactList(call({}, "connection"))).toEqual({ artifacts: [], total: 0 });
      for (const read of [artifactGet, artifactEvaluate, artifactHealth])
        expect(await refusal(read(call({ artifact: kept.id }, "connection")))).toEqual(NOT_FOUND);
      expect(
        await refusal(
          artifactUpdate(
            call({ artifact: kept.id, base_rev: kept.token, spec: SPEND }, "connection"),
          ),
        ),
      ).toEqual(NOT_FOUND);
      expect(
        await refusal(
          artifactDelete(call({ artifact: kept.id, base_rev: kept.token }, "connection")),
        ),
      ).toEqual(NOT_FOUND);
    },
    T,
  );

  it(
    "the owner: an update refused as for a removed slot; a deletion done, its summary without slot_name",
    async () => {
      expect(
        await refusal(
          artifactUpdate(call({ artifact: kept.id, base_rev: kept.token, spec: SPEND })),
        ),
      ).toEqual(NOT_FOUND);
      const d = (await artifactDelete(
        call({ artifact: doomed.id, base_rev: doomed.token }),
      )) as Loose;
      expect(d.artifact).toMatchObject({ id: doomed.id, health: "source_removed" });
      expect(d.artifact).not.toHaveProperty("slot_name");
      expect(await refusal(artifactGet(call({ artifact: doomed.id })))).toEqual(NOT_FOUND);
    },
    T,
  );

  it(
    "cancelled: the slot's name back, the health stored left as it was until the next evaluation",
    async () => {
      await t.store.write(async (tx) => {
        await tx.query("UPDATE slots SET frozen_by = NULL WHERE id = $1", [money]);
        await tx.query("UPDATE deletions SET state = 'cancelled' WHERE id = $1", [deletion]);
      });
      const l = (await artifactList(call({}))) as Loose;
      expect(l.artifacts).toEqual([
        expect.objectContaining({ id: kept.id, slot_name: "money", health: "source_removed" }),
      ]);
      expect(await storedHealth(kept.id)).toBe("source_removed");
      const e = (await artifactEvaluate(call({ artifact: kept.id }))) as Loose;
      expect(e.queries["total"]).toMatchObject({ status: "ok", rows: [["40"]] });
      expect(await storedHealth(kept.id)).toBe("ok");
      expect(((await artifactList(call({}, "connection"))) as Loose).artifacts).toEqual([
        expect.objectContaining({ id: kept.id, slot_name: "money", health: "ok" }),
      ]);
      expect(await artifactHealth(call({ artifact: kept.id }, "connection"))).toEqual({
        health: "ok",
      });
    },
    T,
  );
});
