// Pending items across a schema switch that rebuilt their table (04-contract `pending`;
// 04-contract-types `PendingItem.sv`): an item is read in the version current when it was last
// open, the list and the detail giving its `sv`. An item closed before the switch keeps that
// version's units and field names, a dropped field's included. (An item a switch supersedes is
// closed by the migration's own events, which this file's hand-written switch does not write.) The
// switch is appended to the log as a migration writes it, as in schema-rebuild-switch.test.ts.
// Fictional names.

import { createHash } from "node:crypto";
import {
  appendOperation,
  applyEvents,
  createOpsContext,
  createTenant,
  eventsOf,
  pending,
  type ReadTx,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { startMigrationForTests } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"5".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const MIGRATION = `m_${"8".repeat(16)}`;

const RUNS = {
  name: "runs",
  kind: "base",
  description: "one row per run",
  time: { type: "none" },
  fields: [
    {
      name: "distance",
      type: "quantity",
      required: true,
      description: "how far",
      unit: "km",
      scale: 3,
    },
    { name: "note", type: "text", description: "how it went" },
  ],
};
const BUDGET = {
  name: "budget",
  kind: "base",
  description: "the monthly budget over time",
  time: { type: "state", granularity: "date" },
  fields: [{ name: "amount", type: "decimal", required: true, description: "how much", scale: 2 }],
};
/** Version 2: the budget to one decimal. */
const BUDGET_2 = { ...BUDGET, fields: [{ ...BUDGET.fields[0], scale: 1 }] };
/** Version 2: runs in metres, the note dropped. */
const RUNS_2 = { ...RUNS, fields: [{ ...RUNS.fields[0], unit: "m" }], drop_fields: ["note"] };

let s: ReusableStore;
let minute = 0;
const now = () => `2026-11-12T08:${String(++minute % 60).padStart(2, "0")}:00.000Z`;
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
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const read = <R>(fn: (tx: ReadTx) => Promise<R>) => s.store.read(fn);

/** JCS of the values these checks hold, and a table's check as 09 §5.13 has it. */
const jcs = (v: unknown): string =>
  v === null || typeof v !== "object"
    ? JSON.stringify(v)
    : `{${Object.keys(v)
        .sort()
        .map((k) => `${JSON.stringify(k)}:${jcs((v as Record<string, unknown>)[k])}`)
        .join(",")}}`;
const check = (
  rows: { id: string; valid?: { from: string; to?: string }; fields: Record<string, unknown> }[],
) => ({
  rows: rows.length,
  checksum: createHash("sha256")
    .update(
      [...rows]
        .sort((a, b) =>
          a.id < b.id
            ? -1
            : a.id > b.id
              ? 1
              : (a.valid?.from ?? "") < (b.valid?.from ?? "")
                ? -1
                : 1,
        )
        .map((r) => jcs(r))
        .join("\n"),
    )
    .digest("hex"),
});

beforeAll(async () => {
  s = await openReusable("saveslot-pending-across-switch-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version: null, timezone: "UTC", tables: [RUNS, BUDGET] },
  });
}, T);

/**
 * Switches `home` to version 2 (metres, no note; the budget to one decimal, and empty): `runs` as
 * pairs of a row and its distance in metres after it.
 */
async function switchTo2(...runs: string[]) {
  await schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version: 1, timezone: "UTC", tables: [RUNS_2, BUDGET_2] },
  });
  const v2 = await read(async (tx) => {
    const r = await tx.query<{ draft_id: string; slot_id: string; body: string }>(
      `SELECT v.draft_id, v.slot_id, c.body FROM schema_versions v
       JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled'
       WHERE v.sv = 2 AND v.state = 'pending'`,
    );
    const x = r.rows[0] as { draft_id: string; slot_id: string; body: string };
    return { draft: x.draft_id, slot: x.slot_id, compiled: JSON.parse(x.body) as Any };
  });
  const t = v2.compiled.tables.find((x: Any) => x.name === "runs");
  const distance = t.fields.find((f: Any) => f.name === "distance").id;
  const b = v2.compiled.tables.find((x: Any) => x.name === "budget");
  await s.store.write((tx) =>
    startMigrationForTests(tx, {
      slot: v2.slot,
      from: 1,
      to: 2,
      id: MIGRATION,
      actor: USER,
      now: now(),
    }),
  );
  await s.store.write(async (tx) => {
    const op = await appendOperation(tx, {
      actor: "system" as never,
      now: now() as never,
      events: [
        {
          type: "schema.switched",
          slot: v2.slot,
          trigger: "migration",
          blocks: {
            target: {
              draft_id: v2.draft,
              from_version: 1,
              to_version: 2,
              migration_id: MIGRATION,
              rebuilt_tables: [t.id, b.id],
            },
            [`tables/${b.id}`]: check([]),
            [`tables/${t.id}`]: check(
              Array.from({ length: runs.length / 2 }, (_, i) => ({
                id: runs[2 * i] as string,
                fields: { [distance]: { value: runs[2 * i + 1], unit: "m" } },
              })),
            ),
          },
        },
      ] as never,
    });
    await applyEvents(tx, eventsOf(op));
  });
}

