// The deletion registry reconciled with the log (03-deletion «The deletion register: restoring a backup does not bring deletions back», the
// second table), row by row, on a real store and a file anchor: `reconcileDeletionRegistry` corrects
// the registry to the log, and a combination normal running cannot reach corrects nothing and names
// each such deletion with both states. What the log says of a deletion is the `deletions` table
// `apply` keeps; it is set here directly for the states no operation reaches yet (a cancellation, an
// erasure). Fictional names.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  appendImportEvent,
  confirmDeletion,
  createOpsContext,
  createTenant,
  type DeletionEntry,
  importIntoStaging,
  newImportId,
  openTenantDecision,
  previewDeletion,
  readTail,
  reconcileDeletionRegistry,
  restoreTenant,
  runImport,
  schemaDraft,
  type TenantStore,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { bodyOf, exportLinesOf, segmentOf } from "./testing/export-file.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";
import { testBackend } from "./testing/test-backend.fixture.ts";

const T = 60_000;
const TENANT = `tn_${"5".repeat(26)}` as never;
const USER = `u_${"6".repeat(26)}`;
const NOW = "2026-11-10T08:00:00.000Z";

let s: ReusableStore;
let dir: string;
let anchor: AnchorStore;
const ctx = (tenant: string = TENANT) =>
  createOpsContext({
    tenant,
    actor: USER,
    trigger: null,
    task: null,
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: NOW,
    confirmation: null,
  });

beforeAll(async () => {
  s = await openReusable("saveslot-deletion-registry-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  dir = mkdtempSync(join(tmpdir(), "saveslot-deletion-registry-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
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
          fields: [{ name: "amount", type: "text", required: true, description: "what it cost" }],
        },
      ],
    },
  });
}, T);
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** A deletion confirmed: its registry entry (pending) as the confirmation wrote it. */
async function confirmed(text: string): Promise<DeletionEntry> {
  await write(s.store, ctx(), {
    sv: 1,
    evidence: [{ kind: "user_message", text }],
    ops: [{ table: "lunches", intent: "insert", set: { amount: text } }],
  });
  const source = await s.store.read(
    async (tx) =>
      (
        await tx.query<{ source_id: string }>(
          `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
           WHERE c.path = 'text' AND c.body LIKE $1`,
          [`%${text}%`],
        )
      ).rows[0]?.source_id as string,
  );
  const { binding } = await previewDeletion(s.store, { sources: [source] });
  const r = await confirmDeletion(s.store, anchor, ctx(), { binding, handle: `dc_${text}` });
  const entry = (await anchor.read(TENANT)).deletions.find((e) => e.deletion === r.deletion.id);
  if (entry === undefined) throw new Error("the confirmation registered nothing");
  return entry;
}

type Registry = DeletionEntry["state"] | "absent";
type Log = "pending" | "cancelled" | "executed" | "none";

/** The registry and the log set to the given states for `entry`'s deletion. */
async function set(entry: DeletionEntry, registry: Registry, log: Log): Promise<void> {
  if (registry === "absent") await anchor.removeDeletion(TENANT, entry.deletion);
  else await anchor.putDeletion(TENANT, { ...entry, state: registry });
  await s.store.write(async (tx) => {
    if (log === "none") await tx.query("DELETE FROM deletions WHERE id = $1", [entry.deletion]);
    else await tx.query("UPDATE deletions SET state = $2 WHERE id = $1", [entry.deletion, log]);
  });
}

const reconciled = () => reconcileDeletionRegistry({ store: s.store, anchor, tenant: TENANT });

