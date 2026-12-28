// Reads of the past on a row a schema switch filled a constant into (02-architecture «Storage format v1»,
// the version table): the switch leaves the field's empty cell open beside the constant's, and the
// constant is what the row says, whichever the database returns first. The version table's rows are
// laid down in either order, the cells unchanged. Fictional values.

import {
  createOpsContext,
  createTenant,
  history,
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

async function draft(kind: Kind, fields: readonly Op[], more: readonly Op[] = []) {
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
        ...more,
      ],
    },
  } as never);
  if (d.outcome === "pending") {
    const [o] = await rows("SELECT id FROM pending_items WHERE state = 'open'");
    const i: Any = await pending(s.store, ctx(), { id: o.id } as never);
    await resolve(s.store, ctx(), { id: o.id, item_ver: i.item_ver, decision: "confirm" } as never);
  }
  sv = Number((await rows("SELECT current_sv FROM slots"))[0]?.current_sv);
}
const w = async (op: Op): Promise<Any> =>
  write(s.store, ctx(), {
    sv,
    evidence: [{ kind: "user_message", text: `we said ${++n}` }],
    idempotency_key: `k-${n}`,
    ops: [{ table: "lifts", ...op }],
  } as never);

/** Lays the rows of the current version table down again, the constants' first or last. */
async function lay(constantsFirst: boolean) {
  const [t] = await rows<{ body: string }>(
    "SELECT body FROM log_content WHERE path = 'compiled' ORDER BY seq DESC LIMIT 1",
  );
  const name = `${JSON.parse(t?.body as string).tables[0].physical.table}__ver`;
  await s.store.write(async (tx) => {
    await tx.query(`CREATE TEMP TABLE laid AS SELECT * FROM "${name}"`);
    await tx.query(`DELETE FROM "${name}"`);
    await tx.query(
      `INSERT INTO "${name}" SELECT * FROM laid ORDER BY rec_from ${constantsFirst ? "DESC" : "ASC"}`,
    );
    await tx.query("DROP TABLE laid");
  });
}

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

describe.each([true, false])("the constants' cells returned first: %s", (constantsFirst) => {
  it.each(["none", "event", "state"] as const)(
    "%s: as_of the switch and changes over it give the constant",
    async (kind) => {
      const state = kind === "state";
      await draft(kind, [text("a", { required: true }), text("b")]);
      const r = await w({
        intent: "insert",
        ...(state ? { valid_from: "2026-01-01" } : {}),
        set: { a: "one", ...(kind === "event" ? { on: "2026-04-05" } : {}) },
      });
      const t = r.ops[0].target;
      const on = state ? { entity: t.entity } : { row: t.row };
      if (state)
        await w({
          ...on,
          intent: "update",
          ver: r.ops[0].ver,
          valid_from: "2026-02-01",
          valid_to: "2026-03-01",
          set: { b: "said" },
        });
      const before = Number((await rows("SELECT max(op) AS op FROM log_events"))[0].op);
      await draft(kind, [
        text("a", { required: true }),
        text("b", { required: true, backfill: { const: "unset" } }),
      ]);
      const at = Number((await rows("SELECT max(op) AS op FROM log_events"))[0].op);
      await lay(constantsFirst);

      const b = (x: Any) => x.rows.map((y: Any) => y.values.b);
      const filled = state ? ["unset", "said", "unset"] : ["unset"];
      const asOf = (seq: number) =>
        history(s.store, ctx(), { table: "lifts", ...on, mode: "as_of", as_of: seq } as never);
      expect(b(await asOf(at))).toEqual(filled);
      expect(b(await asOf(before))).toEqual(state ? [null, "said", null] : [null]);

      const c: Any = await history(s.store, ctx(), {
        table: "lifts",
        ...on,
        mode: "changes",
        since: before,
      } as never);
      const day = (from: string, to: string | null) => ({ valid_from: from, valid_to: to });
      expect(c.changes).toHaveLength(1);
      expect(c.changes[0]).toMatchObject({
        intent: "schema_switch",
        fields: {
          b: state
            ? [
                { after: "unset", valid: day("2026-01-01", "2026-02-01") },
                { after: "unset", valid: day("2026-03-01", null) },
              ]
            : { after: "unset" },
        },
      });
    },
    T,
  );

  it.each(["event", "state"] as const)(
    "%s: the summary of a row a ref names gives the constant, now and as_of the switch",
    async (kind) => {
      const state = kind === "state";
      const links = {
        name: "links",
        kind: "base",
        description: "links",
        time: { type: "none" },
        fields: [
          {
            name: "to",
            type: "ref",
            required: true,
            description: "the lift",
            ref: { table: "lifts", target: state ? "entity" : "row" },
          },
        ],
      };
      await draft(kind, [text("a", { required: true }), text("b")], [links]);
      const r = await w({
        intent: "insert",
        ...(state ? { valid_from: "2026-01-01" } : {}),
        set: { a: "one", ...(state ? {} : { on: "2026-04-05" }) },
      });
      const t = r.ops[0].target;
      const l = await w({
        table: "links",
        intent: "insert",
        set: { to: state ? t.entity : t.row },
      });
      await draft(
        kind,
        [
          text("a", { required: true }),
          text("b", { required: true, backfill: { const: "unset" } }),
        ],
        [links],
      );
      const at = Number((await rows("SELECT max(op) AS op FROM log_events"))[0].op);
      await lay(constantsFirst);
      const summary = (x: Any) =>
        x.rows.map((y: Any) => {
          const { a, b } = y.detail.fields.to.ref.values;
          return { a, b };
        });
      const now: Any = await query(s.store, ctx(), { table: "links", detail: "detailed" } as never);
      const then: Any = await history(s.store, ctx(), {
        table: "links",
        row: l.ops[0].target.row,
        mode: "as_of",
        as_of: at,
        detail: "detailed",
      } as never);
      const given = [{ a: "one", b: "unset" }];
      expect({ now: summary(now), past: summary(then) }).toEqual({ now: given, past: given });
    },
    T,
  );

  // The pages after the first are read as of the first: a row written since, from its version cells.
  it(
    "a row on the second page of a query, written since the first, still has the constant",
    async () => {
      await draft("none", [text("a", { required: true }), text("b")]);
      const made = [];
      for (const a of ["one", "two"]) made.push((await w({ intent: "insert", set: { a } })).ops[0]);
      await draft("none", [
        text("a", { required: true }),
        text("b", { required: true, backfill: { const: "unset" } }),
      ]);
      const first: Any = await query(s.store, ctx(), { table: "lifts", limit: 1 } as never);
      for (const x of made)
        await w({ row: x.target.row, intent: "update", ver: x.ver, set: { b: "said" } });
      await lay(constantsFirst);
      const second: Any = await query(s.store, ctx(), {
        table: "lifts",
        limit: 1,
        position: first.next_position,
      } as never);
      expect([...first.rows, ...second.rows].map((x: Any) => x.values.b)).toEqual([
        "unset",
        "unset",
      ]);
    },
    T,
  );
});
