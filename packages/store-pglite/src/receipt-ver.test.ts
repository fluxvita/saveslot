// The `ver` a write's receipt gives (04-contract «Judgement and the receipt»): the row's version as of the write's
// operation (01-objects «Version mark»). A row the operation opened a cell of has the operation as its
// version; a cell a schema switch opened gives none (`versionOpsApart`), so a row whose only cells
// at the operation are a schema switch's has the version before it. Fictional names and values.

import { createOpsContext, createTenant, schemaDraft, write } from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"8".repeat(26)}`;
const USER = `u_${"2".repeat(26)}`;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
let s: ReusableStore;
let minute = 0;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-11-12T09:${String(++minute).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });
const w = (req: object): Promise<Any> =>
  write(s.store, ctx(), {
    sv: 1,
    evidence: [{ kind: "user_message", text: "an entry" }],
    ...req,
  });
const physical = async (): Promise<string> =>
  (
    await s.store.read((tx) =>
      tx.query<{ name: string }>(
        "SELECT table_name AS name FROM information_schema.tables WHERE table_name LIKE 't_t%_v1' ORDER BY 1",
      ),
    )
  ).rows[0]?.name as string;

beforeAll(async () => {
  s = await openReusable("saveslot-receipt-ver-");
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: {
      slot: "notes",
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "entries",
          kind: "base",
          description: "entries",
          time: { type: "event", field: "day" },
          fields: [
            { name: "day", type: "date", required: true, description: "the day" },
            { name: "b", type: "text", description: "b" },
          ],
        },
      ],
    },
  });
}, T);
afterAll(async () => {
  await s?.close();
}, T);

it(
  "a new row and a correction: the version is the write's own operation, the first receipt and its replay alike",
  async () => {
    const insert = {
      idempotency_key: "ins",
      ops: [{ table: "entries", intent: "insert", set: { day: "2026-11-01", b: "x" } }],
    };
    const r0 = await w(insert);
    const row = r0.ops[0].target.row as string;
    expect(r0.ops[0].ver).toBe(`v${r0.seq}.0`);
    const fix = {
      idempotency_key: "fix",
      ops: [{ table: "entries", intent: "correct", row, ver: r0.ops[0].ver, set: { b: "y" } }],
    };
    const r1 = await w(fix);
    expect(r1.ops[0].ver).toBe(`v${r1.seq}.0`);
    // Replays read the receipt as of each operation, later writes notwithstanding.
    const again0 = await w(insert);
    const again1 = await w(fix);
    expect([again0.replayed, again1.replayed]).toEqual([true, true]);
    expect(again0.ops[0].ver).toBe(r0.ops[0].ver);
    expect(again1.ops[0].ver).toBe(r1.ops[0].ver);
  },
  T,
);

it(
  "a row whose only cells at the operation are a schema switch's: the version before the operation",
  async () => {
    const r0 = await w({
      ops: [{ table: "entries", intent: "insert", set: { day: "2026-11-02", b: "x" } }],
    });
    const row = r0.ops[0].target.row as string;
    const fix = {
      idempotency_key: "switched",
      ops: [{ table: "entries", intent: "correct", row, ver: r0.ops[0].ver, set: { b: "y" } }],
    };
    const r1 = await w(fix);
    expect(r1.ops[0].ver).toBe(`v${r1.seq}.0`);
    // No write opens a cell with the schema switch's intent: the cells the correction opened are
    // given it here, as a switch's backfill would have, so the replay of the correction reads a row
    // whose only cells at its operation give no version.
    const t = await physical();
    const changed = await s.store.write((tx) =>
      tx.query(
        `UPDATE "${t}__ver" SET intent = 'schema_switch' WHERE row_id = $1 AND rec_from = $2`,
        [row, r1.seq] as never,
      ),
    );
    expect((changed as Any).affectedRows).toBeGreaterThan(0);
    const again = await w(fix);
    expect(again.replayed).toBe(true);
    expect(again.ops[0].ver).toBe(r0.ops[0].ver);
  },
  T,
);
