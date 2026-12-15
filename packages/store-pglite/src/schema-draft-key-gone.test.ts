// A schema draft with a linked table, sent again, whose request key goes between the lookup outside
// the write transaction and the one inside it (#666): the slot's deletion is carried out in
// between, and its tombstone purges the key with the slot's operations (09 §5.9). The key gone,
// the request is a new one (04-contract §14: the request key is deleted with its operation's
// evidence; 03-deletion «Resending during the grace period»: only a key still listed as pending
// deletion hits): its linked table resolved with its provider, the draft compiled, never
// `internal`. The race is constructed: the tombstone comes before the deletion's `due_at`. A slot
// is carried out at the earliest 24 hours after its confirmation, so in practice only an explicit
// key at the edge of its 24-hour window can meet it, never one the server computes. Fictional
// names and values.

import {
  appendOperation,
  applyEvents,
  createOpsContext,
  createTenant,
  eventsOf,
  type LinkedProvider,
  type LinkedResolution,
  linkedProviders,
  type NewEvent,
  schemaDraft,
  type TenantStore,
} from "@fluxvita/saveslot-kernel";
import { unsupportedProvider } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { openReusable, type ReusableStore, snapshot } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"6".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const DEL = `pi_${"A".repeat(16)}`;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

const SLEEP: LinkedResolution = {
  fields: [
    { name: "start_at", type: "zoned_datetime", description: "when the night began" },
    { name: "minutes", type: "integer", description: "how long it lasted" },
  ],
  time: { type: "event", field: "start_at" },
  structure_version: "1",
  default_window_hours: 336,
};
/** A provider answering one target, the times it is asked counted. */
let asked = 0;
const provider: LinkedProvider = {
  ...unsupportedProvider(),
  resolve: async () => {
    asked++;
    return { outcome: "resolved", resolution: SLEEP } as never;
  },
};
const providers = linkedProviders({ channels: provider });
const DOCUMENT = {
  slot: "health",
  base_version: null,
  timezone: "UTC",
  tables: [
    {
      name: "runs",
      kind: "base",
      description: "one row per run",
      time: { type: "none" },
      fields: [{ name: "km", type: "decimal", description: "how far" }],
    },
    {
      name: "sleep",
      kind: "linked",
      description: "nights, from the watch",
      link: { provider: "channels", target: "sleep-v1" },
    },
  ],
};

let s: ReusableStore;
let minute = 0;
const now = () => `2026-12-07T03:${String(++minute % 60).padStart(2, "0")}:00.000Z`;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: null,
    visibility: { kind: "all" } as never,
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: now(),
    confirmation: null,
  });
const draft = (store: TenantStore): Promise<Any> =>
  schemaDraft(
    store,
    ctx(),
    { document: DOCUMENT, idempotency_key: "health-1" },
    { linked: providers },
  );

