// A write sent again after a schema switch that rebuilt its table (04-contract §14 «What a replay returns»;
// 04-contract-types `WriteResult.sv`; 05-time «The return contract»): the receipt is rebuilt in the version
// the write was made in, not converted to the current one, and is the first receipt again. The
// switch is appended to the log as a migration writes it (confirming such a draft is not open yet),
// as in schema-rebuild-switch.test.ts. Fictional names.

import { createHash } from "node:crypto";
import {
  appendOperation,
  applyEvents,
  catalog,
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
const TENANT = `tn_${"4".repeat(26)}`;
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
  s = await openReusable("saveslot-receipt-across-switch-");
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
 * Switches `home` to version 2 (metres, no note; the budget to one decimal), `run`'s distance being
 * `metres` after it and the budget's stretches `budget`.
 */
async function switchTo2(
  run: string,
  metres: string,
  budget: { entity: string; stretches: { from: string; to?: string; amount: string }[] },
  runsName = "runs",
) {
  // A rename keeps the table and its fields by their IDs, as version 1 gave them.
  let runs: Any = RUNS_2;
  if (runsName !== "runs") {
    const doc: Any = await catalog(s.store, ctx(), { level: "schema", slot: "home" } as never);
    const v1 = doc.document.tables.find((x: Any) => x.name === "runs");
    const distance = v1.fields.find((f: Any) => f.name === "distance");
    runs = { ...v1, name: runsName, fields: [{ ...distance, unit: "m" }], drop_fields: ["note"] };
  }
  await schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version: 1, timezone: "UTC", tables: [runs, BUDGET_2] },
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
  const t = v2.compiled.tables.find((x: Any) => x.name === runsName);
  const distance = t.fields.find((f: Any) => f.name === "distance").id;
  const b = v2.compiled.tables.find((x: Any) => x.name === "budget");
  const amount = b.fields.find((f: Any) => f.name === "amount").id;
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
            [`tables/${b.id}`]: check(
              budget.stretches.map((x) => ({
                id: budget.entity,
                valid: { from: x.from, ...(x.to !== undefined ? { to: x.to } : {}) },
                fields: { [amount]: x.amount },
              })),
            ),
            [`tables/${t.id}`]: check([
              { id: run, fields: { [distance]: { value: metres, unit: "m" } } },
            ]),
          },
        },
      ] as never,
    });
    await applyEvents(tx, eventsOf(op));
  });
}

