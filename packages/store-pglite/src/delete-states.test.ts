// A privacy deletion's state in each place, as its receipt gives it (04-contract-types §4.8
// `DeletionState`; 03-deletion «What the preview and the receipt must state»; 02-architecture §7 «Physical erasure on time»):
// the store logically deleted until its tombstone, physically deleted from then; the backups
// retained, not managed, with no expiry; the residue only while there is some, or from the
// confirmation where the store cannot clean up in place; local mode's deferral to the next start;
// a cancelled deletion listing none. A replayed receipt gives the states as they are now.
// Fictional names.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  type PurgeOutcome,
  PurgePermissionError,
  pending,
  previewDeletion,
  type ReadTx,
  repreviewDeletion,
  resolve,
  runResidueCleanUp,
  schemaDraft,
  type TenantStore,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"6".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const LUNCH = {
  name: "lunches",
  kind: "base",
  description: "one row per lunch",
  time: { type: "none" },
  fields: [{ name: "amount", type: "text", required: true, description: "what it cost" }],
};

let s: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let clock = "2026-11-10T08:00:00.000Z";
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: clock,
    confirmation: null,
  });
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

/** Writes a lunch said as `said` and previews the deletion of what was said; its binding. */
async function previewed(o: { local?: boolean; store?: TenantStore } = {}): Promise<Any> {
  const store = o.store ?? s.store;
  await write(store, ctx(), {
    sv: 1,
    evidence: [{ kind: "user_message", text: "lunch was 45" }],
    ops: [{ intent: "insert", table: "lunches", set: { amount: "45" } }],
  });
  const source = await store.read(
    async (tx: ReadTx) =>
      (await tx.query<{ source_id: string }>("SELECT source_id FROM sources")).rows[0]
        ?.source_id as string,
  );
  return previewDeletion(
    store,
    { sources: [source] },
    o.local !== undefined ? { local: o.local } : {},
  );
}
const confirm = (
  binding: unknown,
  o: { local?: boolean; store?: TenantStore } = {},
): Promise<Any> =>
  confirmDeletion(o.store ?? s.store, anchor, ctx(), {
    binding: binding as never,
    handle: "dc_lunch",
    ...(o.local !== undefined ? { local: o.local } : {}),
  });

const CONFIRMED = "2026-11-10T08:00:00.000Z";
const DUE = "2026-11-11T08:00:00.000Z";

