// A schema_draft that changed a slot, sent again once the slot is no longer in the caller's range
// (04-contract §12, "replaying as the original receipt checks the range first"; §14): a connection's
// range narrowed since, or the slot removed. Not replayed, as its receipt would hand over the slot's
// document: `not_found` (`slot`), as for any slot outside the range, nothing written. One that
// created a slot removed since is replayed (09-event-format §5.4 `slot.removed`), so that a late
// resend does not make the slot again. Fictional names and values.

import {
  createOpsContext,
  createTenant,
  issueConnection,
  policySet,
  readTail,
  removeSlot,
  schemaDraft,
} from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"9".repeat(26)}`;
const USER = `u_${"2".repeat(26)}`;
/** Text only the draft holds, to tell whether an answer hands any of it over. */
const SECRET = "jasmine-under-the-stairs";
// biome-ignore lint/suspicious/noExplicitAny: receipts read loosely in a test
type Any = any;

const table = (name: string, description: string) => ({
  name,
  kind: "base",
  description,
  time: { type: "none" },
  fields: [{ name: "what", type: "text", required: true, description: "what it was" }],
});
const NOTES = table("notes", "one row per note");

let s: ReusableStore;
let minute = 0;
const ctx = (actor: string, slots?: readonly string[]) =>
  createOpsContext({
    tenant: TENANT,
    actor,
    trigger: null,
    task: "tidy",
    visibility: (slots === undefined
      ? { kind: "all" }
      : { kind: "scoped", slots: [...slots].sort().map((slot) => ({ slot })) }) as never,
    idempotency_window: 3_600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-12-01T09:${String(++minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });

let ids: Record<string, string>;
/** Two connections: the one that sends the drafts, and one that never did. */
let AGENT: string;
let OTHER: string;
beforeAll(async () => {
  s = await openReusable("saveslot-schema-draft-resend-range-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  await createTenant(s.store, ctx(USER));
  ids = {};
  for (const slot of ["diary", "ledger"]) {
    const r = (await schemaDraft(s.store, ctx(USER), {
      document: { slot, base_version: null, timezone: "UTC", tables: [NOTES] },
    })) as Any;
    ids[slot] = r.slot_id;
  }
  const issued = async (name: string) =>
    ((await issueConnection(s.store, ctx(USER), { name, via: "token" } as never)) as Any)
      .id as string;
  AGENT = await issued("desk");
  OTHER = await issued("phone");
}, T);

const id = (slot: string) => ids[slot] as string;
const tail = async () => s.store.read(async (tx) => (await readTail(tx))?.seq ?? 0);
const answer = (p: Promise<unknown>): Promise<Any> =>
  p.catch((e: { code?: string; message: string; detail?: Record<string, unknown> }) => {
    if (e.code === undefined) throw e;
    return { code: e.code, message: e.message, ...(e.detail ?? {}) };
  });
const change = (key?: string) => ({
  ...(key !== undefined ? { idempotency_key: key } : {}),
  document: {
    slot: "ledger",
    base_version: 1,
    timezone: "UTC",
    tables: [NOTES, table("plants", `one row per plant, ${SECRET}`)],
  },
});

const CASES = (["applied", "pending"] as const).flatMap((outcome) =>
  [undefined, "k-change"].map((key) => ({ outcome, key })),
);
const named = (c: { outcome: string; key: string | undefined }) =>
  `${c.outcome}, ${c.key === undefined ? "request key" : "explicit key"}`;

describe("a draft that changed a slot, sent again with the slot out of the caller's range", () => {
  for (const c of CASES) {
    it(
      `the connection's range narrowed since (${named(c)}): as a slot that never was, nothing written; widened again, replayed`,
      async () => {
        if (c.outcome === "pending")
          await policySet(s.store, ctx(USER), { slot: "ledger", auto_apply: [] } as never);
        const both = [id("diary"), id("ledger")];
        const first = (await schemaDraft(s.store, ctx(AGENT, both), change(c.key))) as Any;
        expect(first.outcome).toBe(c.outcome);
        const at = await tail();
        const again = await answer(schemaDraft(s.store, ctx(AGENT, [id("diary")]), change(c.key)));
        // What a caller that never sent it is told of the slot.
        const never = await answer(schemaDraft(s.store, ctx(OTHER, [id("diary")]), change(c.key)));
        expect(again).toMatchObject({ code: "not_found", reason: "slot", param: "slot" });
        expect(again).toEqual(never);
        expect(JSON.stringify(again)).not.toContain(SECRET);
        expect(await tail()).toBe(at);
        expect(await schemaDraft(s.store, ctx(AGENT, both), change(c.key))).toMatchObject({
          draft: first.draft,
          replayed: true,
        });
      },
      T,
    );
  }

  for (const slots of [undefined, ["diary", "ledger"]] as const)
    for (const key of [undefined, "k-change"])
      it(
        `the slot removed since (${slots === undefined ? "every slot" : "a list"} in range, ${key === undefined ? "request key" : "explicit key"}): not_found (slot), nothing written`,
        async () => {
          const range = slots?.map(id);
          await schemaDraft(s.store, ctx(AGENT, range), change(key));
          await removeSlot(s.store, ctx(USER), { slot_id: id("ledger") } as never);
          const at = await tail();
          const again = await answer(schemaDraft(s.store, ctx(AGENT, range), change(key)));
          expect(again).toMatchObject({ code: "not_found", reason: "slot", param: "slot" });
          expect(JSON.stringify(again)).not.toContain(SECRET);
          expect(await tail()).toBe(at);
        },
        T,
      );
});

