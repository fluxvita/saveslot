// An undo of an undo across a schema switch (03-data-model/04-write-and-read.md «Undoing a write
// (undo)»): a revoke undone, the table switched, then that undo undone, so that the revoke is in
// force again. What the switch did to the row, a constant filled in, a field removed, a unit
// changed, is no write since the revoke. And a stretch that rested on such a constant alone when it
// was revoked is there again once that revoke is undone. Fictional values.

import {
  createOpsContext,
  createTenant,
  pending,
  query,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { replaysAsLive } from "./testing/replays-as-live.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
type Op = Record<string, unknown>;
const T = 240_000;
const TENANT = `tn_${"6".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;

let s: ReusableStore;
let ra: ReusableStore;
let rb: ReusableStore;
let minute = 0;
let n = 0;
let sv = 0;
const now = () =>
  new Date(Date.parse("2026-11-14T09:00:00.000Z") + ++minute * 60_000).toISOString();
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: now(),
    confirmation: null,
  });
const rows = <R = Any>(sql: string) => s.store.read(async (tx) => (await tx.query<R>(sql)).rows);
/** Confirms the open item, where one waits. */
async function settle() {
  const [o] = await rows("SELECT id FROM pending_items WHERE state = 'open'");
  if (o === undefined) return;
  const i: Any = await pending(s.store, ctx(), { id: o.id } as never);
  await resolve(s.store, ctx(), { id: o.id, item_ver: i.item_ver, decision: "confirm" } as never);
}

const TIME = {
  none: { type: "none" },
  event: { type: "event", field: "on" },
  state: { type: "state", granularity: "date" },
} as const;
type Kind = keyof typeof TIME;
const load = (unit: string) => ({
  name: "load",
  type: "quantity",
  unit,
  scale: 2,
  required: true,
  description: "the load",
});
const text = (name: string, more: Op = {}) => ({ name, type: "text", description: name, ...more });

async function draft(kind: Kind, fields: readonly Op[], more: Op = {}) {
  const d: Any = await schemaDraft(s.store, ctx(), {
    document: {
      slot: "home",
      timezone: "UTC",
      base_version: sv === 0 ? null : sv,
      tables: [
        {
          name: "lifts",
          kind: "base",
          description: "lifts",
          time: TIME[kind],
          fields: [
            ...(kind === "event"
              ? [{ name: "on", type: "date", required: true, description: "the day" }]
              : []),
            ...fields,
          ],
          ...more,
        },
      ],
    },
  } as never);
  if (d.outcome === "pending") await settle();
  sv = Number((await rows("SELECT current_sv FROM slots"))[0]?.current_sv);
}
const w = async (words: string, op: Op): Promise<Any> => {
  const r = await write(s.store, ctx(), {
    sv,
    evidence: [{ kind: "user_message", text: words }],
    idempotency_key: `k-${++n}`,
    ops: [{ table: "lifts", ...op }],
  } as never);
  return r;
};
/** How many rows, or stretches of days, the table reads. */
async function there(): Promise<number> {
  const [t] = await rows<{ body: string }>(
    "SELECT body FROM log_content WHERE path = 'compiled' ORDER BY seq DESC LIMIT 1",
  );
  const name = JSON.parse(t?.body as string).tables[0].physical.table;
  const r = await rows<{ r: Any }>(`SELECT to_jsonb(x) AS r FROM "${name}" x`);
  return r.filter((x) => (typeof x.r === "string" ? JSON.parse(x.r) : x.r).revoked !== true).length;
}

beforeAll(async () => {
  s = await openReusable("saveslot-undo-switched-");
  ra = await openReusable("saveslot-undo-switched-a-");
  rb = await openReusable("saveslot-undo-switched-b-");
}, T);
afterAll(async () => {
  await s?.close();
  await ra?.close();
  await rb?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  sv = 0;
  await createTenant(s.store, ctx());
}, T);

const SWITCH = {
  "no switch": undefined,
  "a constant filled in": [
    [load("kg"), text("note"), text("place", { required: true, backfill: { const: "unset" } })],
  ],
  "a field removed": [[load("kg"), text("note")], { drop_fields: ["place"] }],
  "a unit changed": [[load("g"), text("note"), text("place")]],
} as const satisfies Record<string, readonly [readonly Op[], Op?] | undefined>;

describe.each(Object.keys(TIME) as Kind[])("a table of kind %s", (kind) => {
  it.each(Object.keys(SWITCH) as (keyof typeof SWITCH)[])(
    "a revoke undone, %s, and the undo undone: revoked again",
    async (how) => {
      await draft(kind, [load("kg"), text("note"), text("place")]);
      const r = await w("we said one", {
        intent: "insert",
        ...(kind === "state" ? { valid_from: "2026-01-02" } : {}),
        set: {
          load: { value: "1", unit: "kg" },
          ...(kind === "event" ? { on: "2026-04-05" } : {}),
        },
      });
      const t = r.ops[0].target;
      const on = kind === "state" ? { entity: t.entity } : { row: t.row };
      const gone = await w("we said two", {
        ...on,
        intent: "revoke",
        ver: r.ops[0].ver,
        ...(kind === "state" ? { valid_from: "2026-01-02" } : {}),
      });
      expect(await there()).toBe(0);
      const back = await w("we said three", { ...on, revert: { undo: gone.seq } });
      expect(await there()).toBe(1);
      const to = SWITCH[how];
      if (to !== undefined) await draft(kind, to[0], to[1]);
      expect(await there()).toBe(1);
      await w("we said four", { ...on, revert: { undo: back.seq } });
      // On a state table it takes days' values away: confirmed.
      await settle();
      expect(await there()).toBe(0);
      await replaysAsLive(s.store, ra, rb, { exportedAt: now() });
      // And back once more, the row as the switch left it.
      const [last] = await rows("SELECT max(op) AS op FROM log_events WHERE type = 'write.base'");
      await w("we said five", { ...on, revert: { undo: Number(last.op) } });
      await settle();
      expect(await there()).toBe(1);
      await replaysAsLive(s.store, ra, rb, { exportedAt: now() });
    },
    T,
  );
});

it(
  "a state table's stretch held by the constant alone, revoked: undone it is there, undone again it is not",
  async () => {
    const fields = [load("kg"), text("note")];
    await draft("state", [...fields, text("place")]);
    const kg = (value: string) => ({ load: { value, unit: "kg" } });
    const r = await w("we said one", { intent: "insert", valid_from: "2026-01-02", set: kg("1") });
    const on = { entity: r.ops[0].target.entity };
    const days = { valid_from: "2026-01-10", valid_to: "2026-01-20" };
    /** Whether those days are there. */
    const read = async () => {
      const q: Any = await query(s.store, ctx(), {
        table: "lifts",
        valid_at: "2026-01-15",
      } as never);
      return q.rows.length;
    };
    const first = await w("we said two", {
      ...on,
      ...days,
      intent: "revoke",
      ver: r.ops[0].ver,
    });
    expect(await read()).toBe(0);
    const back = await w("we said three", {
      ...on,
      ...days,
      intent: "update",
      ver: first.ops[0].ver,
      set: kg("2"),
    });
    await draft("state", [
      ...fields,
      text("place", { required: true, backfill: { const: "unset" } }),
    ]);
    const undone = await w("we said four", { ...on, revert: { undo: back.seq } });
    await settle();
    expect(await read()).toBe(1);
    const [v] = await rows("SELECT max(op) AS op FROM log_events WHERE type = 'write.base'");
    expect(undone.seq).toBe(Number(v.op));
    const second = await w("we said five", {
      ...on,
      ...days,
      intent: "revoke",
      ver: undone.ops[0].ver,
    });
    await settle();
    expect(await read()).toBe(0);
    const again = await w("we said six", { ...on, revert: { undo: second.seq } });
    await settle();
    expect(await read()).toBe(1);
    await replaysAsLive(s.store, ra, rb, { exportedAt: now() });
    await w("we said seven", { ...on, revert: { undo: again.seq } });
    await settle();
    expect(await read()).toBe(0);
    await replaysAsLive(s.store, ra, rb, { exportedAt: now() });
  },
  T,
);
