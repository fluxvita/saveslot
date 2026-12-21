// The `deletion_overdue` notice (04-contract-types §7 `Notice`; 04-contract §13): a deletion whose
// grace period is over and whose tombstone is not recorded yet, told in the calls that involve its
// slot, until it is carried out; none before it falls due, none once cancelled. A privacy
// deletion's only: a whole slot's deletion past its expiry is told by its status. Fictional names.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  confirmDeletion,
  confirmSlotDeletion,
  createOpsContext,
  createTenant,
  deletionOverdueNotices,
  executeDeletion,
  previewDeletion,
  previewSlotDeletion,
  type ReadTx,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { slotDeletionEntriesForTests } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"2".repeat(26)}`;
const ALL = { kind: "all" } as const;

let s: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let minute = 0;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: `u_${"1".repeat(26)}`,
    trigger: null,
    task: "w",
    visibility: ALL,
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-11-10T08:${String(++minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

beforeAll(async () => {
  s = await openReusable("saveslot-overdue-notice-");
}, T);
afterAll(async () => {
  await s?.close();
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  dir = mkdtempSync(join(tmpdir(), "saveslot-overdue-notice-anchor-"));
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

/** A lunch said, and the deletion of its words confirmed: the deletion's ID and due time. */
const confirmed = async () => {
  await write(s.store, ctx(), {
    sv: 1,
    evidence: [{ kind: "user_message", text: "lunch was 12" }],
    ops: [{ intent: "insert", table: "lunches", set: { amount: "12" } }],
  });
  const id = (
    await s.store.read((tx: ReadTx) =>
      tx.query<{ source_id: string }>("SELECT source_id FROM sources ORDER BY seq LIMIT 1"),
    )
  ).rows[0]?.source_id as string;
  const { binding } = await previewDeletion(s.store, { sources: [id] });
  const r: Any = await confirmDeletion(s.store, anchor, ctx(), { binding, handle: "dc_1" });
  return { id: r.deletion.id as string, due: r.deletion.expires_at as string };
};
const later = (instant: string, ms: number) => new Date(Date.parse(instant) + ms).toISOString();

describe("the deletion_overdue notice", () => {
  it(
    "none before the deletion falls due; one for the slot once it has, until it is carried out",
    async () => {
      const d = await confirmed();
      const refs = { slots: ["home"] };
      expect(await deletionOverdueNotices(s.store, ALL, refs, later(d.due, -1))).toEqual([]);
      expect(await deletionOverdueNotices(s.store, ALL, refs, d.due)).toEqual([
        { code: "deletion_overdue", slot: "home", item: d.id },
      ]);
      // A call involving the slot by a table, as a query names it.
      expect(await deletionOverdueNotices(s.store, ALL, { tables: ["lunches"] }, d.due)).toEqual([
        { code: "deletion_overdue", slot: "home", item: d.id },
      ]);
      await executeDeletion(s.store, anchor, { tenant: TENANT as never, id: d.id, now: d.due });
      expect(await deletionOverdueNotices(s.store, ALL, refs, later(d.due, 60_000))).toEqual([]);
    },
    T,
  );

  it(
    "none for a deletion cancelled, nor for a call that does not involve its slot",
    async () => {
      const d = await confirmed();
      expect(await deletionOverdueNotices(s.store, ALL, { slots: ["elsewhere"] }, d.due)).toEqual(
        [],
      );
      await resolve(s.store, ctx(), { id: d.id, decision: "cancel" } as never, { anchor } as never);
      expect(await deletionOverdueNotices(s.store, ALL, { slots: ["home"] }, d.due)).toEqual([]);
    },
    T,
  );

  it(
    "none for a whole slot's deletion past its expiry, even were its slot involved",
    async () => {
      const accepting = slotDeletionEntriesForTests(true);
      try {
        await write(s.store, ctx(), {
          sv: 1,
          ops: [{ intent: "insert", table: "lunches", set: { amount: "12" } }],
        });
        const slot = (
          await s.store.read((tx: ReadTx) =>
            tx.query<{ id: string }>("SELECT id FROM slots WHERE name = 'home'"),
          )
        ).rows[0]?.id as string;
        const c = ctx();
        const { binding } = await previewSlotDeletion(s.store, c, { slot_id: slot });
        const r: Any = await confirmSlotDeletion(s.store, anchor, c, {
          binding,
          handle: "dc_whole",
        });
        const due = r.deletion.expires_at as string;
        // Frozen, the slot is in no call: nothing to tell whatever the filter.
        expect(await deletionOverdueNotices(s.store, ALL, { slots: ["home"] }, due)).toEqual([]);
        // The slot made visible by hand, the deletion still pending and due: still no notice, as
        // the notice is a privacy deletion's (04-contract «notices[]»).
        await s.store.write((tx) =>
          tx.query("UPDATE slots SET frozen_by = NULL WHERE id = $1", [slot]),
        );
        expect(await deletionOverdueNotices(s.store, ALL, { slots: ["home"] }, due)).toEqual([]);
      } finally {
        slotDeletionEntriesForTests(accepting);
      }
    },
    T,
  );
});
