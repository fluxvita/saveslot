// What a read or a premise declaration saw, compared with the row now, where a schema switch filled
// a constant `backfill` in (02-integrity-and-records «Querying the reads a correction affects» and
// «What counts as a changed premise»). A switch is no change of the row and gives it no `ver`
// (01-objects «The version mark `ver`»): a row read before the switch and one read after it carry the same `ver`,
// and both hold again when the constant is written back. Fictional values.

import {
  appendImportEvent,
  createOpsContext,
  createTenant,
  pending,
  query,
  readTail,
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
const TENANT = `tn_${"7".repeat(26)}`;
const WRITER = `u_${"1".repeat(26)}`;
const READER = `u_${"2".repeat(26)}`;
let s: ReusableStore;
let ra: ReusableStore;
let rb: ReusableStore;
let minute = 0;
const now = () =>
  new Date(Date.parse("2026-11-14T09:00:00.000Z") + ++minute * 60_000).toISOString();
const ctx = (actor = WRITER) =>
  createOpsContext({
    tenant: TENANT,
    actor,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: now(),
    confirmation: null,
  });
beforeAll(async () => {
  s = await openReusable("saveslot-seen-switch-");
  ra = await openReusable("saveslot-seen-switch-a-");
  rb = await openReusable("saveslot-seen-switch-b-");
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
const OWNER = text("owner", { required: true, backfill: { const: "unset" } });
let sv = 0;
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
  sv = (base_version ?? 0) + 1;
}
const rows = <R = Any>(sql: string) =>
  s.store.read(async (tx) => (await tx.query<R>(sql, [])).rows);
/** One op by the writer; what waits for a confirmation is confirmed. */
const w = async (op: Op): Promise<Any> => {
  const r: Any = await write(s.store, ctx(), {
    sv,
    evidence: [{ kind: "user_message", text: "as said" }],
    ops: [{ table: "budget", ...op }],
  } as never);
  const items = Object.values(r.ops[0].fields ?? {})
    .flat()
    .flatMap((x: Any) => (x.result === "awaiting" ? [x.item as string] : []));
  for (const id of new Set(items)) {
    const i: Any = await pending(s.store, ctx(), { id } as never);
    const c: Any = await resolve(s.store, ctx(), {
      id,
      item_ver: i.item_ver,
      decision: "confirm",
    } as never);
    return c.write.ops[0];
  }
  return r.ops[0];
};
const insert = (kind: Kind, amount: string, more: Op = {}) =>
  w({
    intent: "insert",
    set: { amount, ...more, ...(kind === "event" ? { on: "2026-01-02" } : {}) },
    ...(kind === "state" ? { valid_from: "2026-01-02" } : {}),
  });
const correct = (kind: Kind, row: Any, set: Op) =>
  w({
    intent: "correct",
    ...row.target,
    table: "budget",
    ver: row.ver,
    set,
    ...(kind === "state" ? { valid_from: "2026-03-04", valid_to: "2026-04-05" } : {}),
  });
const flags = async () =>
  (await rows<{ reason: string }>("SELECT reason FROM affected_marks")).map((x) => x.reason);
const premises = async () =>
  (await rows<{ state: string }>("SELECT state FROM premise_decls")).map((x) => x.state);
const replays = () => replaysAsLive(s.store, ra, rb, { exportedAt: now() });

/** An import appended to this store: the restore count goes to 1, its point the log's end. */
const imported = async () => {
  const tail = await s.store.read(readTail);
  await appendImportEvent(s.store, {
    user: WRITER as never,
    tenant: `tn_${"9".repeat(26)}` as never,
    manifest: {
      saveslot_export: 1,
      tenant_id: TENANT as never,
      event_format: 1,
      restore_count: 0,
      upto: tail?.seq as never,
      upto_hash: tail?.hash as never,
      events: 1,
      exported_at: now() as never,
      pending_deletions: "placeholder",
    },
    now: now() as never,
  });
};

const KINDS = ["none", "event", "state"] as const;
// The field filled in by the switch, or, to compare with, given by a write from the start.
const CASES = KINDS.flatMap((kind) =>
  (["before the switch", "after the switch", "written, no switch"] as const).map(
    (seen) => [kind, seen] as const,
  ),
);
/** The row, `see` called where the case says. */
async function filled(
  kind: Kind,
  seen: (typeof CASES)[number][1],
  see: (row: Any) => Promise<unknown>,
) {
  if (seen === "written, no switch") {
    await draft(kind, null, [text("owner")]);
    const row = await insert(kind, "1", { owner: "unset" });
    await see(row);
    return row;
  }
  await draft(kind, null);
  const row = await insert(kind, "1");
  if (seen === "before the switch") await see(row);
  await draft(kind, 1, [OWNER]);
  if (seen === "after the switch") await see(row);
  return row;
}

describe("a flag on a read of a filled constant", () => {
  it.each(CASES)(
    "a row of kind %s, read %s: set when it is corrected, gone when it is written back",
    async (kind, seen) => {
      const row = await filled(kind, seen, () =>
        query(s.store, ctx(READER), {
          table: "budget",
          ...(kind === "state" ? { valid_during: ["2026-01-02", null] } : {}),
        } as never),
      );
      const changed = await correct(kind, row, { owner: "ann" });
      expect(await flags()).toEqual(["correct"]);
      await correct(kind, changed, { owner: "unset" });
      expect(await flags()).toEqual([]);
      await replays();
    },
    T,
  );
});

describe("a premise on a filled constant", () => {
  it.each(CASES)(
    "a row of kind %s, declared %s: changed when it is corrected, current when it is written back",
    async (kind, seen) => {
      const row = await filled(kind, seen, async (b) =>
        w({
          intent: "insert",
          set: {
            amount: "9",
            ...(kind === "event" ? { on: "2026-01-02" } : {}),
            ...(sv === 2 || seen === "written, no switch" ? { owner: "cat" } : {}),
          },
          ...(kind === "state" ? { valid_from: "2026-01-02" } : {}),
          premises: [{ ...b.target, table: "budget", ver: b.ver }],
        }),
      );
      expect(await premises()).toEqual(["current"]);
      const changed = await correct(kind, row, { owner: "ann" });
      expect(await premises()).toEqual(["changed"]);
      await correct(kind, changed, { owner: "unset" });
      expect(await premises()).toEqual(["current"]);
      await replays();
    },
    T,
  );

  it.each(CASES)(
    "a row of kind %s, seen %s and declared once it is written back: current from the start",
    async (kind, seen) => {
      const row = await filled(kind, seen, async () => {});
      const changed = await correct(kind, row, { owner: "ann" });
      const declare = (amount: string) =>
        w({
          intent: "insert",
          set: { amount, owner: "cat", ...(kind === "event" ? { on: "2026-01-02" } : {}) },
          ...(kind === "state" ? { valid_from: "2026-01-02" } : {}),
          premises: [{ ...row.target, table: "budget", ver: row.ver }],
        });
      await declare("8");
      expect(await premises()).toEqual(["changed"]);
      await correct(kind, changed, { owner: "unset" });
      await declare("9");
      expect(await premises()).toEqual(["current", "current"]);
      await replays();
    },
    T,
  );
});

// The row changed before the switch: what the switch filled in is not of the version seen, and the
// change before it stays one.
describe("a change of the row between what was seen and the switch", () => {
  it.each(KINDS)(
    "a row of kind %s: flagged and changed still, whatever is written back of the constant",
    async (kind) => {
      await draft(kind, null);
      const row = await insert(kind, "1");
      await query(s.store, ctx(READER), {
        table: "budget",
        ...(kind === "state" ? { valid_during: ["2026-01-02", null] } : {}),
      } as never);
      await w({
        intent: "insert",
        set: { amount: "9", ...(kind === "event" ? { on: "2026-01-02" } : {}) },
        ...(kind === "state" ? { valid_from: "2026-01-02" } : {}),
        premises: [{ ...row.target, table: "budget", ver: row.ver }],
      });
      const second = await correct(kind, row, { amount: "2" });
      expect([await flags(), await premises()]).toEqual([["correct"], ["changed"]]);
      await draft(kind, 1, [OWNER]);
      const third = await correct(kind, second, { owner: "ann" });
      await correct(kind, third, { owner: "unset" });
      expect(new Set(await flags())).toEqual(new Set(["correct"]));
      expect(await premises()).toEqual(["changed"]);
      await replays();
    },
    T,
  );

  // With no switch between, both go: the constant is what the version seen did not have.
  it.each(KINDS.flatMap((kind) => [true, false].map((filled) => [kind, filled] as const)))(
    "a row of kind %s, what was changed written back, a constant filled in between %s: they stay only then",
    async (kind, filled) => {
      await draft(kind, null);
      const row = await insert(kind, "1");
      await query(s.store, ctx(READER), {
        table: "budget",
        ...(kind === "state" ? { valid_during: ["2026-01-02", null] } : {}),
      } as never);
      await w({
        intent: "insert",
        set: { amount: "9", ...(kind === "event" ? { on: "2026-01-02" } : {}) },
        ...(kind === "state" ? { valid_from: "2026-01-02" } : {}),
        premises: [{ ...row.target, table: "budget", ver: row.ver }],
      });
      const second = await correct(kind, row, { amount: "2" });
      expect([await flags(), await premises()]).toEqual([["correct"], ["changed"]]);
      if (filled) await draft(kind, 1, [OWNER]);
      await correct(kind, second, { amount: "1" });
      // On a state table the constant cuts what is flagged in two: compared by the reason.
      expect([[...new Set(await flags())], await premises()]).toEqual(
        filled ? [["correct"], ["changed"]] : [[], ["current"]],
      );
      await replays();
    },
    T,
  );
});

// A `ver` of the count before the import, read at its own operation (04-contract §15): the switch
// after that operation still counts.
describe("after an import", () => {
  it.each(CASES)(
    "a row of kind %s, seen %s: flagged and changed, both gone when it is written back",
    async (kind, seen) => {
      const row = await filled(kind, seen, () =>
        query(s.store, ctx(READER), {
          table: "budget",
          ...(kind === "state" ? { valid_during: ["2026-01-02", null] } : {}),
        } as never),
      );
      await w({
        intent: "insert",
        set: { amount: "9", owner: "cat", ...(kind === "event" ? { on: "2026-01-02" } : {}) },
        ...(kind === "state" ? { valid_from: "2026-01-02" } : {}),
        premises: [{ ...row.target, table: "budget", ver: row.ver }],
      });
      await imported();
      const changed = await correct(kind, row, { owner: "ann" });
      expect(changed.ver).toMatch(/\.1$/);
      expect([await flags(), await premises()]).toEqual([["correct"], ["changed"]]);
      await correct(kind, changed, { owner: "unset" });
      expect([await flags(), await premises()]).toEqual([[], ["current"]]);
    },
    T,
  );
});
