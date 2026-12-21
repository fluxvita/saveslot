// A whole slot's deletion cancelled, queried and listed, the kernel's interface (04-contract
// «slots.cancel_deletion», «slots.deletion_status», «slots.list_deletions»): the entries not built
// yet answer `not_in_this_version` naming their operation, and `deletionKindOf` tells a whole slot's
// deletion from a privacy deletion and from an ID that is none. Fictional names.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  cancelSlotDeletion,
  confirmDeletion,
  confirmSlotDeletion,
  createOpsContext,
  createTenant,
  deletionKindOf,
  listSlotDeletions,
  previewDeletion,
  previewSlotDeletion,
  schemaDraft,
  slotDeletionStatus,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { slotDeletionEntriesForTests } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"7".repeat(26)}`;
const USER = `u_${"2".repeat(26)}`;
const ABSENT = `pi_${"9".repeat(16)}`;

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
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: "tidy",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-12-01T09:${String(++minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });

let accepting = false;
beforeAll(async () => {
  accepting = slotDeletionEntriesForTests(true);
  s = await openReusable("saveslot-slot-deletion-cancel-");
}, T);
afterAll(async () => {
  slotDeletionEntriesForTests(accepting);
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  dir = mkdtempSync(join(tmpdir(), "saveslot-slot-deletion-cancel-anchor-"));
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

const thrown = async (f: () => Promise<unknown>) => {
  try {
    await f();
  } catch (e) {
    const x = e as { code?: string; detail?: Record<string, unknown> };
    if (x.code === undefined) throw e;
    return { code: x.code, ...(x.detail ?? {}) };
  }
  return undefined;
};
const slotId = async (name: string) =>
  s.store.read(
    async (tx) =>
      (await tx.query<{ id: string }>("SELECT id FROM slots WHERE name = $1", [name])).rows[0]
        ?.id as string,
  );
const kindOf = (id: string) => s.store.read((tx) => deletionKindOf(tx, id));

describe("the entries not built yet", () => {
  it("answer not_in_this_version, naming their operation", async () => {
    expect(
      await thrown(() => cancelSlotDeletion(s.store, anchor, ctx(), { deletion: ABSENT })),
    ).toEqual({
      code: "not_in_this_version",
      reason: "operation",
      operation: "slots.cancel_deletion",
    });
    expect(await thrown(() => slotDeletionStatus(s.store, ctx(), { deletion: ABSENT }))).toEqual({
      code: "not_in_this_version",
      reason: "operation",
      operation: "slots.deletion_status",
    });
    expect(await thrown(() => listSlotDeletions(s.store, ctx(), { state: "pending" }))).toEqual({
      code: "not_in_this_version",
      reason: "operation",
      operation: "slots.list_deletions",
    });
  });
});

describe("deletionKindOf", () => {
  it(
    "is slot for a whole slot's deletion, privacy for a privacy deletion, undefined for none",
    async () => {
      await write(s.store, ctx(), {
        sv: 1,
        evidence: [{ kind: "user_message", text: "bought a lamp" }],
        ops: [{ intent: "insert", table: "ledger.notes", set: { what: "lamp" } }],
      });
      const source = await s.store.read(
        async (tx) =>
          (await tx.query<{ source_id: string }>("SELECT source_id FROM sources")).rows[0]
            ?.source_id as string,
      );
      const { binding: p } = await previewDeletion(s.store, { sources: [source] });
      const privacy = (
        await confirmDeletion(s.store, anchor, ctx(), { binding: p, handle: "dc_p" })
      ).deletion.id;

      const { binding } = await previewSlotDeletion(s.store, ctx(), {
        slot_id: await slotId("diary"),
      });
      const whole = (await confirmSlotDeletion(s.store, anchor, ctx(), { binding, handle: "dc_w" }))
        .deletion.id;

      expect(await kindOf(whole)).toBe("slot");
      expect(await kindOf(privacy)).toBe("privacy");
      expect(await kindOf(ABSENT)).toBeUndefined();
    },
    T,
  );
});
