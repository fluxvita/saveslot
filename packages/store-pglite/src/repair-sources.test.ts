// Rows a cancellation of an earlier release left in `base_sources`, put right when the tenant is
// opened (02-architecture §4 `openTenant`): on stores 0.4.3 and 0.5.4 wrote themselves, kept as
// their log, their source table and their version tables
// (packages/test-backend/fixtures/leftover-revoke/<release>.json.gz). Six are three deletions of one
// entity, the second write's withdrawn, in the orders that leave the rows; four of 0.5.4 are longer
// ones where the cancellation does not name the entity in its results, or left the version table
// apart too: a cell naming the revoke, one closed and opened again for it, a gap cut in two by it.
// Four more of 0.5.4: the leftover beside a stretch left without a value, or the only item the
// entity has a stretch from; and, after it was left, a field added to the table, which leaves the
// rows without cells of that field and the version table of before the switch wrong as well.
// Fictional names.

import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import {
  type AnchorStore,
  applyEvents,
  cancelDeletion,
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  previewDeletion,
  query,
  readEvents,
  readTail,
  reconcileLog,
  repairSources,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { insertRows } from "./testing/copy-log.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

// biome-ignore lint/suspicious/noExplicitAny: rows and results read as JSON
type Any = any;
const T = 300_000;
const TENANT = `tn_${"4".repeat(26)}`;
const SAMPLES = join(import.meta.dirname, "../../test-backend/fixtures/leftover-revoke");
interface Sample {
  readonly name: string;
  readonly table: string;
  /** The deletions still pending, by the write they delete. */
  readonly deletions: Readonly<Record<string, string>>;
  readonly tables: Readonly<Record<string, readonly Record<string, unknown>[]>>;
}
const samples = readdirSync(SAMPLES)
  .filter((f) => f.endsWith(".json.gz"))
  .flatMap((f) =>
    (JSON.parse(gunzipSync(readFileSync(join(SAMPLES, f))).toString()) as Sample[]).map(
      (x) => [`${f.replace(".json.gz", "")}, ${x.name}`, x] as const,
    ),
  );

let s: ReusableStore;
let scratch: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let second = 0;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: `u_${"1".repeat(26)}`,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: new Date(Date.parse("2026-11-12T09:00:00.000Z") + ++second * 1000).toISOString(),
    confirmation: null,
  });
beforeAll(async () => {
  s = await openReusable("saveslot-repair-");
  scratch = await openReusable("saveslot-repair-scratch-");
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
}, T);
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "saveslot-repair-anchor-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const rowsOf = async (sql: string, p: readonly unknown[] = []): Promise<Any[]> => [
  ...(await s.store.read((tx) => tx.query(sql, p as never))).rows,
];

/** A row's hashes as bytes again: the samples have them as PostgreSQL's JSON writes them. */
const bytes = (r: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(r).map(([k, v]) => [
      k,
      typeof v === "string" && /^\\x([0-9a-f]{2})*$/.test(v) ? Buffer.from(v.slice(2), "hex") : v,
    ]),
  );

/** The store as the release left it: its log, and its own rows where they are not a replay's. */
async function load(x: Sample) {
  await s.reset();
  const { log_events, log_content, ...left } = x.tables;
  await s.store.write(async (tx) => {
    await insertRows(tx, "log_events", (log_events ?? []).map(bytes));
    await insertRows(tx, "log_content", (log_content ?? []).map(bytes));
    const end = Number((log_events ?? []).at(-1)?.["seq"]);
    await applyEvents(tx, await readEvents(tx, 1 as never, end as never));
    for (const [t, rows] of Object.entries(left)) {
      await tx.query(`DELETE FROM ${t}`);
      // Without the column the step to format 9 drops (kernel upgrade/format-9.ts).
      await insertRows(
        tx,
        t,
        rows.map(({ corroboration_ends: _, ...r }) => r),
      );
    }
  });
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
}
const mismatches = async () => {
  await scratch.reset();
  return (await reconcileLog({ live: s.store, scratch: scratch.store })).mismatches;
};
const read = async (table: string) =>
  (
    (await query(s.store, ctx(), {
      table,
      valid_during: ["2024-01-01", null],
    } as never)) as Any
  ).rows;
/** The one entity written to: read or not, its items are in the source table. */
const entity = async () => (await rowsOf("SELECT DISTINCT row_id FROM base_sources"))[0].row_id;
async function carryOut(x: Sample) {
  for (const id of Object.values(x.deletions))
    await executeDeletion(s.store, anchor, { tenant: TENANT as never, id, now: ctx().now });
}
async function writeTo(table: string, target: Record<string, unknown> = {}): Promise<Any> {
  return write(s.store, ctx(), {
    sv: Number((await rowsOf("SELECT max(sv) AS sv FROM schema_versions"))[0].sv),
    evidence: [{ kind: "user_message", text: "a write after" }],
    idempotency_key: `after-${second}`,
    ops: [
      {
        table,
        valid_from: "2025-10-10",
        set: { x: "z" },
        ...(target["intent"] === "insert"
          ? {}
          : { entity: await entity(), intent: "update", acknowledge: ["overwrite"] }),
        ...target,
      },
    ],
  } as never);
}
const sources = () => rowsOf("SELECT to_jsonb(b) AS r FROM base_sources b ORDER BY 1");