beforeAll(async () => {
  s = await openReusable("saveslot-delete-states-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  clock = CONFIRMED;
  dir = mkdtempSync(join(tmpdir(), "saveslot-delete-states-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version: null, timezone: "UTC", tables: [LUNCH] },
  });
}, T);
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("a deletion's states in its receipt", () => {
  it(
    "confirmed: the store logically deleted, due at its expiry; the backups retained, not managed, no due; no residue on a store that cleans up in place",
    async () => {
      const { preview, binding } = await previewed();
      expect(preview).not.toHaveProperty("local_deferred");
      const receipt = await confirm(binding);
      expect(receipt).not.toHaveProperty("local_deferred");
      expect(receipt.deletion.expires_at).toBe(DUE);
      expect(receipt.states).toEqual([
        { place: "store", state: "logically_deleted", since: CONFIRMED, due: DUE },
        { place: "backups", state: "retained", since: CONFIRMED, managed: false },
      ]);
    },
    T,
  );

  it(
    "local mode: the preview and the receipt say the erasure falls to the next start if the service is not running then, and so does the store's state",
    async () => {
      const { preview, binding } = await previewed({ local: true });
      expect(preview.local_deferred).toBe(true);
      const again = await repreviewDeletion(s.store, { binding, local: true });
      expect(again.preview.local_deferred).toBe(true);
      const receipt = await confirm(binding, { local: true });
      expect(receipt.local_deferred).toBe(true);
      expect(receipt.states[0]).toEqual({
        place: "store",
        state: "logically_deleted",
        since: CONFIRMED,
        due: DUE,
        deferred_to_next_start: true,
      });
    },
    T,
  );

  it(
    "replayed: the states as they are now; past its expiry and not carried out, overdue; carried out, physically deleted since the tombstone and the residue retained until it is cleaned up",
    async () => {
      const { binding } = await previewed();
      const first = await confirm(binding);
      clock = "2026-11-11T09:00:00.000Z";
      const late = await confirm(binding);
      expect(late.replayed).toBe(true);
      expect(late.states[0]).toEqual({
        place: "store",
        state: "logically_deleted",
        since: CONFIRMED,
        due: DUE,
        overdue: true,
      });
      const executedAt = "2026-11-11T09:30:00.000Z";
      await executeDeletion(s.store, anchor, {
        tenant: TENANT as never,
        id: first.deletion.id,
        now: executedAt,
      });
      clock = "2026-11-11T10:00:00.000Z";
      expect((await confirm(binding)).states).toEqual([
        { place: "store", state: "physically_deleted", since: executedAt },
        { place: "backups", state: "retained", since: CONFIRMED, managed: false },
        { place: "residue", state: "retained", since: executedAt },
      ]);
    },
    T,
  );

  it(
    "the clean-up after the execution not done, in the process that ran it: the residue overdue, due at its next try; refused for want of a grant, what is missing and no due",
    async () => {
      const { binding } = await previewed();
      const first = await confirm(binding);
      const executedAt = "2026-11-11T09:30:00.000Z";
      await executeDeletion(s.store, anchor, {
        tenant: TENANT as never,
        id: first.deletion.id,
        now: executedAt,
      });
      // The same store, its in-place clean-up answering as told; the clean-up run on it, as the
      // service's runner runs it after the execution.
      let purge: () => Promise<PurgeOutcome> = async () => ({
        ok: false,
        why: "snapshot_timeout",
        holders: [],
      });
      const store: TenantStore = Object.assign(Object.create(s.store) as TenantStore, {
        purgeResidue: () => purge(),
        residueLacks: async () => [],
      });
      const system = (now: string) =>
        createOpsContext({
          tenant: TENANT,
          actor: "system",
          trigger: "purgeResidue",
          task: null,
          visibility: { kind: "all" },
          idempotency_window: 0,
          idempotency_key_window: 0,
          now,
          confirmation: null,
        });
      const run = (await runResidueCleanUp(store, system("2026-11-11T09:31:00.000Z"))) as Any;
      expect(run).toMatchObject({ outcome: "not_done", why: "snapshot_timeout" });
      clock = "2026-11-11T09:32:00.000Z";
      const overdue = {
        place: "residue",
        state: "retained",
        since: executedAt,
        due: run.nextAt,
        overdue: true,
      };
      expect((await confirm(binding, { store })).states[2]).toEqual(overdue);
      expect(((await pending(store, ctx(), { id: first.deletion.id })) as Any).states[2]).toEqual(
        overdue,
      );
      // Another process (another store object) knows nothing of it: retained, no due.
      expect((await confirm(binding)).states[2]).toEqual({
        place: "residue",
        state: "retained",
        since: executedAt,
      });
      purge = async () => {
        throw new PurgePermissionError("refused", "grants", { missing: ["pg_maintain"] });
      };
      expect(await runResidueCleanUp(store, system("2026-11-11T10:00:00.000Z"))).toMatchObject({
        outcome: "not_done",
        why: "purge_permission",
      });
      expect((await confirm(binding, { store })).states[2]).toEqual({
        place: "residue",
        state: "retained",
        since: executedAt,
        missing: ["pg_maintain"],
      });
    },
    T,
  );

  it(
    "a store that cannot clean up in place: the residue listed from the confirmation, with what is missing and no due",
    async () => {
      // The same store, saying at its open that it lacks a grant for the in-place clean-up.
      const store: TenantStore = Object.assign(Object.create(s.store) as TenantStore, {
        residueMode: { inPlace: false as const, missing: ["pg_maintain" as const] },
      });
      const { binding } = await previewed({ store });
      const receipt = await confirm(binding, { store });
      expect(receipt.states[2]).toEqual({
        place: "residue",
        state: "retained",
        since: CONFIRMED,
        missing: ["pg_maintain"],
      });
    },
    T,
  );

  it(
    "cancelled: its receipt given again lists no place, nothing was deleted",
    async () => {
      const { binding } = await previewed();
      const receipt = await confirm(binding);
      await resolve(s.store, ctx(), { id: receipt.deletion.id, decision: "cancel" }, { anchor });
      const again = await confirm(binding);
      expect([again.replayed, again.states]).toEqual([true, []]);
    },
    T,
  );
});
