// A whole slot's deletion against an oracle that does not use it (09-event-format «整个 slot 的删除»;
// 02-architecture «物理删除后的事件», K12): two slots, S and K, written in a random interleaving
// (inserts, updates, revocations, sometimes a schema change of S), then S confirmed and executed,
// K written before and after. The oracle is the same log without any event of S, copied into an
// empty store and given to apply as it is (no skipped slots, no tombstone of S), with the numbering
// floor S left added by hand. Checked:
// - every materialized table but the two the tombstone writes (deletions, deleted_slot_ids), and
//   every business and derived table, row for row the same live and in the oracle;
// - the catalog lists no S; a slot created next gets the same table numbers in both, above S's;
// - the log replayed from an empty store gives the live state (log.reconcile).
// Fictional IDs and data.

import {
  appendOperation,
  applyEvents,
  catalog,
  createOpsContext,
  createTenant,
  eventsOf,
  KERNEL_TABLES,
  type NewEvent,
  readEvents,
  readTail,
  reconcileLog,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { propRuns } from "@fluxvita/saveslot-reference/testing";
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 600_000;
const RUNS = propRuns(10);
const SEED = process.env["PROP_SEED"] === undefined ? undefined : Number(process.env["PROP_SEED"]);
const TENANT = `tn_${"8".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const DEL = `pi_${"A".repeat(16)}`;
// biome-ignore lint/suspicious/noExplicitAny: receipts read loosely in a test
type Any = any;

const table = (name: string) => ({
  name,
  kind: "base",
  description: `the ${name}`,
  time: { type: "none" },
  fields: [{ name: "what", type: "text", required: true, description: "what it was" }],
});
const doc = (slot: string, base: number | null, ...tables: string[]) => ({
  slot,
  base_version: base,
  timezone: "Asia/Shanghai",
  tables: tables.map(table),
});

let live: ReusableStore;
let oracle: ReusableStore;
let replay: ReusableStore;
let minute = 0;
const now = () => {
  minute++;
  return `2026-11-05T${String(3 + Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}:00.000Z`;
};
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: null,
    visibility: { kind: "all" } as never,
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: now(),
    confirmation: null,
  });

beforeAll(async () => {
  live = await openReusable("saveslot-slot-deletion-prop-live-");
  oracle = await openReusable("saveslot-slot-deletion-prop-oracle-");
  replay = await openReusable("saveslot-slot-deletion-prop-replay-");
}, T);
afterAll(async () => {
  await live?.close();
  await oracle?.close();
  await replay?.close();
}, T);

type Step = {
  readonly slot: "S" | "K";
  readonly kind: "insert" | "update" | "revoke";
  readonly n: number;
};
const step: fc.Arbitrary<Step> = fc.record({
  slot: fc.constantFrom("S" as const, "K" as const),
  kind: fc.constantFrom("insert" as const, "update" as const, "revoke" as const),
  n: fc.nat(1000),
});
const scenario = fc.record({
  steps: fc.array(step, { minLength: 1, maxLength: 12 }),
  /** Where S's schema changes (a table added), if it does. */
  change: fc.option(fc.nat(12), { nil: undefined }),
  /** K's writes in S's grace period and after its tombstone. */
  grace: fc.nat(2),
  after: fc.nat(2),
});

const rowsOf = async <R>(st: ReusableStore, sql: string, params: unknown[] = []) =>
  st.store.read(async (tx) => (await tx.query<R>(sql, params as never)).rows);

/** The materialized tables compared, and every business and derived table, row for row. */
async function state(st: ReusableStore): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {};
  const kernel = KERNEL_TABLES.filter(
    (t) =>
      t.class === "materialized" &&
      t.reconciled !== undefined &&
      t.reconciled !== false &&
      !["deletions", "deleted_slot_ids"].includes(t.name),
  ).map((t) => t.name);
  const business = (
    await rowsOf<{ name: string }>(
      st,
      `SELECT tablename AS name FROM pg_tables WHERE schemaname = current_schema()
       AND (tablename LIKE 't\\_%' OR tablename LIKE 'd\\_%') ORDER BY tablename`,
    )
  ).map((x) => x.name);
  for (const name of [...kernel, ...business]) {
    const rows = await rowsOf<Record<string, unknown>>(st, `SELECT * FROM "${name}"`);
    out[name] = rows
      .map((r) => {
        const { profile: _p, samples: _s, ...rest } = r;
        return JSON.stringify(name === "catalog" ? rest : r, (_, v) =>
          typeof v === "bigint" ? String(v) : v,
        );
      })
      .sort();
  }
  return out;
}

type Scenario = typeof scenario extends fc.Arbitrary<infer X> ? X : never;

async function run(sc: Scenario) {
  await live.reset();
  await oracle.reset();
  await replay.reset();
  minute = 0;
  await createTenant(live.store, ctx());
  await schemaDraft(live.store, ctx(), { document: doc("diary", null, "notes") });
  await schemaDraft(live.store, ctx(), { document: doc("ledger", null, "spend") });
  const id = async (name: string) =>
    (await rowsOf<{ id: string }>(live, "SELECT id FROM slots WHERE name = $1", [name]))[0]
      ?.id as string;
  const S = await id("diary");
  const tables: Record<"S" | "K", string> = { S: "diary.notes", K: "ledger.spend" };
  const held: Record<"S" | "K", { row: string; ver: string }[]> = { S: [], K: [] };
  const w = (params: unknown): Promise<Any> => write(live.store, ctx(), params);
  const apply = async (slot: "S" | "K", kind: Step["kind"], n: number) => {
    const rows = held[slot];
    const pick =
      rows.length === 0 ? undefined : (rows[n % rows.length] as { row: string; ver: string });
    if (kind === "insert" || pick === undefined) {
      const r = await w({
        sv: 1,
        ops: [{ intent: "insert", table: tables[slot], set: { what: `w${n}` } }],
      });
      if (r.status === "saved") {
        rows.push({ row: r.ops[0].target.row, ver: r.ops[0].ver });
        if (slot === "S") sRows++;
      }
      return;
    }
    if (kind === "update") {
      const r = await w({
        sv: 1,
        ops: [
          {
            intent: "update",
            table: tables[slot],
            row: pick.row,
            ver: pick.ver,
            set: { what: `u${n}` },
          },
        ],
      });
      if (r.status === "saved") pick.ver = r.ops[0].ver;
      return;
    }
    const r = await w({
      sv: 1,
      ops: [{ intent: "revoke", table: tables[slot], row: pick.row, ver: pick.ver }],
    });
    if (r.status === "saved") rows.splice(rows.indexOf(pick), 1);
  };
  let changed = false;
  let sRows = 0;
  for (const [i, x] of sc.steps.entries()) {
    if (sc.change === i && !changed) {
      await schemaDraft(live.store, ctx(), { document: doc("diary", 1, "notes", "moods") });
      changed = true;
    }
    // After S's change its writes carry the version they read; a new insert reads the catalog.
    await apply(x.slot, x.kind, x.n).catch((e) => {
      if (!/sv|schema/i.test(String(e))) throw e;
    });
  }
  // The highest table number S used: its versions' compiled tables, read before they are cleared.
  const used = (
    await rowsOf<{ table_id: string }>(
      live,
      "SELECT DISTINCT table_id FROM catalog WHERE slot_id = $1",
      [S],
    )
  )
    .map((x) => x.table_id)
    .sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
  const maxTable = used.at(-1) ?? null;
  const append = (events: NewEvent[], actor = USER) =>
    live.store.write(async (tx) => {
      const op = await appendOperation(tx, { actor: actor as never, now: now() as never, events });
      await applyEvents(tx, eventsOf(op));
      return op.events[0]?.seq as number;
    });
  const next = ((await live.store.read((tx) => readTail(tx)))?.seq ?? 0) + 1;
  const t = now();
  const confirmed = await append([
    {
      type: "deletion.confirmed",
      v: 2,
      slot: S as never,
      blocks: {
        ctx: { now: t, today: t.slice(0, 10), ruleset_version: 1, policy_version: 1 },
        target: {
          deletion: DEL,
          kind: "slot",
          due_at: "2026-11-12T03:00:00.000Z",
          sources: [],
          origin: "request",
          upto: next,
        },
        positions: [],
        max_ids: { table: maxTable, rule: null },
        deletions: [],
      },
    },
  ]);
  for (let i = 0; i < sc.grace; i++) await apply("K", "insert", 500 + i);
  await append(
    [
      {
        type: "deletion.executed",
        v: 2,
        slot: S as never,
        trigger: "deletion_expiry",
        blocks: {
          target: { deletion: DEL, reason: "expiry", upto: confirmed },
          positions: [],
          confirmed: { seq: confirmed, due_at: "2026-11-12T03:00:00.000Z" },
          max_ids: { table: maxTable, rule: null },
        },
      },
    ],
    "system",
  );
  for (let i = 0; i < sc.after; i++) await apply("K", "update", 700 + i);

  // The oracle: the log without S's events, into an empty store, applied as it is; the floor.
  const logRows = await live.store.read(async (tx) => ({
    events: (
      await tx.query<Record<string, unknown>>(
        "SELECT * FROM events WHERE slot IS DISTINCT FROM $1 ORDER BY seq",
        [S],
      )
    ).rows,
    content: (
      await tx.query<Record<string, unknown>>(
        `SELECT c.* FROM content c JOIN events e ON e.seq = c.seq WHERE e.slot IS DISTINCT FROM $1`,
        [S],
      )
    ).rows,
  }));
  await oracle.store.write(async (tx) => {
    for (const [name, rows] of [
      ["events", logRows.events],
      ["content", logRows.content],
    ] as const)
      for (const r of rows) {
        const cols = Object.keys(r);
        await tx.query(
          `INSERT INTO ${name} (${cols.map((c) => `"${c}"`).join(", ")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")})`,
          Object.values(r) as never,
        );
      }
    const tail = (await readTail(tx))?.seq ?? 0;
    await applyEvents(tx, await readEvents(tx, 1 as never, tail as never));
    await tx.query(
      "INSERT INTO deleted_slot_ids (slot_id, max_table, max_rule) VALUES ($1, $2, NULL)",
      [S, maxTable],
    );
  });

  expect(await state(live)).toEqual(await state(oracle));
  expect(JSON.stringify(await catalog(live.store, ctx(), {}))).not.toContain(S);
  expect((await reconcileLog({ live: live.store, scratch: replay.store })).mismatches).toEqual([]);

  // A slot created next gets the same numbers on both, above every number S used.
  const garden = doc("garden", null, "plants");
  await schemaDraft(live.store, ctx(), { document: garden });
  await schemaDraft(oracle.store, ctx(), { document: garden });
  const plants = async (st: ReusableStore) =>
    (
      await rowsOf<{ table_id: string }>(
        st,
        "SELECT c.table_id FROM catalog c JOIN slots s ON s.id = c.slot_id WHERE s.name = 'garden'",
      )
    ).map((x) => x.table_id);
  if (sRows > 0) withData++;
  samples++;
  const got = await plants(live);
  expect(got).toEqual(await plants(oracle));
  if (maxTable !== null)
    expect(Number(got[0]?.slice(1))).toBeGreaterThan(Number(maxTable.slice(1)));
}

let samples = 0;
let withData = 0;

describe("a whole slot's deletion against the log without the slot (oracle)", () => {
  it(
    "the other slot, every table and the numbers given next are as if the slot had never been written",
    async () => {
      const seed = SEED ?? Math.floor(Math.random() * 2 ** 31);
      console.log(`seed ${seed}`);
      await fc.assert(fc.asyncProperty(scenario, run), {
        numRuns: RUNS,
        seed,
        ...(process.env["PROP_PATH"] ? { path: process.env["PROP_PATH"], endOnFailure: true } : {}),
      });
      // Only a guard against the generator degrading as a whole: most samples delete a slot with
      // rows in it.
      expect({
        share: withData / samples >= 0.5 ? "at least 0.5" : withData / samples,
      }).toEqual({ share: "at least 0.5" });
    },
    T,
  );
});