describe.each(samples)("%s", (_, x) => {
  it(
    "put right on opening: the deletions carried out after, the row takes writes, or one gone is recorded again",
    async () => {
      await load(x);
      expect((await mismatches()).length).toBeGreaterThan(0);
      const before = await read(x.table);
      const end = await s.store.read(readTail);
      const { repaired, failed } = await repairSources(s.store);
      expect({ repaired, failed }).toEqual({ repaired: [await entity()], failed: [] });
      expect(await mismatches()).toEqual([]);
      expect(await read(x.table)).toEqual(before);
      expect(await s.store.read(readTail)).toEqual(end);
      const once = await sources();
      expect(await repairSources(s.store)).toEqual({ repaired: [], failed: [] });
      expect(await sources()).toEqual(once);
      await carryOut(x);
      expect(await mismatches()).toEqual([]);
      if (!x.name.startsWith("nothing but the leftover")) {
        await writeTo(x.table);
        return;
      }
      // The write that created it deleted and carried out too, none of its values left: it is gone, on
      // a store built from its log alone as well, and its ID does not bring it back. Recorded again by
      // an insert, it is a new entity, read and written to as any (03-deletion «Writes after the
      // deletion is carried out»).
      const old = await entity();
      await expect(writeTo(x.table)).rejects.toMatchObject({
        code: "not_found",
        detail: { reason: "entity" },
      });
      expect(await read(x.table)).toEqual([]);
      const again = (await writeTo(x.table, { intent: "insert" })).ops[0];
      expect(again.target.entity).not.toBe(old);
      await writeTo(x.table, {
        entity: again.target.entity,
        ver: again.ver,
        valid_from: "2025-11-10",
        set: { x: "w" },
      });
      const now = JSON.stringify(await read(x.table));
      expect(now).toContain(again.target.entity);
      expect([now.includes('"z"'), now.includes('"w"'), now.includes(old)]).toEqual([
        true,
        true,
        false,
      ]);
      expect(await mismatches()).toEqual([]);
    },
    T,
  );
});

