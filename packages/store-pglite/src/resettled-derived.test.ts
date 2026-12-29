// `values.resettled` over derived partitions only (09-event-format §5.14, §5.7 `write.derived`): a
// store whose derived rows an older version left wrong (#1635) has a value put right, a row that
// should not be there removed and a missing one made. The log says nothing of what was wrong, and
// a replay from empty, which never had the wrong rows, gives the same tables and versions.

import {
  appendOperation,
  applyEvents,
  createOpsContext,
  createTenant,
  eventsOf,
  logVerify,
  query,
  reconcileLog,
  repairValues,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { slotVersions } from "../../kernel/src/apply/shapes.ts";
import { wrongPartitions } from "../../kernel/src/ops/wrong-partitions.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"6".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

let s: ReusableStore;
let scratch: ReusableStore;
let minute = 0;
const nextNow = () =>
  new Date(Date.parse("2026-11-10T08:00:00.000Z") + ++minute * 60_000).toISOString();
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: nextNow(),
    confirmation: null,
  }) as never;
const sql = async (q: string, params: unknown[] = []): Promise<Any[]> =>
  (await s.store.read((tx) => tx.query(q, params as never))).rows as Any[];
const w = (op: Any): Promise<Any> => write(s.store, ctx(), { sv: 1, ops: [op] } as never);
const daily = async (): Promise<Any[]> =>
  ((await query(s.store, ctx(), { table: "daily" } as never)) as Any).rows
    .map((r: Any) => ({ d: r.values.d, total: r.values.total, ver: r.ver }))
    .sort((a: Any, b: Any) => (a.d < b.d ? -1 : 1));

/** Each partition's day, its last `write.derived`'s target and its last checksum. */
async function partitions(): Promise<Map<string, { target: Any; checksum: Any }>> {
  const r = await sql(
    `SELECT DISTINCT ON (t.body::jsonb ->> 'partition') t.body AS target,
       (SELECT k.body FROM log_content k JOIN log_content kt ON kt.seq = k.seq AND kt.path = 'target'
        WHERE k.path = 'key' AND kt.body::jsonb ->> 'partition' = t.body::jsonb ->> 'partition'
        ORDER BY k.seq LIMIT 1) AS key,
       (SELECT c.body FROM log_content c WHERE c.seq = e.seq AND c.path = 'checksum') AS checksum
     FROM log_events e JOIN log_content t ON t.seq = e.seq AND t.path = 'target'
     WHERE e.type = 'write.derived' ORDER BY t.body::jsonb ->> 'partition', e.seq DESC`,
  );
  return new Map(
    r.map((x) => [
      JSON.parse(x.key).values[0],
      {
        target: JSON.parse(x.target),
        checksum: x.checksum === null ? undefined : JSON.parse(x.checksum),
      },
    ]),
  );
}

/** Appends and applies a `values.resettled` that lists no row, and a derived write for each day. */
async function settle(days: readonly string[]): Promise<number> {
  const at = await partitions();
  return s.store.write(async (tx) => {
    const now = nextNow();
    const slot = (await tx.query<{ id: string }>("SELECT id FROM slots")).rows[0]?.id;
    const tail = Number(
      (await tx.query<{ n: unknown }>("SELECT max(seq) AS n FROM log_events")).rows[0]?.n,
    );
    const op = await appendOperation(tx, {
      actor: USER as never,
      now: now as never,
      events: [
        {
          type: "values.resettled",
          v: 5,
          slot,
          blocks: {
            ctx: { now, today: "2026-11-10", ruleset_version: 1, policy_version: 1 },
            target: {},
          },
        },
        ...days.map((d) => {
          const x = at.get(d) as { target: Any; checksum: Any };
          return {
            type: "write.derived",
            slot,
            blocks: {
              target: { ...x.target, read_pos: tail + 1 },
              ...(x.checksum !== undefined ? { checksum: x.checksum } : {}),
            },
          };
        }),
      ] as never,
    });
    await applyEvents(tx, eventsOf(op));
    return op.op;
  });
}

