// Premises declared, stated again and cleared on a row a schema switch filled a constant `backfill`
// into (09-event-format «Cover»): the declaration covers the row's other origin items, and not the
// constant, which has none. The log replays from empty to the same tables. Fictional values.

import {
  createOpsContext,
  createTenant,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { replaysAsLive } from "./testing/replays-as-live.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
type Op = Record<string, unknown>;
const T = 240_000;
const TENANT = `tn_${"7".repeat(26)}`;
let s: ReusableStore;
let ra: ReusableStore;
let rb: ReusableStore;
let minute = 0;
const now = () =>
  new Date(Date.parse("2026-11-14T09:00:00.000Z") + ++minute * 60_000).toISOString();
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: `u_${"1".repeat(26)}`,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: now(),
    confirmation: null,
  });
beforeAll(async () => {
  s = await openReusable("saveslot-premise-filled-");
  ra = await openReusable("saveslot-premise-filled-a-");
  rb = await openReusable("saveslot-premise-filled-b-");
}, T);
afterAll(async () => {
  for (const x of [s, ra, rb]) await x?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  await createTenant(s.store, ctx());
}, T);

const TIME = {
  none: { type: "none" },
  event: { type: "event", field: "on" },
  state: { type: "state", granularity: "date" },
} as const;
type Kind = keyof typeof TIME;
const text = (name: string, more: Op = {}) => ({ name, type: "text", description: name, ...more });
async function draft(kind: Kind, base_version: number | null, more: readonly Op[] = []) {
  const on = { name: "on", type: "date", required: true, description: "the day" };
  const d: Any = await schemaDraft(s.store, ctx(), {
    document: {
      slot: "home",
      timezone: "UTC",
      base_version,
      tables: [
        {
          name: "budget",
          kind: "base",
          description: "a budget",
          time: TIME[kind],
          fields: [...(kind === "event" ? [on] : []), text("amount"), text("note"), ...more],
        },
      ],
    },
  } as never);
  if (d.outcome === "pending")
    await resolve(s.store, ctx(), {
      id: d.item.id,
      decision: "confirm",
      item_ver: d.item.item_ver,
    } as never);
}
const rows = <R = Any>(sql: string) =>
  s.store.read(async (tx) => (await tx.query<R>(sql, [])).rows);
const w = async (sv: number, op: Op): Promise<Any> => {
  const r: Any = await write(s.store, ctx(), {
    sv,
    evidence: [{ kind: "user_message", text: "as said" }],
    ops: [{ table: "budget", ...op }],
  } as never);
  return r.ops[0];
};

const WAYS = [
  ["declared with a write", { set: { note: "n" } }, true],
  ["stated again", {}, true],
  ["cleared", {}, false],
] as const;
it.each((["none", "event", "state"] as const).flatMap((k) => WAYS.map((x) => [k, ...x] as const)))(
  "a row of kind %s with a constant, premises %s",
  async (kind, _, more, declared) => {
    await draft(kind, null);
    const added = (amount: string) => ({
      intent: "insert",
      set: { amount, ...(kind === "event" ? { on: "2026-01-02" } : {}) },
      ...(kind === "state" ? { valid_from: "2026-01-02" } : {}),
    });
    const a = await w(1, added("1"));
    const b = await w(1, added("2"));
    await draft(kind, 1, [text("owner", { required: true, backfill: { const: "unset" } })]);
    await w(2, {
      intent: "update",
      ...a.target,
      table: "budget",
      ver: a.ver,
      ...more,
      ...(kind === "state" ? { valid_from: "2026-02-03" } : {}),
      premises: declared ? [{ ...b.target, table: "budget", ver: b.ver }] : [],
    });
    const [covers] = await rows(
      "SELECT body FROM log_content WHERE path = 'ops/0/premise_covers' ORDER BY seq DESC LIMIT 1",
    );
    // The row's items: its amount and, where it has one, its day; not the constant.
    const [first] = await rows("SELECT min(seq) AS seq FROM log_events WHERE type = 'write.base'");
    const listed = JSON.parse(covers.body) as { event: number }[];
    expect(listed.map((x) => x.event)).toEqual(
      Array(kind === "event" ? 2 : 1).fill(Number(first.seq)),
    );
    await replaysAsLive(s.store, ra, rb, { exportedAt: now() });

    // The premise changed: the row is flagged, on the fields the declaration covers.
    await w(2, {
      intent: "correct",
      ...b.target,
      table: "budget",
      ver: b.ver,
      set: { amount: "3" },
    });
    const flagged = await rows("SELECT state FROM premise_decls");
    expect(flagged).toEqual(declared ? [{ state: "changed" }] : []);
    await replaysAsLive(s.store, ra, rb, { exportedAt: now() });
  },
  T,
);