describe("a write sent again after a switch that rebuilt its table (04-contract §14)", () => {
  it(
    "is replayed in its own version: the first receipt again, in km as written",
    async () => {
      const insert = {
        sv: 1,
        evidence: [{ kind: "user_message", text: "ran 5.123 km, easy" }],
        idempotency_key: "k-insert",
        ops: [
          {
            table: "runs",
            intent: "insert",
            set: { distance: { value: "5.123", unit: "km" } },
          },
        ],
      };
      const first: Any = await write(s.store, ctx(), insert);
      const run = first.ops[0].target.row as string;
      const update = {
        sv: 1,
        evidence: [{ kind: "user_message", text: "no, 6 km, hard" }],
        idempotency_key: "k-update",
        ops: [
          {
            table: "runs",
            intent: "update",
            row: run,
            ver: first.ops[0].ver,
            set: { distance: { value: "6", unit: "km" } },
          },
        ],
      };
      const second: Any = await write(s.store, ctx(), update);
      const b1params = {
        sv: 1,
        evidence: [{ kind: "user_message", text: "100.25 a month from October" }],
        idempotency_key: "k-b1",
        ops: [
          {
            table: "budget",
            intent: "insert",
            valid_from: "2026-10-01",
            set: { amount: "100.25" },
          },
        ],
      };
      const b1: Any = await write(s.store, ctx(), b1params);
      const entity = b1.ops[0].target.entity as string;
      const b2params = {
        sv: 1,
        evidence: [{ kind: "user_message", text: "90.55 for the first half of November" }],
        idempotency_key: "k-b2",
        ops: [
          {
            table: "budget",
            intent: "update",
            entity,
            ver: b1.ops[0].ver,
            valid_from: "2026-11-01",
            valid_to: "2026-11-15",
            set: { amount: "90.55" },
          },
        ],
      };
      const b2: Any = await write(s.store, ctx(), b2params);
      await switchTo2(run, "6000", {
        entity,
        stretches: [
          { from: "2026-10-01", to: "2026-11-01", amount: "100.3" },
          { from: "2026-11-01", to: "2026-11-15", amount: "90.6" },
          { from: "2026-11-15", amount: "100.3" },
        ],
      });
      for (const [params, receipt] of [
        [insert, first],
        [update, second],
        [b1params, b1],
        [b2params, b2],
      ] as const) {
        const again: Any = await write(s.store, ctx(), params);
        expect(again.replayed).toBe(true);
        expect(again.sv).toBe(1);
        expect(again.seq).toBe(receipt.seq);
        expect(again.ops).toEqual(receipt.ops);
      }
    },
    T,
  );

  it(
    "a resolve sent again is replayed the same way: the write it triggered as it was",
    async () => {
      const r: Any = await write(s.store, ctx(), {
        sv: 1,
        evidence: [{ kind: "user_message", text: "a run" }],
        idempotency_key: "k-run",
        ops: [{ table: "runs", intent: "insert", set: { distance: { value: "5", unit: "km" } } }],
      });
      const run = r.ops[0].target.row as string;
      const b1: Any = await write(s.store, ctx(), {
        sv: 1,
        evidence: [{ kind: "user_message", text: "100.25 a month from October" }],
        idempotency_key: "k-b1",
        ops: [
          {
            table: "budget",
            intent: "insert",
            valid_from: "2026-10-01",
            set: { amount: "100.25" },
          },
        ],
      });
      const entity = b1.ops[0].target.entity as string;
      // Two writes on the same version of it, over the first half of November: the second waits.
      for (const [k, amount] of [
        ["a", "90.55"],
        ["b", "80.55"],
      ] as const) {
        await write(s.store, ctx(), {
          sv: 1,
          evidence: [{ kind: "user_message", text: `${amount} for the first half of November` }],
          idempotency_key: `k-b-${k}`,
          ops: [
            {
              table: "budget",
              intent: "update",
              entity,
              ver: b1.ops[0].ver,
              valid_from: "2026-11-01",
              valid_to: "2026-11-15",
              set: { amount },
            },
          ],
        });
      }
      const list: Any = await pending(s.store, ctx(), {} as never);
      const item = list.items.find((i: Any) => i.target?.entity === entity);
      const detail: Any = await pending(s.store, ctx(), { id: item.id } as never);
      const params = {
        id: item.id,
        decision: "take_candidate",
        item_ver: detail.item_ver,
        idempotency_key: "k-resolve",
      };
      const first: Any = await resolve(s.store, ctx(), params as never);
      expect(first.write).toBeDefined();
      await switchTo2(run, "5000", {
        entity,
        stretches: [
          { from: "2026-10-01", to: "2026-11-01", amount: "100.3" },
          { from: "2026-11-01", to: "2026-11-15", amount: "80.6" },
          { from: "2026-11-15", amount: "100.3" },
        ],
      });
      const again: Any = await resolve(s.store, ctx(), params as never);
      expect(again.replayed).toBe(true);
      expect(again.write?.ops).toEqual(first.write.ops);
    },
    T,
  );

  it(
    "renamed by the switch that rebuilt it: the replay keeps the names as written",
    async () => {
      const params = {
        sv: 1,
        evidence: [{ kind: "user_message", text: "ran 5.123 km" }],
        idempotency_key: "k-renamed",
        ops: [
          { table: "runs", intent: "insert", set: { distance: { value: "5.123", unit: "km" } } },
        ],
      };
      const first: Any = await write(s.store, ctx(), params);
      const b1: Any = await write(s.store, ctx(), {
        sv: 1,
        evidence: [{ kind: "user_message", text: "100.25 a month" }],
        idempotency_key: "k-b",
        ops: [
          {
            table: "budget",
            intent: "insert",
            valid_from: "2026-10-01",
            set: { amount: "100.25" },
          },
        ],
      });
      await switchTo2(
        first.ops[0].target.row,
        "5123",
        {
          entity: b1.ops[0].target.entity,
          stretches: [{ from: "2026-10-01", amount: "100.3" }],
        },
        "trips",
      );
      const again: Any = await write(s.store, ctx(), params);
      expect(again.replayed).toBe(true);
      expect(again.ops).toEqual(first.ops);
      expect(again.ops[0].target.table).toBe("home.runs");
    },
    T,
  );
});