beforeAll(async () => {
  s = await openReusable("saveslot-resettled-derived-");
  scratch = await openReusable("saveslot-resettled-derived-scratch-");
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  await scratch.reset();
  minute = 0;
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: {
      slot: "ledger",
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "runs",
          kind: "base",
          description: "one row per run",
          time: { type: "event", field: "date" },
          fields: [
            { name: "date", type: "date", required: true, description: "the day" },
            { name: "km", type: "integer", description: "how far" },
          ],
        },
        {
          name: "daily",
          kind: "derived",
          description: "distance by day",
          rule: {
            sql: "SELECT date AS d, sum(km) AS total FROM runs GROUP BY date",
            time_dependency: "bucketed",
          },
          fields: [
            { name: "d", description: "the day" },
            { name: "total", description: "how far that day" },
          ],
        },
      ],
    },
  } as never);
}, T);

it(
  "a value wrong, a row too many, a row missing: right again, and the same from empty",
  async () => {
    const insert = (date: string, km: number) =>
      w({ intent: "insert", table: "runs", set: { date, km } });
    await insert("2026-11-01", 5);
    const gone = await insert("2026-11-02", 7);
    await insert("2026-11-03", 9);
    await insert("2026-11-04", 11);
    await w({
      intent: "revoke",
      table: "runs",
      row: gone.ops[0].target.row,
      ver: gone.ops[0].ver,
    });
    const right = (await daily()).map((r) => [r.d, r.total]);
    expect(right.map(([d]) => d)).toEqual(["2026-11-01", "2026-11-03", "2026-11-04"]);

    // What an import of 0.6.1 left: the store's rows are not what the log gives.
    const at = await partitions();
    const id = (d: string) => at.get(d)?.target.partition as string;
    const table = (
      await sql("SELECT table_name FROM information_schema.tables WHERE table_name LIKE 'd\\_t%'")
    )[0].table_name;
    await s.store.write(async (tx) => {
      await tx.query(`UPDATE "${table}" SET f_f2 = 50 WHERE partition_id = $1`, [id("2026-11-01")]);
      await tx.query(`UPDATE "${table}" SET partition_id = $2 WHERE partition_id = $1`, [
        id("2026-11-03"),
        id("2026-11-02"),
      ]);
    });
    expect((await daily()).map((r) => [r.d, r.total])).not.toEqual(right);

    const op = await settle(["2026-11-01", "2026-11-02", "2026-11-03"]);
    const after = await daily();
    expect(after.map((r) => [r.d, r.total])).toEqual(right);
    // The rows settled have the operation's version; the one it did not touch keeps its own.
    expect(after.map((r) => String(r.ver).includes(String(op)))).toEqual([true, true, false]);
    const r = await reconcileLog({ live: s.store, scratch: scratch.store });
    expect(r.mismatches).toEqual([]);
    expect(r.mismatches_total).toBe(0);
  },
  T,
);

it("stops on an event that lists no row and is followed by no derived write", async () => {
  await expect(settle([])).rejects.toThrow("it settles nothing");
});

