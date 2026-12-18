// The latest operation on each table, `table_activity` (02-architecture §8 «The current state», from
// storage format 8): set by `apply` as operations touch tables, and filled by the step from format 7
// from the log the same way (kernel store/table-activity.ts, upgrade/format-8-activity.ts).

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createOpsContext,
  createTenant,
  removeSlot,
  resolve,
  schemaDraft,
  type TenantStore,
  write,
} from "@fluxvita/saveslot-kernel";
import { toFormat7InTx } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, describe, expect, it } from "vitest";
import { testBackend } from "./testing/test-backend.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"6".repeat(26)}`;
const USER = `u_${"5".repeat(26)}`;

const roots: string[] = [];
const tenantDir = (): string => {
  const root = mkdtempSync(join(tmpdir(), "saveslot-table-activity-"));
  roots.push(root);
  return join(root, "tenant");
};
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
}, T);
const ref = (dir: string) => ({ kind: "pglite", dir }) as const;

let minute = 0;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: null,
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-12-18T04:${String(++minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });

const LEDGER = {
  slot: "ledger",
  base_version: null,
  timezone: "Asia/Shanghai",
  tables: [
    {
      name: "expenses",
      kind: "base",
      description: "one row per expense",
      time: { type: "event", field: "date" },
      fields: [
        { name: "date", type: "date", required: true, description: "the day" },
        { name: "note", type: "text", description: "what for" },
      ],
    },
    {
      name: "per_day",
      kind: "derived",
      description: "expenses a day",
      fields: [
        { name: "date", description: "the day" },
        { name: "n", description: "how many" },
      ],
      rule: {
        sql: "SELECT date, count(note) AS n FROM expenses GROUP BY date",
        time_dependency: "bucketed",
      },
    },
    {
      name: "notes",
      kind: "base",
      description: "free notes",
      time: { type: "none" },
      fields: [{ name: "text", type: "text", description: "the note" }],
    },
  ],
};

interface Row {
  table_id: string;
  slot_id: string;
  last_op: number;
  at: string;
  actor: string;
}
const rowsOf = async (s: TenantStore): Promise<Row[]> =>
  s.read(async (tx) =>
    (
      await tx.query<Row>(
        "SELECT table_id, slot_id, last_op::int AS last_op, at, actor FROM table_activity ORDER BY table_id",
      )
    ).rows.map((r) => ({ ...r, last_op: Number(r.last_op) })),
  );
const tableIds = async (s: TenantStore): Promise<Record<string, string>> =>
  s.read(async (tx) =>
    Object.fromEntries(
      (
        await tx.query<{ table_id: string; name: string }>(
          `SELECT table_id, structure::jsonb ->> 'name' AS name FROM catalog c
            WHERE sv = (SELECT max(sv) FROM catalog x WHERE x.slot_id = c.slot_id)`,
        )
      ).rows.map((r) => [r.name, r.table_id]),
    ),
  );

