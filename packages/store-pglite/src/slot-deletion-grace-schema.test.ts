// A whole slot's deletion confirmed, the slot frozen for its grace period: a `schema_draft` of
// the slot sent again is not replayed, as its receipt would hand over the frozen slot's document
// (04-contract §14). One that created the slot is judged as a new request (the name is still the
// frozen slot's); one that changed it gets `not_found` (`slot`). Nothing is written. Through the
// real schema and deletion paths. Fictional names and values.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  confirmSlotDeletion,
  createOpsContext,
  createTenant,
  policySet,
  previewSlotDeletion,
  readTail,
  resolve,
  schemaDraft,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { slotDeletionEntriesForTests } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"9".repeat(26)}`;
const USER = `u_${"2".repeat(26)}`;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

const NOTES = {
  name: "notes",
  kind: "base",
  description: "one row per note",
  time: { type: "none" },
  fields: [{ name: "what", type: "text", required: true, description: "what it was" }],
};

let s: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let minute = 0;
const now = () => `2026-12-01T09:${String(++minute % 60).padStart(2, "0")}:00.000Z`;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: "tidy",
    visibility: { kind: "all" },
    // An hour, not ten minutes: each call moves the clock a minute, and a resend here comes after
    // several (the drafts, the deletion's preview and confirmation).
    idempotency_window: 3_600_000,
    idempotency_key_window: 86_400_000,
    now: now(),
    confirmation: null,
  });

// A whole slot's registry entry is accepted by the anchor stores in tests only (not in this
// version, ../../kernel/src/store/anchor-slot-entries.ts).
let accepting = false;
beforeAll(async () => {
  accepting = slotDeletionEntriesForTests(true);
  s = await openReusable("saveslot-slot-deletion-grace-schema-");
}, T);
afterAll(async () => {
  slotDeletionEntriesForTests(accepting);
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  dir = mkdtempSync(join(tmpdir(), "saveslot-slot-deletion-grace-schema-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  for (const slot of ["diary", "ledger"]) {
    await schemaDraft(s.store, ctx(), {
      document: { slot, base_version: null, timezone: "UTC", tables: [NOTES] },
    });
  }
}, T);
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const slotId = async (name: string) =>
  (
    await s.store.read(
      async (tx) =>
        (
          await tx.query<{ id: string }>("SELECT id FROM slots WHERE name = $1", [name])
        ).rows,
    )
  )[0]?.id as string;
const tail = async () => s.store.read(async (tx) => (await readTail(tx))?.seq ?? 0);
const thrown = async (f: () => Promise<unknown>): Promise<Any> => {
  try {
    await f();
  } catch (e) {
    const x = e as { code?: string; detail?: Record<string, unknown> };
    if (x.code === undefined) throw e;
    return { code: x.code, ...(x.detail ?? {}) };
  }
  return undefined;
};
/** Confirms the deletion of the whole slot `name`, freezing it. */
const freeze = async (name: string) => {
  const { binding } = await previewSlotDeletion(s.store, ctx(), { slot_id: await slotId(name) });
  return confirmSlotDeletion(s.store, anchor, ctx(), { binding, handle: `dc_${name}` });
};

/** Cancels the slot's deletion as a cancellation would (no such step yet): the slot unfrozen. */
const unfreeze = async (name: string) => {
  const id = await slotId(name);
  await s.store.write(async (tx) => {
    await tx.query("UPDATE slots SET frozen_by = NULL WHERE id = $1", [id]);
    await tx.query("UPDATE deletions SET state = 'cancelled' WHERE slot_id = $1", [id]);
  });
};

// Text only the drafts hold, to tell whether an answer hands any of it over.
const SECRET = "jasmine-under-the-stairs";
const PLANTS = {
  name: "plants",
  kind: "base",
  description: `one row per plant, ${SECRET}`,
  time: { type: "none" },
  fields: [{ name: "kind", type: "text", required: true, description: "which plant" }],
};
const created = (key?: string) => ({
  ...(key !== undefined ? { idempotency_key: key } : {}),
  document: { slot: "garden", base_version: null, timezone: "UTC", tables: [NOTES, PLANTS] },
});
const changed = (slot: string, key?: string) => ({
  ...(key !== undefined ? { idempotency_key: key } : {}),
  document: { slot, base_version: 1, timezone: "UTC", tables: [NOTES, PLANTS] },
});

describe("a schema_draft of the frozen slot sent again (04-contract §14)", () => {
  for (const key of [undefined, "k-garden"])
    it(
      `one that created the slot (${key === undefined ? "request key" : "explicit key"}): not replayed, refused as a new request, nothing written`,
      async () => {
        const first = (await schemaDraft(s.store, ctx(), created(key))) as Any;
        expect(first.replayed).toBeUndefined();
        await freeze("garden");
        const at = await tail();
        const again = await thrown(() => schemaDraft(s.store, ctx(), created(key)));
        // Refused (the name is the frozen slot's), not a receipt.
        expect(again).toBeDefined();
        expect(again).not.toHaveProperty("replayed");
        expect(again).not.toHaveProperty("draft");
        expect(JSON.stringify(again)).not.toContain(first.slot_id);
        expect(JSON.stringify(again)).not.toContain(first.draft);
        expect(await tail()).toBe(at);
      },
      T,
    );

  for (const outcome of ["applied", "pending"] as const)
    for (const key of [undefined, "k-change"])
      it(
        `one that changed the slot (${outcome}, ${key === undefined ? "request key" : "explicit key"}): not_found (slot), nothing written`,
        async () => {
          if (outcome === "pending")
            await policySet(s.store, ctx(), { slot: "ledger", auto_apply: [] } as never);
          const first = (await schemaDraft(s.store, ctx(), changed("ledger", key))) as Any;
          expect(first.outcome).toBe(outcome);
          expect(first.replayed).toBeUndefined();
          await freeze("ledger");
          const at = await tail();
          const again = await thrown(() => schemaDraft(s.store, ctx(), changed("ledger", key)));
          expect(again).toMatchObject({ code: "not_found", reason: "slot", param: "slot" });
          expect(JSON.stringify(again)).not.toContain(SECRET);
          expect(JSON.stringify(again)).not.toContain(first.draft);
          expect(await tail()).toBe(at);
        },
        T,
      );
});

describe("a slot created, renamed, then frozen: the creation sent again (04-contract §14)", () => {
  it(
    "not_found (slot), for every caller: no second slot under the same request key, nothing written",
    async () => {
      const first = (await schemaDraft(s.store, ctx(), created("k-garden"))) as Any;
      expect(first.replayed).toBeUndefined();
      // garden renamed to yard: the name garden is free again.
      const renamed = (await schemaDraft(s.store, ctx(), {
        document: {
          slot: "garden",
          base_version: 1,
          timezone: "UTC",
          rename_to: "yard",
          tables: [NOTES, PLANTS],
        },
      })) as Any;
      // A renaming waits for its confirmation: the user confirms it.
      if (renamed.outcome === "pending")
        await resolve(s.store, ctx(), {
          id: renamed.item.id,
          decision: "confirm",
          item_ver: renamed.item.item_ver,
        });
      expect(await slotId("yard")).toBe(first.slot_id);
      await freeze("yard");
      const at = await tail();
      const again = await thrown(() => schemaDraft(s.store, ctx(), created("k-garden")));
      expect(again).toMatchObject({ code: "not_found", reason: "slot", param: "slot" });
      expect(JSON.stringify(again)).not.toContain("yard");
      expect(JSON.stringify(again)).not.toContain(first.slot_id);
      expect(await tail()).toBe(at);
      expect(await slotId("garden")).toBeUndefined();
    },
    T,
  );
});

describe("the same, the slot not frozen: replayed as before", () => {
  it(
    "before the confirmation, and once the deletion is cancelled",
    async () => {
      const made = (await schemaDraft(s.store, ctx(), created())) as Any;
      await policySet(s.store, ctx(), { slot: "diary", auto_apply: [] } as never);
      const pending = (await schemaDraft(s.store, ctx(), changed("diary"))) as Any;
      const applied = (await schemaDraft(s.store, ctx(), changed("ledger", "k-ledger"))) as Any;
      expect([made.outcome, pending.outcome, applied.outcome]).toEqual([
        "applied",
        "pending",
        "applied",
      ]);
      const resend = async () => {
        const at = await tail();
        const out = [
          await schemaDraft(s.store, ctx(), created()),
          await schemaDraft(s.store, ctx(), changed("diary")),
          await schemaDraft(s.store, ctx(), changed("ledger", "k-ledger")),
        ] as Any[];
        expect(await tail()).toBe(at);
        return out;
      };
      const before = await resend();
      expect(before.map((x) => x.replayed)).toEqual([true, true, true]);
      expect(before.map((x) => x.draft)).toEqual([made.draft, pending.draft, applied.draft]);
      expect(before[0].document).toEqual(made.document);
      // Frozen and the deletion cancelled: replayed again.
      for (const slot of ["garden", "diary", "ledger"]) {
        await freeze(slot);
        await unfreeze(slot);
      }
      const after = await resend();
      expect(after.map((x) => x.replayed)).toEqual([true, true, true]);
      expect(after.map((x) => x.draft)).toEqual([made.draft, pending.draft, applied.draft]);
    },
    T,
  );
});