/** A run in km with a note, then two writes on the same version of it: the second a conflict. */
let calls = 0;
async function conflict(field: "distance" | "note", v1: unknown, v2: unknown, sv = 1) {
  const r: Any = await write(s.store, ctx(), {
    sv,
    evidence: [{ kind: "user_message", text: `a run, for ${field}` }],
    idempotency_key: `k-run-${field}-${++calls}`,
    ops: [
      {
        table: "runs",
        intent: "insert",
        set:
          sv === 1
            ? { distance: { value: "5", unit: "km" }, note: "easy" }
            : { distance: { value: "5000", unit: "m" } },
      },
    ],
  });
  const run = r.ops[0].target.row as string;
  const ver = r.ops[0].ver as string;
  for (const [k, v] of [
    ["a", v1],
    ["b", v2],
  ] as const) {
    await write(s.store, ctx(), {
      sv,
      evidence: [{ kind: "user_message", text: `${field} is ${JSON.stringify(v)}` }],
      idempotency_key: `k-${field}-${k}-${calls}`,
      ops: [{ table: "runs", intent: "update", row: run, ver, set: { [field]: v } }],
    });
  }
  const list: Any = await pending(s.store, ctx(), {} as never);
  const item = list.items.find((i: Any) => i.target?.row === run);
  return { run, item };
}

describe("pending items across a switch that rebuilt their table", () => {
  it(
    "closed before the switch: read in version 1, its units and its names, a dropped field's too",
    async () => {
      // Conflicts on the distance (its unit changes) and on the note (dropped), each decided before
      // the switch.
      const decided = async (c: { item: Any }) => {
        const open: Any = await pending(s.store, ctx(), { id: c.item.id } as never);
        await resolve(s.store, ctx(), {
          id: c.item.id,
          decision: "keep_effective",
          item_ver: open.item_ver,
        } as never);
        return (await pending(s.store, ctx(), { id: c.item.id } as never)) as Any;
      };
      const d = await conflict("distance", { value: "6", unit: "km" }, { value: "7", unit: "km" });
      const before = await decided(d);
      const n = await conflict("note", "hard", "harder");
      const noteBefore = await decided(n);
      expect(JSON.stringify(noteBefore)).toContain('"note"');
      await switchTo2(d.run, "6000", n.run, "5000");
      for (const [id, was] of [
        [d.item.id, before],
        [n.item.id, noteBefore],
      ] as const) {
        const now: Any = await pending(s.store, ctx(), { id } as never);
        expect(now.sv).toBe(1);
        // The values and names the item had before the switch, as it showed them then.
        expect(now.current).toEqual(was.current);
        expect(now.candidates).toEqual(was.candidates);
        expect(JSON.stringify(now)).not.toMatch(/"f\d+"/);
        const listed: Any = await pending(s.store, ctx(), { status: "all" } as never);
        expect(listed.items.find((i: Any) => i.id === id)?.sv).toBe(1);
      }
    },
    T,
  );

  it(
    "opened before the switch and resolved after it: in version 2, as it showed just before",
    async () => {
      const d = await conflict("distance", { value: "6", unit: "km" }, { value: "7", unit: "km" });
      await switchTo2(d.run, "6000");
      const open: Any = await pending(s.store, ctx(), { id: d.item.id } as never);
      expect(open.status).toBe("open");
      expect(open.sv).toBe(2);
      expect(JSON.stringify(open.effective)).toContain('"unit":"m"');
      const openList: Any = await pending(s.store, ctx(), {} as never);
      const openListed = openList.items.find((i: Any) => i.id === d.item.id);
      expect(openListed?.sv).toBe(2);
      await resolve(s.store, ctx(), {
        id: d.item.id,
        decision: "keep_effective",
        item_ver: open.item_ver,
      } as never);
      const closed: Any = await pending(s.store, ctx(), { id: d.item.id } as never);
      expect(closed.status).toBe("resolved");
      // It was last open in version 2: the values, units and names it showed just before.
      expect(closed.sv).toBe(2);
      expect(closed.effective).toEqual(open.effective);
      expect(closed.candidates).toEqual(open.candidates);
      expect(closed.previous).toEqual(open.previous);
      expect(closed.target).toEqual(open.target);
      const listed: Any = await pending(s.store, ctx(), { status: "all" } as never);
      const item = listed.items.find((i: Any) => i.id === d.item.id);
      expect(item?.sv).toBe(2);
      expect(item?.target).toEqual(openListed.target);
    },
    T,
  );

  it(
    "opened after the switch: open, or closed after it, both in version 2 and its names",
    async () => {
      const before = await conflict(
        "distance",
        { value: "6", unit: "km" },
        { value: "7", unit: "km" },
      );
      const decide = async (id: string) => {
        const open: Any = await pending(s.store, ctx(), { id } as never);
        await resolve(s.store, ctx(), {
          id,
          decision: "keep_effective",
          item_ver: open.item_ver,
        } as never);
      };
      await decide(before.item.id);
      await switchTo2(before.run, "6000");
      const closed = await conflict(
        "distance",
        { value: "6100", unit: "m" },
        { value: "6200", unit: "m" },
        2,
      );
      await decide(closed.item.id);
      const open = await conflict(
        "distance",
        { value: "6300", unit: "m" },
        { value: "6400", unit: "m" },
        2,
      );
      for (const id of [closed.item.id, open.item.id]) {
        const d: Any = await pending(s.store, ctx(), { id } as never);
        expect(d.sv).toBe(2);
        expect(JSON.stringify(d)).toContain('"unit":"m"');
        expect(JSON.stringify(d)).not.toContain('"unit":"km"');
      }
      const listed: Any = await pending(s.store, ctx(), { status: "all" } as never);
      expect(listed.items.find((i: Any) => i.id === closed.item.id)?.sv).toBe(2);
      expect(listed.items.find((i: Any) => i.id === open.item.id)?.sv).toBe(2);
      const openOnly: Any = await pending(s.store, ctx(), {} as never);
      expect(openOnly.items.map((i: Any) => [i.id, i.sv])).toEqual([[open.item.id, 2]]);
    },
    T,
  );
});