describe("the registry corrected to the log, row by row", () => {
  // [registry, log, the registry after: a state, or absent].
  const rows: [Registry, Log, Registry][] = [
    ["intent", "pending", "pending"],
    ["intent", "none", "absent"],
    ["intent", "cancelled", "cancelled"],
    ["pending", "cancelled", "cancelled"],
    ["intent", "executed", "executed"],
    ["pending", "executed", "executed"],
    ["pending", "pending", "pending"],
    ["cancelled", "cancelled", "cancelled"],
    ["executed", "executed", "executed"],
    ["absent", "pending", "pending"],
    ["absent", "cancelled", "cancelled"],
    ["absent", "executed", "executed"],
    ["absent", "none", "absent"],
  ];
  it.each(rows)(
    "registry %s, log %s: %s",
    async (registry, log, after) => {
      const entry = await confirmed("lunch was 45");
      await set(entry, registry, log);
      const r = await reconciled();
      expect(r.kind).toBe("agrees");
      const now = (await anchor.read(TENANT)).deletions;
      // An entry added from the log is the one the confirmation wrote, in the log's state: its due
      // time, confirmation seq, sources and positions from the log.
      expect(now).toEqual(after === "absent" ? [] : [{ ...entry, state: after }]);
      // Done once, the registry agrees: nothing more to correct.
      expect(await reconciled()).toEqual({ kind: "agrees", corrected: [], connections: [] });
    },
    T,
  );
});

describe("a combination normal running cannot reach: nothing corrected, each one named", () => {
  const rows: [Registry, Log][] = [
    ["pending", "none"],
    ["cancelled", "pending"],
    ["cancelled", "executed"],
    ["cancelled", "none"],
    ["executed", "pending"],
    ["executed", "cancelled"],
    ["executed", "none"],
  ];
  it.each(rows)(
    "registry %s, log %s",
    async (registry, log) => {
      // Another deletion whose entry would be corrected (intent, the log having it): left as it is
      // too, as a half-corrected registry would mislead the restore flow.
      const other = await confirmed("lunch was 30");
      await set(other, "intent", "pending");
      const entry = await confirmed("lunch was 45");
      await set(entry, registry, log);
      const before = (await anchor.read(TENANT)).deletions;
      expect(await reconciled()).toEqual({
        kind: "log_behind_registry",
        mismatches: [{ deletion: entry.deletion, registry, log, kind: "privacy" }],
      });
      expect((await anchor.read(TENANT)).deletions).toEqual(before);
    },
    T,
  );
});

