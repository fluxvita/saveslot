// A server-mode tenant restored from a backup (02-architecture §8; 06-cli §4.1 `server restore`), on
// either backend (`pnpm test:postgres` runs this file on PostgreSQL). What a put-back database looks
// like to the flow is a log that ends before the control plane's high water mark: that is how these
// tests make one, the same on both backends. Fictional IDs.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  confirmDeletion,
  createOpsContext,
  issueConnection,
  META_KEYS,
  previewDeletion,
  RestoreError,
  readEvents,
  readTail,
  restoreTenant,
  type StorageBackend,
  schemaDraft,
  type TenantRef,
  type TenantStore,
  write,
} from "@fluxvita/saveslot-kernel";
import { deletionEntry } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testBackend } from "../../test-backend/src/index.fixture.ts";
import {
  APP_FORMAT,
  APP_SCHEMA,
  type AppStorageOpened,
  DEFAULT_APP_ROLE,
  openAppStorage,
  openAppStorageOf,
  withAppStorage,
} from "./app-storage.ts";
import type { TenantId } from "./control-plane.ts";
import { initControlPlane, type ServerControlPlane } from "./server-control-plane.ts";
import {
  clearingFreezeAtEnd,
  restoreTenantFromBackup,
  ServerRestoreError,
} from "./server-restore.ts";
import { createServerTenant } from "./server-tenant.ts";
import { TenantPool } from "./tenant-pool.ts";

const T = 120_000;
const NOW = "2026-11-21T09:00:00.000Z";
const CELL = "main";
const root = mkdtempSync(join(tmpdir(), "saveslot-server-restore-"));
afterAll(() => rmSync(root, { recursive: true, force: true }), T);

/** A server tenant's database is a directory of the test backend; closes are counted. */
let closes = 0;
const backend: StorageBackend = {
  open: async (ref: TenantRef, opts) => {
    if (ref.kind !== "postgres") throw new Error("a server tenant's storage is a database");
    const s = await testBackend().open(
      { kind: "pglite", dir: join(root, ref.cell, ref.database) },
      opts,
    );
    const close = s.close.bind(s);
    return Object.assign(s, {
      close: async () => {
        closes++;
        await close();
      },
    });
  },
};

let control: TenantStore;
let cp: ServerControlPlane;
beforeAll(async () => {
  control = await testBackend().open(
    { kind: "pglite", dir: join(root, "control") },
    { create: true },
  );
  cp = await initControlPlane(control);
}, T);
afterAll(async () => {
  await control?.close();
}, T);

let users = 0;
/** The tenants made here, with their owners. */
const owners = new Map<TenantId, string>();
async function tenant(): Promise<TenantId> {
  const owner = `u_${String(++users).padStart(26, "0")}` as const;
  const e = await createServerTenant({
    control: cp,
    backend,
    owner,
    cell: CELL,
    cells: new Set([CELL]),
    now: NOW,
  });
  owners.set(e.id, owner);
  return e.id;
}

/** A connection the tenant's owner issues in its log; its ID. */
async function connection(id: TenantId, name: string): Promise<string> {
  const e = await cp.tenant(id);
  const s = await backend.open((e as NonNullable<typeof e>).ref, { create: false });
  try {
    const ctx = createOpsContext({
      tenant: id,
      actor: owners.get(id),
      trigger: null,
      task: null,
      visibility: { kind: "all" },
      idempotency_key_window: 86_400_000,
      idempotency_window: 86_400_000,
      now: NOW,
      confirmation: null,
    } as never);
    return (await issueConnection(s, ctx, { name, via: "token" })).id;
  } finally {
    await s.close();
  }
}

/** The tenant's log's end. */
async function logEnd(id: TenantId): Promise<number> {
  const e = await cp.tenant(id);
  const s = await backend.open((e as NonNullable<typeof e>).ref, { create: false });
  try {
    return (await s.read((tx) => readTail(tx)))?.seq ?? 0;
  } finally {
    await s.close();
  }
}

/** As if the database had been put back from a backup: the live log had gone `ahead` further. */
async function putBack(id: TenantId, ahead: number): Promise<number> {
  const high = (await logEnd(id)) + ahead;
  await cp.anchors.advanceHighWater(id, high);
  return high;
}

