// The deletion registry reconciled with the log (03-deletion «删除登记：恢复备份不让删除复活», the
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
  confirmDeletion,
  createOpsContext,
  createTenant,
  type DeletionEntry,
  previewDeletion,
  reconcileDeletionRegistry,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 60_000;
const TENANT = `tn_${"5".repeat(26)}` as never;
const USER = `u_${"6".repeat(26)}`;
const NOW = "2026-11-10T08:00:00.000Z";

let s: ReusableStore;
let dir: string;
let anchor: AnchorStore;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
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
          `SELECT s.source_id FROM sources s JOIN content c ON c.seq = s.seq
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
      expect(await reconciled()).toEqual({ kind: "agrees", corrected: [] });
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
        mismatches: [{ deletion: entry.deletion, registry, log }],
      });
      expect((await anchor.read(TENANT)).deletions).toEqual(before);
    },
    T,
  );
});
