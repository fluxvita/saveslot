// A row's `ver` when none of its cells gives a version (01-objects «The version mark ver»: a deletion
// confirmation or cancellation whose results change a row is one of its versions, whether or not it
// opened or closed a cell). Every path that gives many rows' `ver` at once gives the same as the
// single-row paths and `last_ver`: the later of the cells' versions and the row's deletion
// versions, so with no cell giving one, its latest deletion version.
//
// The shape is a row whose only cells are a schema switch's (they give no version) and a deletion
// that changed it. In this version no operation reaches it: a schema switch's cells come only from
// a constant `backfill`, and a deletion's confirmation or cancellation is refused on a row holding
// a schema constant and on a row written before a switch that rebuilt its table (the deletion
// plan's `refuseRowShapes`). So the shape is made here in the materialized state directly: the
// row's cells marked as the switch's, a deletion version added. Fictional data.

import {
  createOpsContext,
  createTenant,
  readTail,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { queryInTx, versionsAt } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"7".repeat(26)}`;
const USER = `u_${"3".repeat(26)}`;
const NOW = "2026-11-20T04:00:00.000Z";
// biome-ignore lint/suspicious/noExplicitAny: receipts and results read loosely in a test
type Any = any;

let s: ReusableStore;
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
    now: `2026-11-20T03:${String(++minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });

beforeAll(async () => {
  s = await openReusable("saveslot-row-ver-without-cells-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: {
      slot: "home",
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "notes",
          kind: "base",
          description: "notes",
          time: { type: "none" },
          fields: [{ name: "what", type: "text", required: true, description: "what" }],
        },
      ],
    },
  });
}, T);

const insert = async (what: string): Promise<Any> =>
  write(s.store, ctx(), {
    sv: 1,
    ops: [{ intent: "insert", table: "home.notes", set: { what } }],
  });
const tail = () => s.store.read(async (tx) => ((await readTail(tx))?.seq ?? 0) as number);
const input = (asOf?: number) => ({
  actor: USER as never,
  task: null,
  now: NOW as never,
  visibility: { kind: "all" } as const,
  params: { table: "home.notes" },
  read: "rd_0000000000000000" as never,
  ...(asOf === undefined ? {} : { asOf }),
});
/** The operation of a row's `ver` in a query's result (`v<op>.<restore>`, `h<op>.<restore>`). */
const verOf = (out: Any, row: string): unknown => {
  const ver = (out.result.rows as Any[]).find((r) => r.row === row)?.ver;
  const m = typeof ver === "string" ? /^[vh](\d+)\./.exec(ver) : null;
  return m === null ? ver : Number(m[1]);
};

describe("a row none of whose cells gives a version, changed by a deletion", () => {
  it(
    "has its latest deletion's operation as its ver in the query, at a moment and on the deletion side, as in last_ver",
    async () => {
      const a = await insert("tea");
      const row = a.ops[0].target.row as string;
      const b = await insert("coffee");
      const other = b.ops[0].target.row as string;
      const otherVer = Number(/^v(\d+)\./.exec(b.ops[0].ver)?.[1]);
      const d = await tail();
      const { slot, table, physical } = await s.store.read(async (tx) => {
        const r = await tx.query<{ slot_id: string; table_id: string }>(
          "SELECT c.slot_id, c.table_id FROM catalog c JOIN slots s ON s.id = c.slot_id WHERE s.name = 'home'",
        );
        const t = r.rows[0] as { slot_id: string; table_id: string };
        const p = await tx.query<{ t: string }>(
          `SELECT table_name AS t FROM information_schema.tables
            WHERE table_name LIKE $1 AND table_name NOT LIKE '%\\_\\_ver'`,
          [`t\\_${t.table_id}\\_v%`],
        );
        return { slot: t.slot_id, table: t.table_id, physical: p.rows[0]?.t as string };
      });
      // The shape: the row's cells as a schema switch's, a deletion at `d` that changed it.
      await s.store.write(async (tx) => {
        await tx.query(`UPDATE "${physical}__ver" SET intent = 'schema_switch' WHERE row_id = $1`, [
          row,
        ]);
        await tx.query("INSERT INTO deletion_versions (table_id, row_id, op) VALUES ($1, $2, $3)", [
          table,
          row,
          d,
        ]);
      });
      // A later deletion version, past the moment read below: the moment and the deletion side,
      // bounded by `d`, still give `d`; the latest read gives the later one.
      await insert("water");
      const later = await tail();
      await s.store.write(async (tx) => {
        await tx.query("INSERT INTO deletion_versions (table_id, row_id, op) VALUES ($1, $2, $3)", [
          table,
          row,
          later,
        ]);
        await tx.query(`UPDATE "${physical}" SET last_ver = $2 WHERE row_id = $1`, [row, later]);
      });
      // A row with neither a cell nor a deletion version gets no ver on the deletion side.
      const none = `r_${"0".repeat(26)}`;

      // Each path on its own: a ver, or what it threw.
      const each = (p: Promise<unknown>) =>
        p.catch((e: unknown) => `threw: ${e instanceof Error ? e.message : String(e)}`);
      const query = await each(
        s.store.read(async (tx) => {
          const out = await queryInTx(tx, input());
          return [verOf(out, row), verOf(out, other)];
        }),
      );
      const atMoment = await each(
        s.store.read(async (tx) => {
          const out = await queryInTx(tx, input(d));
          return [verOf(out, row), verOf(out, other)];
        }),
      );
      const deletionSide = await each(
        s.store.read(async (tx) => {
          const m = await versionsAt(
            tx,
            slot,
            [
              { table, id: row },
              { table, id: other },
              { table, id: none },
            ],
            d as never,
          );
          return [m.get(row), m.get(other), m.has(none)];
        }),
      );
      // The other row, with cells of its own, in the same read: its insert.
      expect({ query, atMoment, deletionSide }).toEqual({
        query: [later, otherVer],
        atMoment: [d, otherVer],
        deletionSide: [d, otherVer, false],
      });
    },
    T,
  );

  it(
    "a row with neither a cell giving a version nor a deletion version: no ver, as before (the query refuses it)",
    async () => {
      const a = await insert("tea");
      const row = a.ops[0].target.row as string;
      const physical = await s.store.read(
        async (tx) =>
          (
            await tx.query<{ t: string }>(
              `SELECT table_name AS t FROM information_schema.tables
                WHERE table_name LIKE 't\\_t%\\_v%' AND table_name NOT LIKE '%\\_\\_ver'`,
            )
          ).rows[0]?.t as string,
      );
      await s.store.write((tx) =>
        tx.query(`UPDATE "${physical}__ver" SET intent = 'schema_switch' WHERE row_id = $1`, [row]),
      );
      const d = await tail();
      const each = (p: Promise<unknown>) =>
        p.then(
          (x) => `gave ${JSON.stringify(x)}`,
          (e: unknown) => (e instanceof Error ? e.message : String(e)),
        );
      const query = await each(
        s.store.read(async (tx) => verOf(await queryInTx(tx, input()), row)),
      );
      const atMoment = await each(
        s.store.read(async (tx) => verOf(await queryInTx(tx, input(d)), row)),
      );
      expect({ query, atMoment }).toEqual({
        query: `no version of ${row}`,
        atMoment: `no version of ${row}`,
      });
    },
    T,
  );
});