/** The owner's context in tenant `id`. */
const ownerCtx = (id: TenantId) =>
  createOpsContext({
    tenant: id,
    actor: owners.get(id),
    trigger: null,
    task: null,
    visibility: { kind: "all" },
    idempotency_key_window: 86_400_000,
    idempotency_window: 86_400_000,
    now: NOW,
    confirmation: null,
  } as never);

/**
 * A tenant with one lunch said, and with `confirm` a deletion of it confirmed (its registry entry
 * pending): the lunch's source ID and seq.
 */
async function lunchSaid(
  id: TenantId,
  o: { confirm?: boolean } = {},
): Promise<{ source: string; seq: number }> {
  const e = await cp.tenant(id);
  const s = await backend.open((e as NonNullable<typeof e>).ref, { create: false });
  try {
    await schemaDraft(s, ownerCtx(id), {
      document: {
        slot: "home",
        base_version: null,
        timezone: "UTC",
        tables: [
          {
            name: "lunches",
            kind: "base",
            description: "one row per lunch",
            time: { type: "none" },
            fields: [{ name: "amount", type: "text", required: true, description: "cost" }],
          },
        ],
      },
    });
    await write(s, ownerCtx(id), {
      sv: 1,
      evidence: [{ kind: "user_message", text: "lunch was 45" }],
      ops: [{ table: "lunches", intent: "insert", set: { amount: "45" } }],
    });
    const row = await s.read(
      async (tx) =>
        (
          await tx.query<{ source_id: string; seq: unknown }>(
            "SELECT source_id, seq FROM sources ORDER BY seq DESC LIMIT 1",
          )
        ).rows[0],
    );
    const source = row?.source_id as string;
    if (o.confirm === true) {
      const { binding } = await previewDeletion(s, { sources: [source] });
      await confirmDeletion(s, cp.anchors, ownerCtx(id), { binding, handle: `dc_${source}` });
    }
    return { source, seq: Number(row?.seq) };
  } finally {
    await s.close();
  }
}

/** The tenant's deletion events after `from`: type, actor, trigger. */
async function deletionEvents(id: TenantId, from: number) {
  const e = await cp.tenant(id);
  const s = await backend.open((e as NonNullable<typeof e>).ref, { create: false });
  try {
    const tail = (await s.read((tx) => readTail(tx)))?.seq ?? 0;
    return (await s.read((tx) => readEvents(tx, from + 1, tail)))
      .filter((x) => String(x.header["type"]).startsWith("deletion."))
      .map((x) => [x.header["type"], x.header["actor"], x.header["trigger"]]);
  } finally {
    await s.close();
  }
}

/** The state of the source `seq` in the tenant's database. */
async function sourceState(id: TenantId, seq: number): Promise<string | undefined> {
  const e = await cp.tenant(id);
  const s = await backend.open((e as NonNullable<typeof e>).ref, { create: false });
  try {
    return await s.read(
      async (tx) =>
        (
          await tx.query<{ deletion_state: string }>(
            "SELECT deletion_state FROM sources WHERE seq = $1",
            [seq],
          )
        ).rows[0]?.deletion_state,
    );
  } finally {
    await s.close();
  }
}

