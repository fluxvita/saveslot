// A whole slot's deletion confirmed, the slot frozen for its grace period (data-model 03-deletion
// «During the grace period»: the slot does not exist for any caller): a privacy deletion's handle
// bound to it is answered as one never given, its sources as not there, `activity` takes it by its
// ID only; a privacy deletion in it falling due is carried out as usual. Through the real write and
// deletion paths. Fictional names and values.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  activity,
  CONFIRM_NOT_GIVEN,
  confirmDeletion,
  confirmSlotDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  previewDeletion,
  previewSlotDeletion,
  readTail,
  repreviewDeletion,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { slotDeletionEntriesForTests } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"8".repeat(26)}`;
const USER = `u_${"4".repeat(26)}`;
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
const ctx = (at = now()) =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: "tidy",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: at,
    confirmation: null,
  });

// A whole slot's registry entry is accepted by the anchor stores in tests only.
let accepting = false;
beforeAll(async () => {
  accepting = slotDeletionEntriesForTests(true);
  s = await openReusable("saveslot-slot-deletion-grace-handles-");
}, T);
afterAll(async () => {
  slotDeletionEntriesForTests(accepting);
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  dir = mkdtempSync(join(tmpdir(), "saveslot-slot-deletion-grace-handles-anchor-"));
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
const frozenBy = async (name: string) =>
  (
    await s.store.read(
      async (tx) =>
        (
          await tx.query<{ frozen_by: string | null }>(
            "SELECT frozen_by FROM slots WHERE name = $1",
            [name],
          )
        ).rows,
    )
  )[0]?.frozen_by;
const tail = async () => s.store.read(async (tx) => (await readTail(tx))?.seq ?? 0);
const thrown = async (f: () => Promise<unknown>): Promise<Any> => {
  try {
    await f();
  } catch (e) {
    const x = e as { code?: string; message?: string; detail?: Record<string, unknown> };
    if (x.code === undefined) throw e;
    return { code: x.code, message: x.message, ...(x.detail ?? {}) };
  }
  return undefined;
};
/** Confirms the deletion of the whole slot `name`, freezing it. */
const freeze = async (name: string) => {
  const { binding } = await previewSlotDeletion(s.store, ctx(), { slot_id: await slotId(name) });
  return confirmSlotDeletion(s.store, anchor, ctx(), { binding, handle: `dc_${name}` });
};
/** Writes a note in `slot` with its own source; returns the source's external ID. */
const note = async (slot: string, what: string): Promise<string> => {
  await write(s.store, ctx(), {
    sv: 1,
    evidence: [{ kind: "user_message", text: `wrote ${what}` }],
    ops: [{ intent: "insert", table: `${slot}.notes`, set: { what } }],
  });
  return s.store.read(async (tx) => {
    const r = await tx.query<{ source_id: string }>(
      `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
       WHERE c.path = 'text' AND c.body LIKE $1`,
      [`%wrote ${what}%`],
    );
    return r.rows[0]?.source_id as string;
  });
};
/** The answer for a handle the service never gave (04-contract §12, «deletion_preview»). */
const NOT_GIVEN = {
  code: "invalid_argument",
  message: CONFIRM_NOT_GIVEN,
  reason: "malformed",
  param: "confirm",
};

describe("a privacy deletion's handle bound to a slot frozen since (03-deletion «During the grace period»)", () => {
  it(
    "delete {confirm} resent and deletion_preview {confirm}: the answer for a handle never given",
    async () => {
      const src = await note("diary", "tea");
      const { binding } = await previewDeletion(s.store, { sources: [src] });
      const handle = "dc_tea";
      const first = (await confirmDeletion(s.store, anchor, ctx(), { binding, handle })) as Any;
      // Resent before the freeze: replayed.
      expect(await confirmDeletion(s.store, anchor, ctx(), { binding, handle })).toMatchObject({
        replayed: true,
      });
      await freeze("diary");
      const at = await tail();
      const resent = await thrown(() =>
        confirmDeletion(s.store, anchor, ctx(), { binding, handle }),
      );
      expect(resent).toEqual(NOT_GIVEN);
      const repreview = await thrown(() => repreviewDeletion(s.store, { binding }));
      expect(repreview).toEqual(NOT_GIVEN);
      // Past its expiry too: the same answer, not handle_expired.
      expect(await thrown(() => repreviewDeletion(s.store, { binding, expired: true }))).toEqual(
        NOT_GIVEN,
      );
      for (const x of [resent, repreview]) {
        const text = JSON.stringify(x);
        expect(text).not.toContain(first.deletion.id);
        expect(text).not.toContain("notes");
        expect(text).not.toContain(first.rows[0].target.row);
      }
      expect(await tail()).toBe(at);
    },
    T,
  );

  it(
    "a handle previewed but not confirmed: delete {confirm} is the answer for a handle never given",
    async () => {
      const src = await note("diary", "rain");
      const { binding } = await previewDeletion(s.store, { sources: [src] });
      await freeze("diary");
      const at = await tail();
      expect(
        await thrown(() => confirmDeletion(s.store, anchor, ctx(), { binding, handle: "dc_r" })),
      ).toEqual(NOT_GIVEN);
      expect(await tail()).toBe(at);
    },
    T,
  );

  it(
    "another slot's handle is answered as before",
    async () => {
      const src = await note("ledger", "coffee");
      const { binding } = await previewDeletion(s.store, { sources: [src] });
      await confirmDeletion(s.store, anchor, ctx(), { binding, handle: "dc_c" });
      await freeze("diary");
      expect(
        await confirmDeletion(s.store, anchor, ctx(), { binding, handle: "dc_c" }),
      ).toMatchObject({ replayed: true });
    },
    T,
  );
});

describe("a privacy deletion_preview by sources of a frozen slot: as sources not there", () => {
  it(
    "a source present and one pending deletion: not_found, each unknown, no deletion",
    async () => {
      const kept = await note("diary", "tea");
      const gone = await note("diary", "rain");
      const { binding } = await previewDeletion(s.store, { sources: [gone] });
      const d = (await confirmDeletion(s.store, anchor, ctx(), { binding, handle: "dc_g" })) as Any;
      await freeze("diary");
      const out = await thrown(() => previewDeletion(s.store, { sources: [kept, gone] }));
      expect(out).toMatchObject({ code: "not_found", reason: "source", param: "sources" });
      expect(out.sources).toEqual([
        { id: kept, state: "unknown" },
        { id: gone, state: "unknown" },
      ]);
      expect(JSON.stringify(out)).not.toContain(d.deletion.id);
      expect(JSON.stringify(out)).not.toContain("pending_deletion");
      // One alone: the same.
      expect(await thrown(() => previewDeletion(s.store, { sources: [kept] }))).toMatchObject({
        code: "not_found",
        sources: [{ id: kept, state: "unknown" }],
      });
    },
    T,
  );
});

describe("activity's slot parameter and a frozen slot: by its ID only", () => {
  it(
    "by its name: not_found (slot); by its ID: the deletion's entry",
    async () => {
      await note("diary", "tea");
      const id = await slotId("diary");
      await freeze("diary");
      const feed = (params: unknown) => activity(s.store, ctx(), params) as Promise<Any>;
      expect(await thrown(() => feed({ slot: "diary" }))).toMatchObject({
        code: "not_found",
        reason: "slot",
        param: "slot",
      });
      expect(await thrown(() => feed({ slot: "DIARY" }))).toMatchObject({
        code: "not_found",
        reason: "slot",
      });
      const byId = await feed({ slot: id });
      expect(byId.entries.map((e: Any) => [e.kind, e.event_type, e.slot_id])).toEqual([
        ["deletion", "deletion.confirmed", id],
      ]);
      // A visible slot by its name, as before.
      expect((await feed({ slot: "ledger" })).entries).toBeDefined();
    },
    T,
  );
});

describe("a privacy deletion in the slot falling due in the whole slot's grace period", () => {
  it(
    "is carried out as usual: its tombstone appended, its state executed; the slot stays frozen",
    async () => {
      const src = await note("diary", "tea");
      const { binding } = await previewDeletion(s.store, { sources: [src] });
      const d = (await confirmDeletion(s.store, anchor, ctx(), { binding, handle: "dc_t" })) as Any;
      const whole = (await freeze("diary")) as Any;
      const before = await frozenBy("diary");
      expect(before).not.toBeNull();
      const out = await executeDeletion(s.store, anchor, {
        tenant: TENANT as never,
        id: d.deletion.id,
        now: "2026-12-02T10:00:00.000Z" as never,
        ifDueBy: "2026-12-02T10:00:00.000Z",
      });
      expect(out?.seq).toBe(await tail());
      const [event, state, source] = await s.store.read(async (tx) => [
        (
          await tx.query<{ type: string; slot: string }>(
            "SELECT type, slot FROM log_events WHERE seq = $1",
            [out?.seq ?? null],
          )
        ).rows[0],
        (
          await tx.query<{ state: string }>("SELECT state FROM deletions WHERE id = $1", [
            d.deletion.id,
          ])
        ).rows[0]?.state,
        (
          await tx.query<{ deletion_state: string }>(
            "SELECT deletion_state FROM sources WHERE source_id = $1",
            [src],
          )
        ).rows[0]?.deletion_state,
      ]);
      expect(event).toMatchObject({ type: "deletion.executed", slot: await slotId("diary") });
      expect(state).toBe("executed");
      expect(source).toBe("removed");
      expect(
        (await anchor.read(TENANT as never)).deletions.find((x) => x.deletion === d.deletion.id)
          ?.state,
      ).toBe("executed");
      expect(await frozenBy("diary")).toBe(before);
      expect(whole).toBeDefined();
    },
    T,
  );
});
