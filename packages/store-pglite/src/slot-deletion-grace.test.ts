// A whole slot's deletion confirmed, the slot frozen for its grace period (data-model 03-deletion
// «Deleting a whole slot», «During the grace period»): what the slot's own requests sent again are
// answered, and that it still takes its place under the limit on slots. Through the real write,
// schema and deletion paths. Fictional names and values.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  confirmSlotDeletion,
  createOpsContext,
  createTenant,
  previewSlotDeletion,
  readTail,
  schemaDraft,
  write,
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
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: now(),
    confirmation: null,
  });

// A whole slot's registry entry is accepted by the anchor stores in tests only (not in this
// version, ../../kernel/src/store/anchor-slot-entries.ts).
let accepting = false;
beforeAll(async () => {
  accepting = slotDeletionEntriesForTests(true);
  s = await openReusable("saveslot-slot-deletion-grace-");
}, T);
afterAll(async () => {
  slotDeletionEntriesForTests(accepting);
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  dir = mkdtempSync(join(tmpdir(), "saveslot-slot-deletion-grace-anchor-"));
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

describe("a request of the frozen slot sent again (03-deletion «During the grace period»)", () => {
  // As for "the slot has left the range" (04-contract section 5, step 0): `unknown_table`, nothing
  // written, no `original_deleted`, the receipt's row IDs and values not handed over.
  const request = (what: string, key?: string) => ({
    sv: 1,
    ...(key !== undefined ? { idempotency_key: key } : {}),
    evidence: [{ kind: "user_message", text: `wrote ${what}` }],
    ops: [{ intent: "insert", table: "diary.notes", set: { what } }],
  });

  it(
    "by its request key: unknown_table, nothing written",
    async () => {
      const first = (await write(s.store, ctx(), request("tea"))) as Any;
      expect(first.replayed).toBeUndefined();
      // The same request again, before: the first receipt replayed.
      expect(await write(s.store, ctx(), request("tea"))).toMatchObject({ replayed: true });
      await freeze("diary");
      const at = await tail();
      const again = await thrown(() => write(s.store, ctx(), request("tea")));
      expect(again).toMatchObject({ code: "unknown_table" });
      expect(again).not.toHaveProperty("original_deleted");
      expect(JSON.stringify(again)).not.toContain(first.ops[0].target.row);
      expect(await tail()).toBe(at);
    },
    T,
  );

  it(
    "by an explicit idempotency key, the same content or other: unknown_table, nothing written",
    async () => {
      const first = (await write(s.store, ctx(), request("rain", "k-rain"))) as Any;
      await freeze("diary");
      const at = await tail();
      for (const r of [request("rain", "k-rain"), request("snow", "k-rain")]) {
        const again = await thrown(() => write(s.store, ctx(), r));
        expect(again).toMatchObject({ code: "unknown_table" });
        expect(again).not.toHaveProperty("original_deleted");
        expect(JSON.stringify(again)).not.toContain(first.ops[0].target.row);
      }
      expect(await tail()).toBe(at);
    },
    T,
  );

  it(
    "another slot's requests sent again are replayed as before",
    async () => {
      const r = {
        ...request("tea"),
        ops: [{ intent: "insert", table: "ledger.notes", set: { what: "tea" } }],
      };
      await write(s.store, ctx(), r);
      await freeze("diary");
      expect(await write(s.store, ctx(), r)).toMatchObject({ replayed: true });
    },
    T,
  );
});

describe("the limit on slots (03-deletion «During the grace period»: the place is freed only on execution)", () => {
  it(
    "a frozen slot still takes its place: the 101st slot is refused",
    async () => {
      // diary and ledger, then 98 more: 100.
      for (let i = 1; i <= 98; i++) {
        await schemaDraft(s.store, ctx(), {
          document: { slot: `s${i}`, base_version: null, timezone: "UTC", tables: [NOTES] },
        });
      }
      await freeze("diary");
      const at = await tail();
      const refused = await thrown(() =>
        schemaDraft(s.store, ctx(), {
          document: { slot: "s101", base_version: null, timezone: "UTC", tables: [NOTES] },
        }),
      );
      expect(refused).toMatchObject({ code: "validation_failed" });
      expect(JSON.stringify(refused)).toContain("100");
      expect(await tail()).toBe(at);
    },
    T,
  );
});
