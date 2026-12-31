// A `where` on an enum value a schema change took out of the field (04-contract «`query`»): rows
// written before can still hold it, and are found by it. Fictional values.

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
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
type Op = Record<string, unknown>;
const T = 240_000;

let s: ReusableStore;
let minute = 0;
let n = 0;
let sv = 0;
const ctx = () =>
  createOpsContext({
    tenant: `tn_${"6".repeat(26)}`,
    actor: `u_${"1".repeat(26)}`,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: new Date(Date.parse("2026-11-14T09:00:00.000Z") + ++minute * 60_000).toISOString(),
    confirmation: null,
  });
const rows = <R = Any>(sql: string) => s.store.read(async (tx) => (await tx.query<R>(sql)).rows);

const TIME = {
  none: { type: "none" },
  event: { type: "event", field: "on" },
  state: { type: "state", granularity: "date" },
} as const;
type Kind = keyof typeof TIME;
const text = (name: string, more: Op = {}) => ({ name, type: "text", description: name, ...more });

/** Drafts the table; when the draft waits for a person, `decide` answers it. */
async function draft(
  kind: Kind,
  fields: readonly Op[],
  decide: "confirm" | "reject" | "wait" = "confirm",
) {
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
        },
      ],
    },
  } as never);
  if (d.outcome === "pending" && decide !== "wait") {
    const [o] = await rows("SELECT id FROM pending_items WHERE state = 'open'");
    const i: Any = await pending(s.store, ctx(), { id: o.id } as never);
    await resolve(s.store, ctx(), { id: o.id, item_ver: i.item_ver, decision: decide } as never);
  }
  sv = Number((await rows("SELECT current_sv FROM slots"))[0]?.current_sv);
  return d.outcome;
}
const w = async (op: Op): Promise<Any> =>
  write(s.store, ctx(), {
    sv,
    evidence: [{ kind: "user_message", text: `we said ${++n}` }],
    idempotency_key: `k-${n}`,
    ops: [{ table: "lifts", ...op }],
  } as never);