it(
  "the check finds a value wrong, a row too many, a row missing, and nothing else",
  async () => {
    const wrong = () =>
      s.store.read(async (tx) => {
        const slot = (await tx.query<{ id: string }>("SELECT id FROM slots")).rows[0]?.id as string;
        const now = (await slotVersions(tx, slot)).at(-1);
        return (await wrongPartitions(tx, now?.compiled as never)).wrong;
      });
    const insert = (date: string, km?: number) =>
      w({ intent: "insert", table: "runs", set: { date, ...(km === undefined ? {} : { km }) } });
    await insert("2026-11-01", 5);
    const gone = await insert("2026-11-02", 7);
    await insert("2026-11-03", 9);
    await insert("2026-11-04", 11);
    // A day whose total is null: a stored row with nothing outside its key.
    await insert("2026-11-05");
    await w({
      intent: "revoke",
      table: "runs",
      row: gone.ops[0].target.row,
      ver: gone.ops[0].ver,
    });
    expect(await wrong()).toEqual([]);

    const at = await partitions();
    const id = (d: string) => at.get(d)?.target.partition as string;
    const table = (
      await sql("SELECT table_name FROM information_schema.tables WHERE table_name LIKE 'd\\_t%'")
    )[0].table_name;
    const cols = (
      await sql("SELECT column_name FROM information_schema.columns WHERE table_name = $1", [table])
    ).map((c) => c.column_name as string);
    await s.store.write(async (tx) => {
      await tx.query(`UPDATE "${table}" SET f_f2 = 50 WHERE partition_id = $1`, [id("2026-11-01")]);
      // The row of 11-03 becomes one of 11-02, the day that has none: one too many, one missing.
      await tx.query(
        `INSERT INTO "${table}" SELECT ${cols
          .map((c) =>
            c === "partition_id" ? "$2" : c === "f_f1" ? "'2026-11-02'::date" : `"${c}"`,
          )
          .join(", ")} FROM "${table}" WHERE partition_id = $1`,
        [id("2026-11-03"), id("2026-11-02")],
      );
      await tx.query(`DELETE FROM "${table}" WHERE partition_id = $1`, [id("2026-11-03")]);
    });
    const found = (await wrong()).map((x) => [x.groupKey[0], x.kind, x.partition]);
    expect(found.sort()).toEqual([
      ["2026-11-01", "value", id("2026-11-01")],
      ["2026-11-02", "extra", id("2026-11-02")],
      ["2026-11-03", "missing", id("2026-11-03")],
    ]);
    const { values } = (await logVerify(s.store, ctx())) as Any;
    expect(values.wrong_total).toBe(3);
    expect(values.wrong).toEqual(
      expect.arrayContaining([
        { slot: "ledger", table: "daily", partition: id("2026-11-01"), fields: ["total"] },
        { slot: "ledger", table: "daily", partition: id("2026-11-02") },
        { slot: "ledger", table: "daily", partition: id("2026-11-03") },
      ]),
    );
    // `values.repair` shows each with its values and writes nothing; confirmed, it puts them right.
    const end = async () => Number((await sql("SELECT max(seq) AS n FROM log_events"))[0].n);
    const tail = await end();
    const shown = await repairValues(s.store, ctx());
    expect(await end()).toBe(tail);
    expect(shown.repaired).toBeUndefined();
    const by = new Map(shown.wrong.map((x) => [x.group?.["d"], x]));
    expect(by.size).toBe(3);
    expect(by.get("2026-11-01")).toEqual({
      slot: "ledger",
      table: "daily",
      partition: id("2026-11-01"),
      group: { d: "2026-11-01" },
      values: [{ field: "total", before: "50", after: "5" }],
    });
    expect(by.get("2026-11-02")).toMatchObject({ whole: "extra" });
    expect(by.get("2026-11-03")).toMatchObject({ whole: "missing" });
    const confirm = shown.confirm as string;
    // The values changed since they were shown: nothing is written.
    const total = async (n: number) =>
      s.store.write(async (tx) => {
        await tx.query(`UPDATE "${table}" SET f_f2 = $2 WHERE partition_id = $1`, [
          id("2026-11-01"),
          n,
        ]);
      });
    await total(51);
    await expect(repairValues(s.store, ctx(), { confirm })).rejects.toMatchObject({
      code: "confirmation_mismatch",
    });
    expect(await end()).toBe(tail);
    await total(50);
    const done = await repairValues(s.store, ctx(), { confirm });
    expect(done.repaired).toEqual([{ slot: "ledger", op: tail + 1 }]);
    expect(await wrong()).toEqual([]);
    expect(await repairValues(s.store, ctx())).toEqual({ wrong: [] });
    await scratch.reset();
    const r = await reconcileLog({ live: s.store, scratch: scratch.store });
    expect(r.mismatches).toEqual([]);
    // A null stored where the rule gives a value is a value wrong, not a row missing.
    await s.store.write(async (tx) => {
      await tx.query(`UPDATE "${table}" SET f_f2 = NULL WHERE partition_id = $1`, [
        id("2026-11-04"),
      ]);
    });
    expect((await wrong()).map((x) => [x.groupKey[0], x.kind])).toEqual([["2026-11-04", "value"]]);
  },
  T,
);