describe("a draft that created a slot, sent again", () => {
  const creation = (key?: string) => ({
    ...(key !== undefined ? { idempotency_key: key } : {}),
    document: { slot: "garden", base_version: null, timezone: "UTC", tables: [NOTES] },
  });
  const slotsNamed = async (name: string) =>
    (
      await s.store.read((tx) =>
        tx.query<{ id: string }>("SELECT id FROM slots WHERE name = $1", [name]),
      )
    ).rows.map((x) => x.id);

  for (const key of [undefined, "k-create"]) {
    const by = key === undefined ? "request key" : "explicit key";
    it(
      `the connection's range narrowed since, the slot still there (${by}): neither replayed nor made again; answered as for a name never used`,
      async () => {
        const first = (await schemaDraft(s.store, ctx(AGENT), creation(key))) as Any;
        const at = await tail();
        const again = await answer(schemaDraft(s.store, ctx(AGENT, [id("diary")]), creation(key)));
        // A credential with a limited range creates no slot, whatever the name (04-contract §12).
        expect(again).toMatchObject({ code: "insufficient_scope", required_scope: "all_slots" });
        expect(again).toEqual(
          await answer(
            schemaDraft(s.store, ctx(OTHER, [id("diary")]), {
              document: { ...creation().document, slot: "attic" },
            }),
          ),
        );
        expect(await tail()).toBe(at);
        expect(await slotsNamed("garden")).toEqual([first.slot_id]);
      },
      T,
    );

    it(
      `the slot removed since, another made under its name (${by}): the first receipt and nothing more, no slot made`,
      async () => {
        const first = (await schemaDraft(s.store, ctx(AGENT), creation(key))) as Any;
        await removeSlot(s.store, ctx(USER), { slot_id: first.slot_id } as never);
        const later = (await schemaDraft(s.store, ctx(USER), {
          document: {
            ...creation().document,
            tables: [table("beds", `one row per bed, ${SECRET}`)],
          },
        })) as Any;
        const at = await tail();
        const again = await schemaDraft(s.store, ctx(AGENT), creation(key));
        expect(again).toEqual({ ...first, replayed: true });
        expect(await tail()).toBe(at);
        expect(await slotsNamed("garden")).toEqual([later.slot_id]);
      },
      T,
    );
  }
});