beforeAll(async () => {
  s = await openReusable("saveslot-past-filled-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  sv = 0;
  await createTenant(s.store, ctx());
}, T);

const status = (values: readonly string[], more: Op = {}) => ({
  name: "status",
  type: "enum",
  values,
  description: "status",
  ...more,
});
const ask = async (where: readonly Op[], more: Op = {}): Promise<Any> =>
  query(s.store, ctx(), { table: "home.lifts", where, ...more } as never);
const held = (r: Any, field = "status") => r.rows.map((x: Any) => [x.values.a, x.values[field]]);
const refusal = async (p: Promise<unknown>): Promise<Any> =>
  p.then(
    () => expect.fail("not refused"),
    (e: Any) => ({ code: e.code, ...e.detail }),
  );

/** The ID of a field of the table as it is now. */
async function fieldId(name: string): Promise<string> {
  const [x] = await rows<{ body: string }>(
    "SELECT body FROM log_content WHERE path = 'compiled' ORDER BY seq DESC LIMIT 1",
  );
  return JSON.parse(x?.body as string).tables[0].fields.find((f: Any) => f.name === name).id;
}

/** Two rows; the first holds `old`, which the field no longer has. */
async function removed(kind: Kind) {
  await draft(kind, [text("a", { required: true }), status(["new", "none", "old"])]);
  const at = kind === "state" ? { valid_from: "2026-01-01" } : {};
  const on = kind === "event" ? { on: "2026-04-05" } : {};
  const r = await w({ intent: "insert", ...at, set: { a: "one", status: "old", ...on } });
  await w({ intent: "insert", ...at, set: { a: "two", status: "new", ...on } });
  const t = r.ops[0].target;
  const target = kind === "state" ? { entity: t.entity } : { row: t.row };
  const u = await w({
    ...target,
    intent: kind === "state" ? "update" : "correct",
    ver: r.ops[0].ver,
    ...at,
    set: { status: "new" },
  });
  await draft(kind, [
    text("a", { required: true }),
    status(["new", "none"], { backfill: { const: "none" } }),
  ]);
  await w({ ...target, revert: { undo: u.seq } });
  return { target, at, on };
}

describe.each(["none", "event", "state"] as const)("%s table", (kind) => {
  it("finds the rows that hold a value taken out of the field", async () => {
    await removed(kind);
    expect(held(await ask([{ field: "status", op: "=", value: "old" }]))).toEqual([["one", "old"]]);
    expect(held(await ask([{ field: "status", op: "in", value: ["old", "none"] }]))).toEqual([
      ["one", "old"],
    ]);
    expect(held(await ask([{ field: "status", op: "!=", value: "old" }]))).toEqual([
      ["two", "new"],
    ]);
  });

  it("finds them page by page, and after the field got another name", async () => {
    const { at, on } = await removed(kind);
    await draft(kind, [
      text("a", { required: true }),
      { ...status(["new", "none"]), id: await fieldId("status"), name: "phase" },
    ]);
    const where = [{ field: "phase", op: "in", value: ["old", "new"] }];
    await w({ intent: "insert", ...at, set: { a: "three", phase: "none", ...on } });
    const first = await ask(where, { limit: 1 });
    expect(first.total).toBe(2);
    const second = await ask(where, { limit: 1, position: first.next_position });
    expect([...held(first, "phase"), ...held(second, "phase")].sort()).toEqual([
      ["one", "old"],
      ["two", "new"],
    ]);
  });

  it("refuses a value the field never had, and the removed one in a write", async () => {
    const { target, at } = await removed(kind);
    // One another field of the table has is not one of this field's.
    await draft(kind, [
      text("a", { required: true }),
      status(["new", "none"]),
      { ...status(["high"]), name: "level" },
    ]);
    for (const [value, param] of [
      ["odl", "where/0/value"],
      ["high", "where/0/value"],
      [["old", "odl"], "where/0/value/1"],
    ] as const)
      expect(
        await refusal(ask([{ field: "status", op: Array.isArray(value) ? "in" : "=", value }])),
      ).toMatchObject({
        code: "invalid_argument",
        reason: "malformed",
        param,
        allowed_values: ["new", "none"],
      });
    const r = await ask([{ field: "a", op: "=", value: "one" }]);
    const e = await refusal(
      w({
        ...target,
        intent: kind === "state" ? "update" : "correct",
        ver: r.rows[0].ver,
        ...at,
        set: { status: "old" },
      }),
    );
    expect(e.code).toBe("validation_failed");
    expect(JSON.stringify(e)).toContain("enum_value");
  });
});

it("refuses a value only a draft had: one that was rejected, and one that still waits", async () => {
  await removed("none");
  const now = sv;
  // Taking "none" out is what a person has to confirm.
  const proposed = (value: string) => [
    text("a", { required: true }),
    status(["new", value], { backfill: { const: "new" } }),
  ];
  expect(await draft("none", proposed("rejected"), "reject")).toBe("pending");
  expect(await draft("none", proposed("waiting"), "wait")).toBe("pending");
  expect(sv).toBe(now);
  // Both versions are there, with their definitions, and the slot was switched to neither.
  expect(
    await rows(
      "SELECT v.state FROM schema_versions v JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled' WHERE v.state NOT IN ('current', 'retired') ORDER BY v.state",
    ),
  ).toEqual([{ state: "pending" }, { state: "rejected" }]);
  for (const value of ["rejected", "waiting"])
    expect(await refusal(ask([{ field: "status", op: "=", value }]))).toMatchObject({
      code: "invalid_argument",
      reason: "malformed",
      param: "where/0/value",
      allowed_values: ["new", "none"],
    });
  expect(held(await ask([{ field: "status", op: "=", value: "old" }]))).toEqual([["one", "old"]]);
});