describe("restoreTenantFromBackup", () => {
  it(
    "restored: tenant.restored after the high water mark, which then is the log's end",
    async () => {
      const id = await tenant();
      const high = await putBack(id, 7);
      const before = closes;
      const r = await restoreTenantFromBackup({ control: cp, backend, tenant: id, now: NOW });
      // Its storage was opened once, and closed after.
      expect(closes).toBe(before + 1);
      expect(r).toMatchObject({ restoreCount: 1, resumed: false, eventWasThere: false });
      // No seq is used twice: the event follows the high water mark, not the put-back log's end.
      expect(r.restoredSeq).toBe(high + 1);
      expect(r.logEnd).toBe(r.restoredSeq);
      const a = await cp.anchors.read(id);
      expect(a).toMatchObject({ highWater: r.logEnd, restoreCount: 1 });
      expect(a.restoreInProgress).toBeUndefined();
      expect(await logEnd(id)).toBe(r.logEnd);
    },
    T,
  );

  it(
    "a restore stopped half way is taken up by running it again",
    async () => {
      const id = await tenant();
      await putBack(id, 3);
      const begun = await cp.anchors.beginRestore(id, "rs_0000000000000001");
      expect(begun.restoreInProgress).toBe("rs_0000000000000001");
      const r = await restoreTenantFromBackup({ control: cp, backend, tenant: id, now: NOW });
      expect(r).toMatchObject({ restore: "rs_0000000000000001", resumed: true });
      expect((await cp.anchors.read(id)).restoreInProgress).toBeUndefined();
    },
    T,
  );

  it(
    "a move of the application-layer storage tried there is told; a storage made or found as it was, not",
    async () => {
      const told: unknown[] = [];
      // The storage opened as it is, its report the one given.
      const as =
        (opened: AppStorageOpened): typeof openAppStorageOf =>
        async (store, o) => {
          await openAppStorageOf(store, o);
          return opened;
        };
      const moved: AppStorageOpened = {
        made: false,
        layers: { layers: 2 },
        moved: true,
        format: APP_FORMAT,
      };
      const notMoved: AppStorageOpened = {
        made: false,
        layers: { layers: 1, why: "no_role" },
        could: 2,
        notMoved: "lock_timeout",
        format: APP_FORMAT,
      };
      const made: AppStorageOpened = { made: true, layers: { layers: 2 }, format: APP_FORMAT };
      for (const opened of [moved, notMoved, made]) {
        const id = await tenant();
        await putBack(id, 3);
        await restoreTenantFromBackup({
          control: cp,
          backend,
          tenant: id,
          now: NOW,
          openApp: as(opened),
          onAppStorage: (app) => told.push(app),
        });
      }
      expect(told).toEqual([moved, notMoved]);
    },
    T,
  );

  it(
    "a connection revoked after the backup: revoked again, listed, and its refresh tokens dropped",
    async () => {
      const id = await tenant();
      const phone = await connection(id, "phone");
      const laptop = await connection(id, "laptop");
      // The control database kept the revocation; the put-back log has the connection active.
      await cp.anchors.putPrincipal(id, {
        principal: phone,
        state: "revoked",
        scopes: ["saveslot.read", "saveslot.write", "saveslot.schema"],
      });
      await putBack(id, 2);
      const dropped: [string, string][] = [];
      const oauth = {
        dropRefreshTokens: async (t: string, c: string) => {
          dropped.push([t, c]);
          return 1;
        },
      };
      const r = await restoreTenantFromBackup({
        control: cp,
        backend,
        tenant: id,
        now: NOW,
        oauth,
      });
      expect(r.reapplied).toEqual({ revoked: [{ id: phone, name: "phone" }], ranges: [] });
      expect(dropped).toEqual([[id, phone]]);
      expect(laptop).not.toBe(phone);
    },
    T,
  );

  it(
    "a confirmation the restored database lacks, its source there: worked out again as system, the registry pending",
    async () => {
      const id = await tenant();
      const e0 = await cp.tenant(id);
      const s = await backend.open((e0 as NonNullable<typeof e0>).ref, { create: false });
      let seq: number;
      try {
        const ctx = () =>
          createOpsContext({
            tenant: id,
            actor: owners.get(id),
            trigger: null,
            task: null,
            visibility: { kind: "all" },
            idempotency_key_window: 86_400_000,
            idempotency_window: 86_400_000,
            now: NOW,
            confirmation: null,
          } as never);
        await schemaDraft(s, ctx(), {
          document: {
            slot: "home",
            base_version: null,
            timezone: "UTC",
            tables: [
              {
                name: "lunches",
                kind: "base",
                description: "one row per lunch",
                time: { type: "none" },
                fields: [{ name: "amount", type: "text", required: true, description: "cost" }],
              },
            ],
          },
        });
        await write(s, ctx(), {
          sv: 1,
          evidence: [{ kind: "user_message", text: "lunch was 45" }],
          ops: [{ table: "lunches", intent: "insert", set: { amount: "45" } }],
        });
        seq = await s.read(async (tx) =>
          Number(
            (await tx.query<{ seq: unknown }>("SELECT max(seq) AS seq FROM sources")).rows[0]?.seq,
          ),
        );
      } finally {
        await s.close();
      }
      await putBack(id, 3);
      await cp.anchors.putDeletion(id, deletionEntry(1, { state: "intent", sources: [seq] }));
      const r = await restoreTenantFromBackup({ control: cp, backend, tenant: id, now: NOW });
      expect(r.deletions).toEqual({
        confirmed: [deletionEntry(1).deletion],
        executed: [],
        cancelled: [],
        marked: [],
        corrected: [],
        slots: [],
      });
      const [entry] = (await cp.anchors.read(id)).deletions;
      expect(entry).toMatchObject({
        state: "pending",
        sources: [seq],
        dueAt: new Date(Date.parse(NOW) + 24 * 3600_000).toISOString(),
      });
      expect(entry?.confirmedSeq).toBeGreaterThan(r.restoredSeq);
      expect(entry?.positions).toContainEqual({ seq: entry?.confirmedSeq, path: "summary" });
      expect(entry).not.toHaveProperty("absentAtRestore");
      const s2 = await backend.open((e0 as NonNullable<typeof e0>).ref, { create: false });
      try {
        const state = await s2.read(
          async (tx) =>
            (
              await tx.query<{ deletion_state: string }>(
                "SELECT deletion_state FROM sources WHERE seq = $1",
                [seq],
              )
            ).rows[0]?.deletion_state,
        );
        expect(state).toBe("pending_deletion");
      } finally {
        await s2.close();
      }
    },
    T,
  );

  it(
    "a deletion none of whose sources the restored database has: executed, with this restore's mark",
    async () => {
      const id = await tenant();
      await putBack(id, 2);
      await cp.anchors.putDeletion(id, deletionEntry(1));
      const r = await restoreTenantFromBackup({ control: cp, backend, tenant: id, now: NOW });
      expect(r.deletions).toEqual({
        confirmed: [],
        executed: [],
        cancelled: [],
        marked: [deletionEntry(1).deletion],
        corrected: [],
        slots: [],
      });
      expect(r.logEnd).toBe(r.restoredSeq);
      expect((await cp.anchors.read(id)).deletions).toEqual([
        deletionEntry(1, { state: "executed", absentAtRestore: r.restoreCount }),
      ]);
    },
    T,
  );

  it(
    "an executed deletion the restored database has confirmed only: its tombstone appended as system (restore_backfill)",
    async () => {
      const id = await tenant();
      const lunch = await lunchSaid(id, { confirm: true });
      await putBack(id, 2);
      // The live tenant carried it out after the backup: the registry has it executed.
      const [pending] = (await cp.anchors.read(id)).deletions;
      const entry = { ...(pending as NonNullable<typeof pending>), state: "executed" as const };
      await cp.anchors.putDeletion(id, entry);
      const r = await restoreTenantFromBackup({ control: cp, backend, tenant: id, now: NOW });
      expect(r.deletions).toEqual({
        confirmed: [],
        executed: [entry.deletion],
        cancelled: [],
        marked: [],
        corrected: [],
        slots: [],
      });
      expect(await deletionEvents(id, r.restoredSeq)).toEqual([
        ["deletion.executed", "system", "restore_backfill"],
      ]);
      expect(await sourceState(id, lunch.seq)).toBe("removed");
      expect((await cp.anchors.read(id)).deletions).toEqual([entry]);
    },
    T,
  );

  it(
    "an executed deletion the restored database has not even confirmed, its source there: worked out again and carried out",
    async () => {
      const id = await tenant();
      const lunch = await lunchSaid(id);
      await putBack(id, 3);
      const entry = deletionEntry(1, { state: "executed", sources: [lunch.seq] });
      await cp.anchors.putDeletion(id, entry);
      const r = await restoreTenantFromBackup({ control: cp, backend, tenant: id, now: NOW });
      expect(r.deletions).toEqual({
        confirmed: [],
        executed: [entry.deletion],
        cancelled: [],
        marked: [],
        corrected: [],
        slots: [],
      });
      expect(await deletionEvents(id, r.restoredSeq)).toEqual([
        ["deletion.confirmed", "system", "restore"],
        ["deletion.executed", "system", "restore_backfill"],
      ]);
      expect(await sourceState(id, lunch.seq)).toBe("removed");
      const [after] = (await cp.anchors.read(id)).deletions;
      // Executed still, its due time kept, with the confirmation the restore appended.
      expect(after).toMatchObject({ state: "executed", dueAt: entry.dueAt, sources: [lunch.seq] });
      expect(after?.confirmedSeq).toBeGreaterThan(r.restoredSeq);
    },
    T,
  );

  it(
    "an executed deletion of a whole slot the restored database has not executed: refused before anything changes",
    async () => {
      const id = await tenant();
      const high = await putBack(id, 2);
      const e0 = await cp.tenant(id);
      const s = await backend.open((e0 as NonNullable<typeof e0>).ref, { create: false });
      try {
        // A whole slot's deletion the restored database has pending: its tombstone has another
        // form, which this version does not write.
        await s.write(async (tx) => {
          await tx.query(
            `INSERT INTO deletions (id, kind, state, due_at, confirmed_seq, slot_id)
             VALUES ($1, 'slot', 'pending', $2, 1, $3)`,
            [deletionEntry(1).deletion, deletionEntry(1).dueAt, `sl_${"3".repeat(16)}`],
          );
        });
      } finally {
        await s.close();
      }
      await cp.anchors.putDeletion(id, deletionEntry(1, { state: "executed" }));
      const end = await logEnd(id);
      const e = await restoreTenantFromBackup({ control: cp, backend, tenant: id, now: NOW }).catch(
        (x: unknown) => x,
      );
      expect(e).toBeInstanceOf(RestoreError);
      expect(e).toMatchObject({
        code: "deletion_backfill_not_implemented",
        deletions: [deletionEntry(1).deletion],
      });
      expect(await logEnd(id)).toBe(end);
      expect(await cp.anchors.read(id)).toMatchObject({ highWater: high, restoreCount: 0 });
    },
    T,
  );

  it(
    "a tenant the directory does not have, or has not finished: refused, nothing opened",
    async () => {
      const before = closes;
      await expect(
        restoreTenantFromBackup({
          control: cp,
          backend,
          tenant: `tn_${"9".repeat(26)}` as TenantId,
          now: NOW,
        }),
      ).rejects.toMatchObject({ name: "ServerRestoreError", code: "unknown_tenant" });
      const creating = `tn_${"8".repeat(26)}` as TenantId;
      await cp.registerTenant({
        id: creating,
        owner: `u_${"8".repeat(26)}`,
        ref: { kind: "postgres", cell: CELL, database: `tn_${"8".repeat(26)}` },
      });
      const e = await restoreTenantFromBackup({
        control: cp,
        backend,
        tenant: creating,
        now: NOW,
      }).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(ServerRestoreError);
      expect(e).toMatchObject({ code: "tenant_not_active" });
      expect(closes).toBe(before);
    },
    T,
  );

  it(
    "a tenant being deleted whole, or deleted: refused, nothing opened; a freeze the backup brought back: cleared",
    async () => {
      const id = await tenant();
      const freezeIn = async (value?: string) => {
        const s = await backend.open(await refOf(id), {});
        try {
          if (value !== undefined) {
            await s.write((tx) =>
              tx.query("INSERT INTO meta (key, value) VALUES ($1, $2)", [
                META_KEYS.deletionFreeze,
                value,
              ]),
            );
          }
          return (
            await s.read((tx) =>
              tx.query<{ value: string }>("SELECT value FROM meta WHERE key = $1", [
                META_KEYS.deletionFreeze,
              ]),
            )
          ).rows[0]?.value;
        } finally {
          await s.close();
        }
      };
      const setRow = (sql: string, params: readonly string[]) =>
        control.write((tx) => tx.query(sql, params));
      const before = closes;
      for (const state of ["deleting", "purging"]) {
        await setRow(
          `UPDATE tenants SET state = $2, deletion = 'td_${"F".repeat(26)}', deletion_started_at = $3,
             deletion_due_at = $3, deletion_prior = 'active' WHERE id = $1`,
          [id, state, NOW],
        );
        await expect(
          restoreTenantFromBackup({ control: cp, backend, tenant: id, now: NOW }),
        ).rejects.toMatchObject({ name: "ServerRestoreError", code: "tenant_deleting" });
      }
      expect(closes).toBe(before);
      // Withdrawn; a backup taken in that grace period brings the freeze back: the restore clears it.
      await setRow(
        `UPDATE tenants SET state = 'active', deletion = NULL, deletion_started_at = NULL,
           deletion_due_at = NULL, deletion_prior = NULL WHERE id = $1`,
        [id],
      );
      expect(await freezeIn(`td_${"F".repeat(26)}`)).toBe(`td_${"F".repeat(26)}`);
      await putBack(id, 3);
      await restoreTenantFromBackup({ control: cp, backend, tenant: id, now: NOW });
      expect(await freezeIn()).toBeUndefined();
      // Deleted: the directory row gone, its minimal record kept.
      const gone = `tn_${"7".repeat(26)}` as TenantId;
      await setRow(
        "INSERT INTO deleted_tenants (deletion, tenant, started_at, completed_at) VALUES ($1, $2, $3, $3)",
        [`td_${"G".repeat(26)}`, gone, NOW],
      );
      await expect(
        restoreTenantFromBackup({ control: cp, backend, tenant: gone, now: NOW }),
      ).rejects.toMatchObject({ code: "tenant_deleted" });
    },
    T,
  );
});