beforeAll(async () => {
  s = await openReusable("saveslot-schema-draft-key-gone-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  asked = 0;
  await createTenant(s.store, ctx());
}, T);

const rows = <R>(sql: string, params: unknown[] = []) =>
  s.store.read(async (tx) => (await tx.query<R>(sql, params as never)).rows);
const lastSeq = async () =>
  Number((await rows<{ seq: unknown }>("SELECT max(seq) AS seq FROM log_events"))[0]?.seq);
/** Appends one operation and applies it, as an operation would (`actor`: the user, or the system). */
const appendApply = (events: NewEvent[], actor: string = USER) =>
  s.store.write(async (tx) => {
    const op = await appendOperation(tx, { actor: actor as never, now: now() as never, events });
    await applyEvents(tx, eventsOf(op));
    return op;
  });
const maxIds = async () => ({
  table: (await rows<{ m: string }>("SELECT max(table_id) AS m FROM catalog"))[0]?.m ?? null,
  rule: null,
});
/** The slot's whole deletion confirmed (09 §5.9), as slot-deletion-apply.test.ts writes it. */
const confirmSlot = async (slot: string) => {
  const t = now();
  const ids = await maxIds();
  const op = await appendApply([
    {
      type: "deletion.confirmed",
      v: 2,
      slot: slot as never,
      blocks: {
        ctx: { now: t, today: t.slice(0, 10), ruleset_version: 1, policy_version: 1 },
        target: {
          deletion: DEL,
          kind: "slot",
          due_at: "2026-12-08T03:00:00.000Z",
          sources: [],
          origin: "request",
          upto: (await lastSeq()) + 1,
        },
        positions: [],
        max_ids: ids,
        deletions: [],
      },
    },
  ]);
  return { seq: Number(op.op), upto: Number(op.op), ids };
};
/** Its tombstone: the slot purged, its operations' request keys with it. */
const tombstone = (slot: string, c: { seq: number; upto: number; ids: object }) =>
  appendApply(
    [
      {
        type: "deletion.executed",
        v: 2,
        slot: slot as never,
        trigger: "deletion_expiry",
        blocks: {
          target: { deletion: DEL, reason: "expiry", upto: c.upto },
          positions: [],
          confirmed: { seq: c.seq, due_at: "2026-12-08T03:00:00.000Z" },
          max_ids: c.ids as never,
        },
      },
    ] as never,
    "system",
  );

/** The storage before and after the first write transaction through `afterFirstRead`'s store. */
let firstWrite: { before: unknown; after: unknown } | undefined;
/** `store` with `after` run once, right after its first `read` returns. */
const afterFirstRead = (store: TenantStore, after: () => Promise<unknown>): TenantStore => {
  let done = false;
  firstWrite = undefined;
  return new Proxy(store, {
    get(target, p) {
      if (p === "read")
        return async (f: Any) => {
          const r = await target.read(f);
          if (!done) {
            done = true;
            await after();
          }
          return r;
        };
      if (p === "write")
        return async (f: Any) => {
          if (firstWrite !== undefined) return target.write(f);
          const before = await target.read(snapshot);
          const r = await target.write(f);
          firstWrite = { before, after: await target.read(snapshot) };
          return r;
        };
      const v = Reflect.get(target, p, target);
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
};

it(
  "sent again, the key purged between the two lookups: compiled as a new request, its provider asked, not internal",
  async () => {
    const first = await draft(s.store);
    expect(asked).toBe(1);
    const slot = (await rows<{ id: string }>("SELECT id FROM slots WHERE name = 'health'"))[0]
      ?.id as string;
    const c = await confirmSlot(slot);
    // While the deletion is pending the key still hits (03-deletion): asked nothing outside.
    const again = await draft(afterFirstRead(s.store, () => tombstone(slot, c))).catch((e: Any) => {
      if (e.code === undefined) throw e;
      return { code: e.code, reason: e.detail?.reason, message: String(e.message) };
    });
    expect(again.code).toBeUndefined();
    // The transaction that found the key gone wrote nothing: the request ran again in another.
    expect(firstWrite?.after).toEqual(firstWrite?.before);
    // Asked once more: the transaction found no key, and the request was compiled as a new one,
    // with its resolutions, in a second transaction that found no key either.
    expect(asked).toBe(2);
    expect([again.draft === first.draft, again.slot_id === first.slot_id]).toEqual([false, false]);
    expect(
      (await rows<{ n: unknown }>("SELECT count(*) AS n FROM slots WHERE name = 'health'"))[0]?.n,
    ).toEqual(1);
  },
  T,
);

it(
  "sent again with the key there: the first result, its provider not asked",
  async () => {
    const first = await draft(s.store);
    const again = await draft(s.store);
    expect(asked).toBe(1);
    expect([again.draft, again.slot_id]).toEqual([first.draft, first.slot_id]);
  },
  T,
);

it(
  "a change of the slot sent again, the key purged between the two lookups: the slot is gone, not found",
  async () => {
    await draft(s.store);
    const change = (store: TenantStore): Promise<Any> =>
      schemaDraft(
        store,
        ctx(),
        {
          document: {
            ...DOCUMENT,
            base_version: 1,
            tables: [
              {
                ...DOCUMENT.tables[0],
                fields: [
                  { name: "km", type: "decimal", description: "how far" },
                  { name: "note", type: "text", description: "a note" },
                ],
              },
              DOCUMENT.tables[1],
            ],
          },
          idempotency_key: "health-2",
        },
        { linked: providers },
      );
    const first = await change(s.store);
    const slot = (await rows<{ id: string }>("SELECT id FROM slots WHERE name = 'health'"))[0]
      ?.id as string;
    const c = await confirmSlot(slot);
    const again = await change(afterFirstRead(s.store, () => tombstone(slot, c))).catch(
      (e: Any) => {
        if (e.code === undefined) throw e;
        return { code: e.code, reason: e.detail?.reason };
      },
    );
    expect(first.outcome).toBe("applied");
    // A new request (its key gone with the slot's operations) to change a slot no longer there.
    expect(again).toEqual({ code: "not_found", reason: "slot" });
    expect(firstWrite?.after).toEqual(firstWrite?.before);
  },
  T,
);