describe("one of them", () => {
  const x = samples[0]?.[1] as Sample;

  it(
    "its deletions carried out already: refused, and written to once put right",
    async () => {
      await load(x);
      await carryOut(x);
      await expect(writeTo(x.table)).rejects.toMatchObject({
        detail: { reason: "not_implemented", kind: "executed_deletion_on_row" },
      });
      expect((await repairSources(s.store)).repaired).toHaveLength(1);
      await writeTo(x.table);
      expect(await mismatches()).toEqual([]);
    },
    T,
  );

  it(
    "opened by two at once: put right once",
    async () => {
      await load(x);
      const both = await Promise.all([repairSources(s.store), repairSources(s.store)]);
      expect(both.flatMap((r) => r.failed)).toEqual([]);
      expect(both.flatMap((r) => r.repaired)).toHaveLength(1);
      expect(await mismatches()).toEqual([]);
    },
    T,
  );

  it.each([
    ["the write first", true],
    ["the opening first", false],
  ])(
    "a write to it at the same time, %s: the write or its refusal, and the row put right",
    async (_, writeFirst) => {
      await load(x);
      // A write that comes first is refused as on the row before it is put right
      // (`pending_deletion_target`); on PostgreSQL its reads go through the read-only connections,
      // so it can be the one that comes first.
      const wrote = () =>
        writeTo(x.table).catch((e) =>
          expect(["not_implemented", "pending_deletion_target"]).toContain(e.detail.reason),
        );
      const put = () => repairSources(s.store);
      const both = writeFirst ? [wrote(), put()] : [put(), wrote()];
      expect(await both[writeFirst ? 1 : 0]).toMatchObject({ failed: [] });
      await Promise.all(both);
      expect(await mismatches()).toEqual([]);
      await writeTo(x.table);
    },
    T,
  );

  it(
    "an item missing besides: left as it is and reported",
    async () => {
      await load(x);
      await s.store.write((tx) =>
        tx.query("DELETE FROM base_sources WHERE field_id <> 'existence'"),
      );
      const left = await sources();
      const r = await repairSources(s.store);
      expect({ repaired: r.repaired, failed: r.failed.length }).toEqual({
        repaired: [],
        failed: 1,
      });
      expect(await sources()).toEqual(left);
    },
    T,
  );

  it(
    "a value would be read again without the leftover: left as it is and reported",
    async () => {
      const beside = samples.find(([, y]) => y.name === "beside a stretch without a value");
      const y = beside?.[1] as Sample;
      await load(y);
      const had = await read(y.table);
      expect(had).toHaveLength(1);
      // The leftover made to reach over the stretch with the value, in every table alike.
      await s.store.write(async (tx) => {
        await tx.query("UPDATE base_sources SET valid_to = NULL WHERE field_id = 'existence'");
        await tx.query(
          `DELETE FROM t_t2_v1__ver WHERE rec_to IS NULL AND field_id <> 'existence'
             AND valid_from = $1`,
          [had[0].valid_from],
        );
        await tx.query(
          "UPDATE t_t2_v1__ver SET valid_to = NULL WHERE rec_to IS NULL AND field_id = 'existence'",
        );
        await tx.query("DELETE FROM t_t2_v1");
      });
      const all = async () => [
        await sources(),
        await rowsOf("SELECT to_jsonb(v) AS r FROM t_t2_v1__ver v ORDER BY 1"),
        await read(y.table),
      ];
      const left = await all();
      expect(left[2]).toEqual([]);
      expect(await repairSources(s.store)).toEqual({
        repaired: [],
        failed: [{ id: await entity() }],
      });
      expect(await all()).toEqual(left);
    },
    T,
  );

  // The cells stay where they are and none has to be opened: only comparing the values finds it.
  it(
    "a field written after the leftover, another would get its value back: left as it is and reported",
    async () => {
      await s.reset();
      anchor = openFileAnchorStore(join(dir, "anchor.json"));
      await createTenant(s.store, ctx());
      const text = (name: string) => ({ name, type: "text", description: name });
      const plan = {
        name: "plan",
        kind: "base",
        description: "a plan",
        time: { type: "state", granularity: "date" },
        fields: [text("x"), text("y")],
      };
      await schemaDraft(s.store, ctx(), {
        document: { slot: "home", base_version: null, timezone: "UTC", tables: [plan] },
      } as never);
      let id: string | undefined;
      const said = async (words: string, op: Any) => {
        const q: Any = await write(s.store, ctx(), {
          sv: 1,
          evidence: [{ kind: "user_message", text: words }],
          idempotency_key: words,
          ops: [
            { table: "plan", ...(id ? { entity: id, acknowledge: ["overwrite"] } : {}), ...op },
          ],
        } as never);
        id ??= q.ops[0].target.entity;
        const found = await rowsOf(
          `SELECT so.source_id AS id FROM sources so
             JOIN log_content c ON c.seq = so.seq AND c.path = 'text' WHERE c.body LIKE $1`,
          [`%${words}%`],
        );
        return found[0].id as string;
      };
      const remove = async (source: string) => {
        const { binding } = await previewDeletion(s.store, { sources: [source] } as never);
        const q = await confirmDeletion(s.store, anchor, ctx(), {
          binding,
          handle: `dc_${second}`,
        } as never);
        return (q as Any).deletion.id as string;
      };
      const from = { valid_from: "2025-01-04" };
      await said("both fields", { intent: "insert", ...from, set: { x: "a", y: "b" } });
      const revoke = await said("taken back", { intent: "revoke", ...from });
      const one = await said("one field again", { intent: "update", ...from, set: { x: "c" } });
      const cancelled = await remove(one);
      await cancelDeletion(s.store, anchor, ctx(), {
        id: cancelled,
        request: { content: JSON.stringify({ id: cancelled, decision: "cancel" }) },
      } as never);
      const tables = (
        await rowsOf(`SELECT tablename AS t FROM pg_tables
          WHERE schemaname = 'public' AND (tablename = 'base_sources' OR tablename ~ '^t_')`)
      ).map((r) => r.t as string);
      const all = async () => {
        const out: Record<string, Any[]> = {};
        for (const t of tables)
          out[t] = (await rowsOf(`SELECT to_jsonb(q) AS r FROM ${t} q ORDER BY 1`)).map((q) => q.r);
        return out;
      };
      const values = async () => (await read("plan")).map((q: Any) => q.values);
      const had = await all();
      expect(await values()).toEqual([{ x: "c", y: null }]);
      await remove(revoke);
      expect(await values()).toEqual([{ x: "c", y: "b" }]);
      // The tables as if that deletion had left the revoke in them.
      await s.store.write(async (tx) => {
        for (const [t, rows] of Object.entries(had)) {
          await tx.query(`DELETE FROM ${t}`);
          await insertRows(tx, t, rows);
        }
      });
      expect(await repairSources(s.store)).toEqual({ repaired: [], failed: [{ id }] });
      expect(await all()).toEqual(had);
      expect(await values()).toEqual([{ x: "c", y: null }]);
    },
    T,
  );

  it(
    "nothing left on the row: no write transaction",
    async () => {
      await load(x);
      await repairSources(s.store);
      const store = Object.create(s.store, {
        write: {
          value: () => {
            throw new Error("a write transaction");
          },
        },
      });
      expect(await repairSources(store)).toEqual({ repaired: [], failed: [] });
    },
    T,
  );
});