const X = `ar_${"X".repeat(16)}`;
const Y = `ar_${"Y".repeat(16)}`;

/** The tenant's storage ref. */
async function refOf(id: TenantId): Promise<TenantRef> {
  const e = await cp.tenant(id);
  return (e as NonNullable<typeof e>).ref;
}

/** Stores Artifacts in the tenant's application-layer storage, made first: `[id, revision]`. */
async function seedArtifacts(id: TenantId, list: readonly (readonly [string, number])[]) {
  const s = await backend.open(await refOf(id), { create: false });
  try {
    await s.write((tx) => openAppStorage(tx, { mode: "server", role: DEFAULT_APP_ROLE }));
    await s.write((tx) =>
      withAppStorage(tx, DEFAULT_APP_ROLE, async (a) => {
        for (const [x, rev] of list) {
          await a.query(
            `INSERT INTO ${APP_SCHEMA}.artifacts VALUES ($1, 'sl_AAAAAAAAAAAAAAAA', $2, 'u_x', $3, 'u_x', $3, 'ok')`,
            [x, rev, NOW],
          );
          await a.query(
            `INSERT INTO ${APP_SCHEMA}.artifact_revisions VALUES ($1, $2, '{"spec_version":1,"title":"a board"}', NULL, 'u_x', $3, NULL)`,
            [x, rev, NOW],
          );
        }
      }),
    );
  } finally {
    await s.close();
  }
}

