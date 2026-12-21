// A frozen slot's name stays taken (03-data-model/03-deletion «Deleting a whole slot», "Its name
// stays taken"; 07 «A draft that renames a slot also judges the new name again at confirmation»;
// 04-contract §14): a user session creating a slot of that name, renaming one to it, or confirming
// such a rename gets `invalid_argument` (`name_pending_deletion`) with the deletion and when it is
// due; any other caller the answer for a name in use, as before. Judged after the request key and
// before the document is compiled (C4); nothing written. Fictional names.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  confirmSlotDeletion,
  createOpsContext,
  createTenant,
  issueConnection,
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
const ctx = (actor = USER) =>
  createOpsContext({
    tenant: TENANT,
    actor,
    trigger: null,
    task: null,
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: now(),
    confirmation: null,
  });

let accepting = false;
beforeAll(async () => {
  accepting = slotDeletionEntriesForTests(true);
  s = await openReusable("saveslot-slot-deletion-names-");
}, T);
afterAll(async () => {
  slotDeletionEntriesForTests(accepting);
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  dir = mkdtempSync(join(tmpdir(), "saveslot-slot-deletion-names-anchor-"));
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
/** Confirms the deletion of the whole slot `name`, freezing it: its deletion and when it is due. */
const freeze = async (name: string): Promise<{ deletion: string; due: string }> => {
  const id = await slotId(name);
  const { binding } = await previewSlotDeletion(s.store, ctx(), { slot_id: id });
  const r = (await confirmSlotDeletion(s.store, anchor, ctx(), {
    binding,
    handle: `dc_${name}`,
  })) as Any;
  const row = (
    await s.store.read(
      async (tx) =>
        (
          await tx.query<{ id: string; due_at: string }>(
            "SELECT id, due_at FROM deletions WHERE slot_id = $1 AND state = 'pending'",
            [id],
          )
        ).rows,
    )
  )[0];
  expect(r).toBeDefined();
  return { deletion: row?.id as string, due: row?.due_at as string };
};
/**
 * The deletion of `name` cancelled, as `slots.cancel_deletion` leaves it (not in this version: the
 * same rows as ./slot-deletion-grace-schema.test.ts's).
 */
const unfreeze = async (name: string) => {
  const id = await slotId(name);
  await s.store.write(async (tx) => {
    await tx.query("UPDATE slots SET frozen_by = NULL WHERE id = $1", [id]);
    await tx.query("UPDATE deletions SET state = 'cancelled' WHERE slot_id = $1", [id]);
  });
};
/** A connection whose range is every slot, with saveslot.schema. */
const connection = async () =>
  (
    await issueConnection(s.store, ctx(), {
      name: "desk",
      scopes: ["saveslot.read", "saveslot.write", "saveslot.schema"],
      via: "token",
    })
  ).id;
// Not the document the slots were made with in beforeEach: a request of its own (another request
// key), not a resend of theirs (resends are 04-contract §14's, below).
const ENTRIES = { ...NOTES, description: "one row per entry" };
const create = (slot: string, more: Record<string, unknown> = {}) => ({
  document: { slot, base_version: null, timezone: "UTC", tables: [ENTRIES], ...more },
});
const rename = (to: string) => ({
  document: { slot: "ledger", base_version: 1, timezone: "UTC", rename_to: to, tables: [NOTES] },
});

describe("creating a slot of a frozen slot's name", () => {
  it(
    "a user session: name_pending_deletion with the deletion and its expiry, ASCII case aside; nothing written",
    async () => {
      const held = await freeze("diary");
      for (const name of ["diary", "DIARY"]) {
        const at = await tail();
        const e = await thrown(() => schemaDraft(s.store, ctx(), create(name)));
        expect(e).toEqual({
          code: "invalid_argument",
          reason: "name_pending_deletion",
          param: "slot",
          deletion: held.deletion,
          expires_at: held.due,
        });
        expect(await tail()).toBe(at);
      }
    },
    T,
  );

  it(
    "judged before the document is compiled: a document that would not compile gets it too",
    async () => {
      const held = await freeze("diary");
      const broken = create("diary", { tables: [{ ...NOTES, description: "" }] });
      expect(await thrown(() => schemaDraft(s.store, ctx(), broken))).toMatchObject({
        reason: "name_pending_deletion",
        deletion: held.deletion,
      });
    },
    T,
  );

  it(
    "another caller: the answer for a name in use, as before, nothing of the deletion",
    async () => {
      const c = await connection();
      const held = await freeze("diary");
      const e = await thrown(() => schemaDraft(s.store, ctx(c), create("diary")));
      expect(e).toMatchObject({ code: "validation_failed" });
      expect(JSON.stringify(e)).toContain("duplicate_name");
      expect(JSON.stringify(e)).not.toContain(held.deletion);
      expect(JSON.stringify(e)).not.toContain("name_pending_deletion");
    },
    T,
  );

  it(
    "judged ahead of the limit on slots: with 100 slots, the frozen one among them, name_pending_deletion",
    async () => {
      // diary and ledger, then 98 more: 100, the limit.
      for (let i = 1; i <= 98; i++) await schemaDraft(s.store, ctx(), create(`s${i}`));
      const held = await freeze("diary");
      expect(await thrown(() => schemaDraft(s.store, ctx(), create("diary")))).toMatchObject({
        code: "invalid_argument",
        reason: "name_pending_deletion",
        deletion: held.deletion,
      });
      // Another name: the limit, as before.
      const other = await thrown(() => schemaDraft(s.store, ctx(), create("s101")));
      expect(other).toMatchObject({ code: "validation_failed" });
      expect(JSON.stringify(other)).not.toContain("name_pending_deletion");
    },
    T,
  );

  it(
    "the deletion cancelled: duplicate_name again, the slot's own creation replayed again",
    async () => {
      const first = (await schemaDraft(s.store, ctx(), create("garden"))) as Any;
      await freeze("garden");
      expect(
        await thrown(() =>
          schemaDraft(s.store, ctx(), create("garden", { timezone: "Asia/Shanghai" })),
        ),
      ).toMatchObject({
        reason: "name_pending_deletion",
      });
      await unfreeze("garden");
      const again = await thrown(() =>
        schemaDraft(s.store, ctx(), create("garden", { timezone: "Asia/Shanghai" })),
      );
      expect(JSON.stringify(again)).toContain("duplicate_name");
      expect(JSON.stringify(again)).not.toContain("name_pending_deletion");
      expect(await schemaDraft(s.store, ctx(), create("garden"))).toMatchObject({
        replayed: true,
        slot_id: first.slot_id,
      });
    },
    T,
  );

  it(
    "a creation sent again whose slot is frozen since: the same answer (04-contract §14, C1)",
    async () => {
      const first = (await schemaDraft(s.store, ctx(), create("garden"))) as Any;
      expect(first.replayed).toBeUndefined();
      const held = await freeze("garden");
      const at = await tail();
      expect(await thrown(() => schemaDraft(s.store, ctx(), create("garden")))).toMatchObject({
        code: "invalid_argument",
        reason: "name_pending_deletion",
        deletion: held.deletion,
      });
      expect(await tail()).toBe(at);
    },
    T,
  );
});

describe("renaming a slot to a frozen slot's name", () => {
  it(
    "at submission, a user session: name_pending_deletion on rename_to; another caller: duplicate_name",
    async () => {
      const c = await connection();
      const held = await freeze("diary");
      const at = await tail();
      expect(await thrown(() => schemaDraft(s.store, ctx(), rename("diary")))).toEqual({
        code: "invalid_argument",
        reason: "name_pending_deletion",
        param: "rename_to",
        deletion: held.deletion,
        expires_at: held.due,
      });
      const other = await thrown(() => schemaDraft(s.store, ctx(c), rename("diary")));
      expect(JSON.stringify(other)).toContain("duplicate_name");
      expect(JSON.stringify(other)).not.toContain(held.deletion);
      expect(await tail()).toBe(at);
    },
    T,
  );

  it(
    "at confirmation, the name frozen since the draft: a user session name_pending_deletion, another caller name_taken; the item stays open",
    async () => {
      const c = await connection();
      await policySet(s.store, ctx(), { slot: "ledger", auto_apply: [] } as never);
      const pending = (await schemaDraft(s.store, ctx(), rename("diary2"))) as Any;
      expect(pending.outcome).toBe("pending");
      // diary2 is made, then its deletion confirmed: the name the draft asks for is frozen.
      await schemaDraft(s.store, ctx(), create("diary2"));
      const held = await freeze("diary2");
      const at = await tail();
      const confirm = (actor: string) =>
        thrown(() =>
          resolve(s.store, ctx(actor), {
            id: pending.item.id,
            decision: "confirm",
            item_ver: pending.item.item_ver,
          }),
        );
      expect(await confirm(USER)).toEqual({
        code: "invalid_argument",
        reason: "name_pending_deletion",
        param: "decision",
        deletion: held.deletion,
        expires_at: held.due,
      });
      const other = await confirm(c);
      expect(other).toMatchObject({ code: "draft_outdated", reason: "name_taken" });
      expect(JSON.stringify(other)).not.toContain(held.deletion);
      expect(await tail()).toBe(at);
      // The item stays open: once the deletion is cancelled, still name_taken (the slot is back);
      // rejected, it closes.
      await unfreeze("diary2");
      expect(await confirm(USER)).toMatchObject({ code: "draft_outdated", reason: "name_taken" });
      await resolve(s.store, ctx(), {
        id: pending.item.id,
        decision: "reject",
        item_ver: pending.item.item_ver,
      });
    },
    T,
  );
});

describe("a name not held by a frozen slot", () => {
  it(
    "a live slot's name: duplicate_name for a user session too, as before",
    async () => {
      const e = await thrown(() => schemaDraft(s.store, ctx(), create("diary")));
      expect(JSON.stringify(e)).toContain("duplicate_name");
      expect(JSON.stringify(e)).not.toContain("name_pending_deletion");
    },
    T,
  );
});