describe("table_activity", () => {
  it(
    "set by the operations that touch a table, to the operation's number, instant and principal; the step from format 7 gives the same",
    async () => {
      const dir = tenantDir();
      const s = await testBackend().open(ref(dir), { create: true });
      await createTenant(s, ctx());
      await schemaDraft(s, ctx(), { document: structuredClone(LEDGER) });
      const ids = await tableIds(s);
      // The slot's creation adds every table with one of its own (the switch's added tables).
      const created = await rowsOf(s);
      expect(created.map((r) => r.table_id).sort()).toEqual(
        [ids["expenses"], ids["per_day"], ids["notes"]].sort(),
      );
      expect(new Set(created.map((r) => r.actor))).toEqual(new Set([USER]));
      const createdOp = created[0]?.last_op;
      expect(created.every((r) => r.last_op === createdOp)).toBe(true);

      // A write to expenses touches it and the derived table that reads it; notes stays.
      const w = (await write(s, ctx(), {
        sv: 1,
        ops: [{ intent: "insert", table: "expenses", set: { date: "2026-12-01", note: "tea" } }],
      })) as { status: string; seq: number };
      expect(w.status).toBe("saved");
      const after = Object.fromEntries((await rowsOf(s)).map((r) => [r.table_id, r]));
      expect(after[ids["expenses"] as string]?.last_op).toBe(w.seq);
      expect(after[ids["per_day"] as string]?.last_op).toBe(w.seq);
      expect(after[ids["notes"] as string]?.last_op).toBe(createdOp);
      expect(after[ids["expenses"] as string]?.at).toBe(
        (
          await s.read((tx) =>
            tx.query<{ at: string }>("SELECT at FROM log_events WHERE seq = $1", [w.seq]),
          )
        ).rows[0]?.at,
      );

      // A write to notes only: notes is now the latest; the others keep theirs.
      const n = (await write(s, ctx(), {
        sv: 1,
        ops: [{ intent: "insert", table: "notes", set: { text: "hello" } }],
      })) as { seq: number };
      const written = await rowsOf(s);
      expect(Object.fromEntries(written.map((r) => [r.table_id, r.last_op]))).toEqual({
        [ids["expenses"] as string]: w.seq,
        [ids["per_day"] as string]: w.seq,
        [ids["notes"] as string]: n.seq,
      });

      // A schema change adding a table: the switch touches the new one, not the ones it keeps.
      const changed = (await schemaDraft(s, ctx(), {
        document: {
          ...structuredClone(LEDGER),
          base_version: 1,
          tables: [
            ...structuredClone(LEDGER).tables,
            {
              name: "tags",
              kind: "base",
              description: "tags",
              time: { type: "none" },
              fields: [{ name: "tag", type: "text", description: "the tag" }],
            },
          ],
        },
      })) as { outcome?: string };
      expect(changed.outcome).toBe("applied");
      const afterSwitch = Object.fromEntries((await rowsOf(s)).map((r) => [r.table_id, r.last_op]));
      const newIds = await tableIds(s);
      expect(newIds["tags"]).toBeDefined();
      expect(afterSwitch[newIds["tags"] as string]).toBeGreaterThan(n.seq);
      expect(afterSwitch[ids["notes"] as string]).toBe(n.seq);
      expect(afterSwitch[ids["expenses"] as string]).toBe(w.seq);

      // A schema change dropping a table: its row goes; the tables kept keep theirs.
      const dropped = (await schemaDraft(s, ctx(), {
        document: {
          slot: "ledger",
          timezone: "Asia/Shanghai",
          base_version: 2,
          drop_tables: ["notes"],
          tables: [],
        },
      })) as { outcome: string; item: { id: string; item_ver: string } };
      expect(dropped.outcome).toBe("pending");
      await resolve(s, ctx(), {
        id: dropped.item.id,
        decision: "confirm",
        item_ver: dropped.item.item_ver,
      } as never);
      expect((await tableIds(s))["notes"]).toBeUndefined();
      const afterDrop = Object.fromEntries((await rowsOf(s)).map((r) => [r.table_id, r.last_op]));
      expect(afterDrop[ids["notes"] as string]).toBeUndefined();
      expect(afterDrop[ids["expenses"] as string]).toBe(w.seq);
      expect(afterDrop[newIds["tags"] as string]).toBe(afterSwitch[newIds["tags"] as string]);
      // An empty slot made and removed: its rows go with it.
      await schemaDraft(s, ctx(), {
        document: { ...structuredClone(LEDGER), slot: "spare", tables: [LEDGER.tables[2]] },
      });
      const spare = (
        await s.read((tx) => tx.query<{ id: string }>("SELECT id FROM slots WHERE name = 'spare'"))
      ).rows[0]?.id as string;
      const withSpare = await rowsOf(s);
      expect(withSpare.some((r) => r.slot_id === spare)).toBe(true);
      await removeSlot(s, ctx(), { slot_id: spare as never });
      const final = await rowsOf(s);
      expect(final.some((r) => r.slot_id === spare)).toBe(false);

      // The step from format 7, from the log: the same rows.
      await s.write((tx) => toFormat7InTx(tx));
      await s.close();
      const up = await testBackend().open(ref(dir));
      expect(await rowsOf(up)).toEqual(final);
      await up.close();
    },
    T,
  );
});