/** The Artifacts the tenant's storage holds, by ID. */
async function artifactsIn(id: TenantId): Promise<string[]> {
  const s = await backend.open(await refOf(id), { create: false });
  try {
    return await s.read((tx) =>
      withAppStorage(tx, DEFAULT_APP_ROLE, async (a) =>
        (
          await a.query<{ id: string }>(`SELECT id FROM ${APP_SCHEMA}.artifacts ORDER BY id`)
        ).rows.map((r) => r.id),
      ),
    );
  } finally {
    await s.close();
  }
}

/** Opens the tenant for serving, as the server does, and closes it: what it deleted again. */
async function openedForServing(id: TenantId): Promise<string[]> {
  const again: string[] = [];
  const pool = new TenantPool({
    control: cp,
    backend,
    idleMs: 60_000,
    discardStaging: async () => {},
    discardScratch: async () => {},
    onArtifactDeletedAgain: (_t, a) => again.push(a),
  });
  try {
    await pool.use(id, async () => undefined);
  } finally {
    await pool.closeAll();
  }
  return again;
}

describe("the Artifact deletion register at a restore and at the next opening (12-artifacts/04-lifecycle §2)", () => {
  it(
    "Artifacts deleted after the backup: deleted again at the restore, listed, still gone when opened again",
    async () => {
      const id = await tenant();
      // The backup's content: two Artifacts. X deleted after it; then the database put back.
      await seedArtifacts(id, [
        [X, 1],
        [Y, 3],
      ]);
      await cp.artifactRegister.put(id, { artifact: X, at: NOW, attempt: "a1", state: "deleted" });
      await putBack(id, 2);
      const r = await restoreTenantFromBackup({ control: cp, backend, tenant: id, now: NOW });
      // The output: the one that came back, by ID and revision; how many deleted again.
      expect(r.artifacts).toEqual({ cameBack: [{ id: Y, rev: 3 }], redeleted: 1 });
      expect(await artifactsIn(id)).toEqual([Y]);
      expect((await cp.artifactRegister.read(id)).redeletedUpTo).toBe(r.restoreCount);
      // Opened again for serving: still gone, nothing deleted again.
      expect(await openedForServing(id)).toEqual([]);
      expect(await artifactsIn(id)).toEqual([Y]);
    },
    T,
  );

  it(
    "a restore that stopped before settling: the next opening re-deletes by the restore count, not as reconciliation",
    async () => {
      const id = await tenant();
      await seedArtifacts(id, [
        [X, 1],
        [Y, 3],
      ]);
      await cp.artifactRegister.put(id, { artifact: X, at: NOW, attempt: "a1", state: "deleted" });
      await putBack(id, 2);
      // The kernel's restore alone, as a restore stopped before the service settled the register.
      const s = await backend.open(await refOf(id), { create: false });
      try {
        await restoreTenant({ store: s, anchor: cp.anchors, tenant: id, now: NOW as never });
      } finally {
        await s.close();
      }
      expect((await cp.anchors.read(id)).restoreCount).toBe(1);
      // Re-deletion, the count raised: not reported as a database replaced unnoticed.
      expect(await openedForServing(id)).toEqual([]);
      expect(await artifactsIn(id)).toEqual([Y]);
      expect((await cp.artifactRegister.read(id)).redeletedUpTo).toBe(1);
    },
    T,
  );

  it(
    "no restore, an Artifact the register has as deleted found in storage: deleted again at opening, and reported",
    async () => {
      const id = await tenant();
      await seedArtifacts(id, [[X, 1]]);
      await cp.artifactRegister.put(id, { artifact: X, at: NOW, attempt: "a1", state: "deleted" });
      expect(await openedForServing(id)).toEqual([X]);
      expect(await artifactsIn(id)).toEqual([]);
    },
    T,
  );
});