describe('the "absent at restore" mark (03-deletion «Absent at restore»)', () => {
  /** A restore of the tenant as it is: its `tenant.restored` in the log; gives its count. */
  async function restored(): Promise<number> {
    const r = await restoreTenant({
      store: s.store,
      anchor,
      tenant: TENANT,
      now: NOW as never,
    });
    return r.restoreCount;
  }

  it.each(["executed", "cancelled"] as const)(
    "registry %s with the mark of a restore the log has, nothing in the log: agrees, nothing written",
    async (state) => {
      const entry = await confirmed("lunch was 45");
      const count = await restored();
      await set(entry, state, "none");
      await anchor.putDeletion(TENANT, { ...entry, state, absentAtRestore: count });
      const before = await anchor.read(TENANT);
      const end = await s.store.read((tx) => readTail(tx));
      expect(await reconciled()).toEqual({ kind: "agrees", corrected: [], connections: [] });
      expect(await anchor.read(TENANT)).toEqual(before);
      expect((await s.store.read((tx) => readTail(tx)))?.seq).toBe(end?.seq);
    },
    T,
  );

  it.each(["executed", "cancelled"] as const)(
    "registry %s with the mark of a restore the log does not have: named, nothing corrected",
    async (state) => {
      const entry = await confirmed("lunch was 45");
      const count = await restored();
      await set(entry, state, "none");
      // The mark names a later restore than the log has: the log went back to before it.
      await anchor.putDeletion(TENANT, { ...entry, state, absentAtRestore: count + 1 });
      expect(await reconciled()).toEqual({
        kind: "log_behind_registry",
        mismatches: [{ deletion: entry.deletion, registry: state, log: "none", kind: "privacy" }],
      });
    },
    T,
  );

  it(
    "an import event of the mark's count does not stand for the restore",
    async () => {
      const entry = await confirmed("lunch was 45");
      const tail = await s.store.read((tx) => readTail(tx));
      const r = await appendImportEvent(s.store, {
        user: USER as never,
        tenant: TENANT,
        manifest: {
          saveslot_export: 1,
          tenant_id: `tn_${"8".repeat(26)}`,
          event_format: 1,
          restore_count: 0,
          upto: tail?.seq ?? 0,
          upto_hash: tail?.hash ?? "0".repeat(64),
          events: tail?.seq ?? 0,
          exported_at: NOW,
          pending_deletions: "placeholder",
        } as never,
        now: NOW as never,
      });
      await set(entry, "executed", "none");
      await anchor.putDeletion(TENANT, {
        ...entry,
        state: "executed",
        absentAtRestore: r.restoreCount,
      });
      expect(await reconciled()).toEqual({
        kind: "log_behind_registry",
        mismatches: [
          { deletion: entry.deletion, registry: "executed", log: "none", kind: "privacy" },
        ],
      });
    },
    T,
  );

  it(
    "an export of a tenant with a marked entry, imported into an empty tenant: no entry, and the open serves",
    async () => {
      // The source as a restore that found none of a deletion leaves it: the log has no event of
      // the deletion, the register an executed entry carrying the mark of that restore.
      const count = await restored();
      const gone: DeletionEntry = {
        deletion: `pi_${"4".repeat(26)}` as never,
        kind: "privacy",
        state: "executed",
        dueAt: NOW as never,
        confirmedSeq: 1 as never,
        sources: [],
        positions: [],
        absentAtRestore: count,
      };
      await anchor.putDeletion(TENANT, gone);
      expect(await reconciled()).toEqual({ kind: "agrees", corrected: [], connections: [] });
      const file = segmentOf(await s.store.read((tx) => exportLinesOf(tx)), {
        tenant: TENANT,
        manifest: { restore_count: count },
      });

      const IMPORTED = `tn_${"3".repeat(26)}` as never;
      const root = mkdtempSync(join(tmpdir(), "saveslot-deletion-registry-import-"));
      const opened: TenantStore[] = [];
      const open = async (name: string) => {
        const store = await testBackend().open(
          { kind: "pglite", dir: join(root, name) },
          { create: true },
        );
        opened.push(store);
        return store;
      };
      try {
        const target = await open("target");
        await createTenant(target, ctx(IMPORTED));
        const targetAnchor = openFileAnchorStore(join(root, "anchor.json"));
        await targetAnchor.advanceHighWater(IMPORTED, 1 as never);
        const staging = await open("staging");
        const staged = await importIntoStaging({ staging, body: bodyOf(file, 999) });
        const ev = await appendImportEvent(staging, {
          user: USER as never,
          tenant: IMPORTED,
          manifest: staged.manifest,
          now: NOW as never,
        });
        await runImport({
          target,
          anchor: targetAnchor,
          tenant: IMPORTED,
          importId: newImportId(),
          staging,
          importSeq: ev.seq as never,
          importedUpto: ev.importedUpto as never,
          swap: async () => staging,
        });

        // The source's register does not travel: no entry for the deletion, marked or not.
        const a = await targetAnchor.read(IMPORTED);
        expect(a.deletions).toEqual([]);
        // The open serves and reconciliation agrees: no loop into the restore procedure.
        const tail = await staging.read(readTail);
        expect(
          openTenantDecision({
            importInProgress: a.importInProgress,
            importEventInLog: undefined,
            restoreInProgress: a.restoreInProgress,
            logEnd: tail?.seq ?? 0,
            highWater: a.highWater,
          }).kind,
        ).toBe("serve");
        expect(
          await reconcileDeletionRegistry({
            store: staging,
            anchor: targetAnchor,
            tenant: IMPORTED,
          }),
        ).toEqual({ kind: "agrees", corrected: [], connections: [] });
        expect(await targetAnchor.read(IMPORTED)).toEqual(a);
      } finally {
        await Promise.allSettled(opened.map((x) => x.close()));
        rmSync(root, { recursive: true, force: true });
      }
    },
    T,
  );

  it(
    "without the mark, a restore in the log does not make executed × none consistent",
    async () => {
      const entry = await confirmed("lunch was 45");
      await restored();
      await set(entry, "executed", "none");
      expect((await reconciled()).kind).toBe("log_behind_registry");
    },
    T,
  );
});