describe("the anchor store the restore flow is given", () => {
  it(
    "is the control plane's for every member of the port, a class instance's included; endRestore clears the freeze first",
    async () => {
      const calls: string[] = [];
      // As the control plane's store is: a class, its methods on the prototype, a private field.
      class Recording implements AnchorStore {
        readonly #calls = calls;
        async read(): ReturnType<AnchorStore["read"]> {
          this.#calls.push("read");
          return { deletions: [], principals: [], highWater: 0, restoreCount: 0 };
        }
        async putDeletion() {
          this.#calls.push("putDeletion");
        }
        async putPrincipal() {
          this.#calls.push("putPrincipal");
        }
        async removeDeletion() {
          this.#calls.push("removeDeletion");
        }
        async advanceHighWater() {
          this.#calls.push("advanceHighWater");
        }
        async beginRestore(): ReturnType<AnchorStore["beginRestore"]> {
          this.#calls.push("beginRestore");
          return { deletions: [], principals: [], highWater: 0, restoreCount: 1 };
        }
        async endRestore() {
          this.#calls.push("endRestore");
        }
        async beginImport() {
          this.#calls.push("beginImport");
        }
        async endImport() {
          this.#calls.push("endImport");
        }
        async abortImport() {
          this.#calls.push("abortImport");
        }
      }
      const anchor = clearingFreezeAtEnd(new Recording(), async () => {
        calls.push("clear");
      });
      // Every member of the port, by name: one the port gains fails the type check here (and in
      // Recording) until it is named, and is then checked to reach the store as it is.
      const members: Record<keyof AnchorStore, true> = {
        read: true,
        putDeletion: true,
        putPrincipal: true,
        removeDeletion: true,
        advanceHighWater: true,
        beginRestore: true,
        endRestore: true,
        beginImport: true,
        endImport: true,
        abortImport: true,
      };
      for (const m of Object.keys(members) as (keyof AnchorStore)[]) {
        calls.length = 0;
        await (anchor[m] as (...a: unknown[]) => Promise<unknown>)();
        expect(calls).toEqual(m === "endRestore" ? ["clear", "endRestore"] : [m]);
      }
    },
    T,
  );
});
