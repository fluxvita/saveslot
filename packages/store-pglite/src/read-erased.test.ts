// Reads after a deletion is executed (data-model 03-deletion «删除执行时的版本表»; 04-contract
// «`history`»): a row inside a stretch of record time an executed deletion erased is not listed when
// read at a moment in it, and the result is marked `partially_deleted`.
//
// The executed state is made here by the step 3 rules of the decision record on the version table
// after erasure, applied to the version table by hand (`erase`), and the stretch recorded in
// `erased_stretches`: what the tombstone's apply leaves; and, in the last group, by a deletion
// confirmed and carried out (`executeDeletion`), its tombstone applied. Fictional IDs and data.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  history,
  pending,
  previewDeletion,
  query,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"8".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
// biome-ignore lint/suspicious/noExplicitAny: results read loosely in a test
type Any = any;

const doc = {
  slot: "diary",
  base_version: null,
  timezone: "Asia/Shanghai",
  tables: [
    {
      name: "notes",
      kind: "base",
      description: "notes",
      time: { type: "none" },
      fields: [{ name: "what", type: "text", required: true, description: "what" }],
    },
    {
      name: "topics",
      kind: "base",
      description: "a topic over time",
      time: { type: "state", granularity: "date" },
      fields: [{ name: "name", type: "text", required: true, description: "its name" }],
    },
    {
      name: "items",
      kind: "base",
      description: "an item of a topic",
      time: { type: "none" },
      fields: [
        { name: "what", type: "text", required: true, description: "what" },
        {
          name: "topic",
          type: "ref",
          description: "its topic",
          ref: { table: "topics", target: "entity" },
        },
      ],
    },
  ],
};

let s: ReusableStore;
let minute = 0;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: null,
    visibility: { kind: "all" } as never,
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-11-05T03:${String(++minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });

beforeAll(async () => {
  s = await openReusable("saveslot-read-erased-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), { document: structuredClone(doc) });
}, T);

const w = (params: unknown): Promise<Any> =>
  write(s.store, ctx(), { sv: 1, ...(params as object) });
const h = (params: unknown): Promise<Any> => history(s.store, ctx(), params);
const rows = <R>(sql: string, params: unknown[] = []) =>
  s.store.read(async (tx) => (await tx.query<R>(sql, params as never)).rows);
const tableId = async (name: string) =>
  (
    await rows<{ id: string }>(
      "SELECT DISTINCT table_id AS id FROM catalog WHERE structure::jsonb ->> 'name' = $1",
      [name],
    )
  )[0]?.id as string;
const opOf = (r: Any) => Number(String(r.ops[0].ver).slice(1).split(".")[0]);

/**
 * The stretch [o, c) of a row's record time erased as the tombstone's apply does (the decision
 * record's step 3), on every physical version table of the table, and recorded.
 */
async function erase(table: string, row: string, o: number, c: number): Promise<void> {
  await s.store.write(async (tx) => {
    const vers = (
      await tx.query<{ t: string }>(
        `SELECT tablename AS t FROM pg_tables WHERE schemaname = current_schema()
         AND tablename LIKE $1`,
        [`t\\_${table}\\_v%\\_\\_ver`],
      )
    ).rows.map((x) => x.t);
    for (const v of vers) {
      const cells = (
        await tx.query<Record<string, unknown>>(`SELECT * FROM "${v}" WHERE row_id = $1`, [row])
      ).rows;
      const out: Record<string, unknown>[] = [];
      for (const x of cells) {
        const from = Number(x["rec_from"]);
        const to = x["rec_to"] === null ? null : Number(x["rec_to"]);
        const alive = (at: number) => to === null || to > at;
        if (to !== null && to <= o) out.push(x);
        else if (from < o) {
          out.push({ ...x, rec_to: o });
          if (alive(c)) out.push({ ...x, rec_from: c, intent: "deletion" });
        } else if (from < c) {
          if (alive(c)) out.push({ ...x, rec_from: c, intent: "deletion" });
        } else out.push(x);
      }
      await tx.query(`DELETE FROM "${v}" WHERE row_id = $1`, [row]);
      for (const r of out) {
        const cols = Object.keys(r);
        await tx.query(
          `INSERT INTO "${v}" (${cols.map((k) => `"${k}"`).join(", ")}) VALUES (${cols
            .map((_, i) => `$${i + 1}`)
            .join(", ")})`,
          Object.values(r) as never,
        );
      }
    }
    await tx.query(
      "INSERT INTO erased_stretches (table_id, row_id, rec_from, rec_to) VALUES ($1, $2, $3, $4)",
      [table, row, o, c],
    );
  });
}

describe("as_of inside an erased stretch", () => {
  it(
    "the row is not listed at a moment in [o, c), and the result is marked; before o and from c it reads",
    async () => {
      const a = await w({ ops: [{ intent: "insert", table: "notes", set: { what: "one" } }] });
      const row = a.ops[0].target.row as string;
      const b = await w({
        ops: [{ intent: "update", table: "notes", row, ver: a.ops[0].ver, set: { what: "two" } }],
      });
      const d = await w({
        ops: [{ intent: "update", table: "notes", row, ver: b.ops[0].ver, set: { what: "three" } }],
      });
      const other = await w({ ops: [{ intent: "insert", table: "notes", set: { what: "else" } }] });
      const [o, c] = [opOf(b), opOf(other)];
      await erase(await tableId("notes"), row, o, c);

      const at = (seq: number) => h({ table: "notes", row, mode: "as_of", as_of: seq });
      const before = await at(opOf(a));
      expect(before.rows.map((r: Any) => r.values.what)).toEqual(["one"]);
      expect(before.partially_deleted).toBeUndefined();
      for (const x of [o, opOf(d), c - 1]) {
        const inside = await at(x);
        expect({ x, rows: inside.rows, mark: inside.partially_deleted }).toEqual({
          x,
          rows: [],
          mark: true,
        });
      }
      const after = await at(c);
      expect(after.rows.map((r: Any) => r.values.what)).toEqual(["three"]);
      expect(after.partially_deleted).toBeUndefined();
      // The other row is read as before at any moment.
      const elsewhere = await h({
        table: "notes",
        row: other.ops[0].target.row,
        mode: "as_of",
        as_of: c,
      });
      expect(elsewhere.rows.map((r: Any) => r.values.what)).toEqual(["else"]);
    },
    T,
  );
});

describe("a ref target inside an erased stretch, read at a moment in it", () => {
  it(
    "is not revoked then: no dangling_ref; the referencing row is partially deleted, its target given no summary",
    async () => {
      const t1 = await w({
        ops: [
          { intent: "insert", table: "topics", valid_from: "2026-11-01", set: { name: "garden" } },
        ],
      });
      const topic = t1.ops[0].target.entity as string;
      const i = await w({
        ops: [{ intent: "insert", table: "items", set: { what: "seeds", topic } }],
      });
      const item = i.ops[0].target.row as string;
      const t3 = await w({
        ops: [
          {
            intent: "update",
            table: "topics",
            entity: topic,
            ver: t1.ops[0].ver,
            valid_from: "2026-11-01",
            set: { name: "yard" },
          },
        ],
      });
      const x = await w({ ops: [{ intent: "insert", table: "notes", set: { what: "x" } }] });
      const later = await w({ ops: [{ intent: "insert", table: "notes", set: { what: "y" } }] });
      const [o, at, c] = [opOf(t3), opOf(x), opOf(later)];
      await erase(await tableId("topics"), topic, o, c);

      const read = await h({
        table: "items",
        row: item,
        mode: "as_of",
        as_of: at,
        detail: "detailed",
      });
      expect(read.rows).toHaveLength(1);
      const marks = read.rows[0].marks ?? {};
      expect(marks.dangling_ref).toBeUndefined();
      expect(marks.partially_deleted).toBe(true);
      // Before the stretch the row reads with no mark.
      const before = await h({ table: "items", row: item, mode: "as_of", as_of: opOf(i) });
      expect(before.rows[0].marks?.partially_deleted).toBeUndefined();
    },
    T,
  );
});

describe("an item's detail read inside an erased stretch", () => {
  it(
    "previous at its merge base and the side in effect: no value, marked; before the erasure, as written",
    async () => {
      const a = await w({ ops: [{ intent: "insert", table: "notes", set: { what: "first" } }] });
      const row = a.ops[0].target.row as string;
      await w({
        ops: [
          { intent: "update", table: "notes", row, ver: a.ops[0].ver, set: { what: "second" } },
        ],
      });
      // Against the first version, after another write: a candidate, a conflict item.
      const c = await w({
        ops: [{ intent: "update", table: "notes", row, ver: a.ops[0].ver, set: { what: "third" } }],
      });
      const id = c.ops[0].fields.what.item as string;
      const detail = (): Promise<Any> => pending(s.store, ctx(), { id }) as Promise<Any>;
      const before = await detail();
      expect(before.previous.partially_deleted).toBeUndefined();
      expect(before.effective.partially_deleted).toBeUndefined();

      const later = await w({ ops: [{ intent: "insert", table: "notes", set: { what: "else" } }] });
      await erase(await tableId("notes"), row, opOf(a), opOf(later));
      const after = await detail();
      expect(after.previous.partially_deleted).toBe(true);
      expect(after.previous.values ?? {}).toEqual({});
      expect(after.effective.partially_deleted).toBe(true);
    },
    T,
  );
});

describe("timeline of a row with an erased stretch", () => {
  it(
    "an operation in (o, c] has no before; o itself keeps its own; the result is marked on every page",
    async () => {
      const a = await w({ ops: [{ intent: "insert", table: "notes", set: { what: "one" } }] });
      const row = a.ops[0].target.row as string;
      const b = await w({
        ops: [{ intent: "update", table: "notes", row, ver: a.ops[0].ver, set: { what: "two" } }],
      });
      const d = await w({
        ops: [{ intent: "update", table: "notes", row, ver: b.ops[0].ver, set: { what: "three" } }],
      });
      const tl = (): Promise<Any> => h({ table: "notes", row, mode: "timeline" });
      const entryAt = (r: Any, op: number) =>
        r.entries.find((e: Any) => e.seq === op || e.op === op);
      const fieldOf = (e: Any) => e?.fields?.what;
      const was = await tl();
      expect(was.partially_deleted).toBeUndefined();
      const seqOf = (r: Any) => Number(r.seq ?? opOf(r));
      expect(fieldOf(entryAt(was, seqOf(d)))?.before).toBe("two");

      const later = await w({ ops: [{ intent: "insert", table: "notes", set: { what: "else" } }] });
      await erase(await tableId("notes"), row, opOf(b), opOf(later));
      const now = await tl();
      expect(now.partially_deleted).toBe(true);
      expect(fieldOf(entryAt(now, seqOf(d)))).toBeDefined();
      expect(fieldOf(entryAt(now, seqOf(d)))?.before).toBeUndefined();
      expect(fieldOf(entryAt(now, seqOf(b)))?.before).toBe("one");
      // Paged one entry at a time: every page carries the mark.
      const first = (await h({ table: "notes", row, mode: "timeline", limit: 1 })) as Any;
      expect(first.partially_deleted).toBe(true);
    },
    T,
  );
});

describe("timeline: two writes of one request on the same field, inside an erased stretch", () => {
  it(
    "the second's before, which the first write of the request would give, is not given",
    async () => {
      const a = await w({ ops: [{ intent: "insert", table: "notes", set: { what: "one" } }] });
      const row = a.ops[0].target.row as string;
      const b = await w({
        ops: [{ intent: "update", table: "notes", row, ver: a.ops[0].ver, set: { what: "two" } }],
      });
      const two = await w({
        ops: [
          { intent: "update", table: "notes", row, ver: b.ops[0].ver, set: { what: "x" } },
          { intent: "update", table: "notes", row, set: { what: "y" } },
        ],
      });
      const op = opOf(two);
      const tl = (): Promise<Any> => h({ table: "notes", row, mode: "timeline" });
      const second = (r: Any) =>
        r.entries.filter((e: Any) => (e.seq ?? 0) > 0 && e.fields?.what?.after === "y")[0];
      const was = await tl();
      expect(second(was)?.fields?.what?.before).toBe("x");
      const later = await w({ ops: [{ intent: "insert", table: "notes", set: { what: "else" } }] });
      await erase(await tableId("notes"), row, opOf(b), opOf(later));
      expect(op).toBeGreaterThan(opOf(b));
      const now = await tl();
      expect(second(now)).toBeDefined();
      expect(second(now)?.fields?.what?.before).toBeUndefined();
    },
    T,
  );
});

describe("changes across an erased stretch", () => {
  const changes = (params: Record<string, unknown>): Promise<Any> =>
    h({ mode: "changes", ...params });
  const ofRow = (r: Any, row: string) =>
    r.changes.filter((e: Any) => e.target.row === row || e.target.entity === row);

  it(
    "a row: o and c in their fixed shapes, nothing between, the result marked",
    async () => {
      const a = await w({ ops: [{ intent: "insert", table: "notes", set: { what: "one" } }] });
      const row = a.ops[0].target.row as string;
      const b = await w({
        ops: [{ intent: "update", table: "notes", row, ver: a.ops[0].ver, set: { what: "two" } }],
      });
      const d = await w({
        ops: [{ intent: "update", table: "notes", row, ver: b.ops[0].ver, set: { what: "three" } }],
      });
      const later = await w({ ops: [{ intent: "insert", table: "notes", set: { what: "else" } }] });
      const [o, c] = [opOf(b), opOf(later)];
      await erase(await tableId("notes"), row, o, c);

      const all = await changes({ table: "notes", row, since: 0 });
      expect(all.partially_deleted).toBe(true);
      expect(ofRow(all, row).map((e: Any) => Number(e.seq))).not.toContain(opOf(d));
      const atO = ofRow(all, row).find((e: Any) => Number(e.seq) === o);
      expect(atO).toMatchObject({
        intent: "deletion",
        partially_deleted: true,
        fields: { "*": { before: true } },
      });
      expect(Object.keys(atO.fields)).toEqual(["*"]);
      expect(atO.fields["*"].after).toBeUndefined();
      const atC = ofRow(all, row).find((e: Any) => Number(e.seq) === c);
      expect(atC).toMatchObject({
        intent: "deletion",
        partially_deleted: true,
        fields: { "*": { after: true }, what: { after: "three" } },
      });
      expect(atC.fields["*"].before).toBeUndefined();
      expect(atC.fields.what.before).toBeUndefined();

      // Only c in the window (the operation before c as since): its entry, no result mark.
      const onlyC = await changes({ table: "notes", row, since: c - 1, until: c });
      expect(ofRow(onlyC, row).map((e: Any) => Number(e.seq))).toEqual([c]);
      expect(onlyC.partially_deleted).toBeUndefined();
      // Inside the stretch only: no entry, the result marked.
      const inside = await changes({ table: "notes", row, since: o, until: opOf(d) });
      expect(ofRow(inside, row)).toEqual([]);
      expect(inside.partially_deleted).toBe(true);
    },
    T,
  );

  it(
    "a state entity: o's and c's star a single object, c's fields by stretch with their intervals",
    async () => {
      const t1 = await w({
        ops: [
          { intent: "insert", table: "topics", valid_from: "2026-11-01", set: { name: "garden" } },
        ],
      });
      const topic = t1.ops[0].target.entity as string;
      const t2 = await w({
        ops: [
          {
            intent: "update",
            table: "topics",
            entity: topic,
            ver: t1.ops[0].ver,
            valid_from: "2026-11-05",
            set: { name: "yard" },
          },
        ],
      });
      const later = await w({ ops: [{ intent: "insert", table: "notes", set: { what: "x" } }] });
      const [o, c] = [opOf(t2), opOf(later)];
      await erase(await tableId("topics"), topic, o, c);
      const all = await changes({ table: "topics", entity: topic, since: 0 });
      expect(all.partially_deleted).toBe(true);
      const atO = ofRow(all, topic).find((e: Any) => Number(e.seq) === o);
      expect(atO.fields["*"]).toEqual({ before: true });
      const atC = ofRow(all, topic).find((e: Any) => Number(e.seq) === c);
      expect(atC.fields["*"]).toEqual({ after: true });
      expect(Array.isArray(atC.fields.name)).toBe(true);
      expect(atC.fields.name.map((x: Any) => x.after)).toEqual(["garden", "yard"]);
      for (const x of atC.fields.name) {
        expect(x.before).toBeUndefined();
        expect(x.valid).toBeDefined();
      }
    },
    T,
  );
});

describe("reads after a deletion carried out by its tombstone", () => {
  it(
    "as_of, changes and the query of a row whose correction was deleted and executed: the stretch the tombstone recorded, read as above",
    async () => {
      const dir = mkdtempSync(join(tmpdir(), "saveslot-read-erased-anchor-"));
      try {
        const anchor = openFileAnchorStore(join(dir, "anchor.json"));
        const said = (text: string) => [{ kind: "user_message", text }];
        const a = await w({
          evidence: said("the first note says one"),
          ops: [{ intent: "insert", table: "notes", set: { what: "one" } }],
        });
        const row = a.ops[0].target.row as string;
        const b = await w({
          evidence: said("no, it says two"),
          ops: [{ intent: "correct", table: "notes", row, set: { what: "two" } }],
        });
        const other = await w({
          evidence: said("another note"),
          ops: [{ intent: "insert", table: "notes", set: { what: "else" } }],
        });
        const [source] = (
          await rows<{ source_id: string }>(
            `SELECT s.source_id FROM sources s JOIN content c ON c.seq = s.seq
             WHERE c.path = 'text' AND position('no, it says two' in c.body) > 0`,
          )
        ).map((x) => x.source_id);
        const { binding } = await previewDeletion(s.store, { sources: [source as string] });
        const d = (await confirmDeletion(s.store, anchor, ctx(), {
          binding,
          handle: "dc_read_erased",
        })) as Any;
        await executeDeletion(s.store, anchor, {
          tenant: TENANT as never,
          id: d.deletion.id,
          now: "2026-11-05T04:00:00.000Z",
        } as never);
        const [o, c] = [opOf(b), Number(d.seq)];
        expect(
          await rows("SELECT row_id, rec_from::int AS o, rec_to::int AS c FROM erased_stretches"),
        ).toEqual([{ row_id: row, o, c }]);

        const at = (seq: number) => h({ table: "notes", row, mode: "as_of", as_of: seq });
        expect((await at(opOf(a))).rows.map((r: Any) => r.values.what)).toEqual(["one"]);
        for (const x of [o, opOf(other), c - 1]) {
          const inside = await at(x);
          expect({ x, rows: inside.rows, mark: inside.partially_deleted }).toEqual({
            x,
            rows: [],
            mark: true,
          });
        }
        const after = await at(c);
        expect(after.rows.map((r: Any) => r.values.what)).toEqual(["one"]);
        expect(after.partially_deleted).toBeUndefined();

        const all = await h({ table: "notes", row, mode: "changes", since: 0 });
        expect(all.partially_deleted).toBe(true);
        const seqs = all.changes
          .filter((e: Any) => e.target.row === row)
          .map((e: Any) => Number(e.seq));
        expect(seqs).toContain(o);
        expect(seqs).toContain(c);
        expect(JSON.stringify(all)).not.toContain('"two"');
        const now = (await query(s.store, ctx(), { table: "notes" })).rows as Any[];
        expect(now.map((r) => r.values.what).sort()).toEqual(["else", "one"]);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    T,
  );
});

describe("found in the author's review", () => {
  const changes = (params: Record<string, unknown>): Promise<Any> =>
    h({ mode: "changes", ...params });
  const ofRow = (r: Any, row: string) => r.changes.filter((e: Any) => e.target.row === row);

  it(
    "a later page of query, read at its first page's moment, leaves out a row inside an erased stretch and marks the result",
    async () => {
      const a = await w({ ops: [{ intent: "insert", table: "notes", set: { what: "a" } }] });
      const b = await w({ ops: [{ intent: "insert", table: "notes", set: { what: "b" } }] });
      const q = (params: Record<string, unknown>): Promise<Any> =>
        query(s.store, ctx(), { table: "notes", order: [{ field: "what" }], ...params } as never);
      const first = await q({ limit: 1 });
      expect(first.rows.map((r: Any) => r.values.what)).toEqual(["a"]);
      expect(first.partially_deleted).toBeUndefined();
      const later = await w({ ops: [{ intent: "insert", table: "notes", set: { what: "c" } }] });
      await erase(await tableId("notes"), b.ops[0].target.row, opOf(b), opOf(later));
      const second = await q({ limit: 1, position: first.next_position });
      expect(second.rows).toEqual([]);
      expect(second.partially_deleted).toBe(true);
      // Read now, nothing is inside a stretch: no mark.
      const fresh = await q({});
      expect(fresh.partially_deleted).toBeUndefined();
      expect(opOf(a)).toBeLessThan(opOf(b));
    },
    T,
  );

  it(
    "a later page of query, read at its first page's moment: a row whose ref target is inside an erased stretch then is marked, not dangling",
    async () => {
      const t1 = await w({
        ops: [
          { intent: "insert", table: "topics", valid_from: "2026-11-01", set: { name: "garden" } },
        ],
      });
      const topic = t1.ops[0].target.entity as string;
      await w({ ops: [{ intent: "insert", table: "items", set: { what: "a", topic } }] });
      await w({ ops: [{ intent: "insert", table: "items", set: { what: "b", topic } }] });
      const q = (params: Record<string, unknown>): Promise<Any> =>
        query(s.store, ctx(), { table: "items", order: [{ field: "what" }], ...params } as never);
      const first = await q({ limit: 1 });
      expect(first.rows.map((r: Any) => r.values.what)).toEqual(["a"]);
      expect(first.rows[0].marks?.partially_deleted).toBeUndefined();
      const later = await w({ ops: [{ intent: "insert", table: "notes", set: { what: "y" } }] });
      // The topic has no cell over the first page's moment.
      await erase(await tableId("topics"), topic, opOf(t1), opOf(later));
      const second = await q({ limit: 1, position: first.next_position });
      expect(second.rows.map((r: Any) => r.values.what)).toEqual(["b"]);
      expect(second.rows[0].marks?.dangling_ref).toBeUndefined();
      expect(second.rows[0].marks?.partially_deleted).toBe(true);
      // The same page in detail: the target gets no summary, and the row is marked.
      const detailed = await q({ limit: 1, position: first.next_position, detail: "detailed" });
      expect(detailed.rows[0].marks?.partially_deleted).toBe(true);
      expect(detailed.rows[0].fields?.topic?.ref).toBeUndefined();
      // Read now, the topic reads: no mark.
      const fresh = await q({});
      expect(fresh.rows.map((r: Any) => r.marks?.partially_deleted)).toEqual([
        undefined,
        undefined,
      ]);
    },
    T,
  );

  it(
    "a ref target out of the caller's range, inside an erased stretch then: no mark on the referencing row",
    async () => {
      const t1 = await w({
        ops: [
          { intent: "insert", table: "topics", valid_from: "2026-11-01", set: { name: "garden" } },
        ],
      });
      const topic = t1.ops[0].target.entity as string;
      const i = await w({
        ops: [{ intent: "insert", table: "items", set: { what: "seeds", topic } }],
      });
      const x = await w({ ops: [{ intent: "insert", table: "notes", set: { what: "x" } }] });
      const later = await w({ ops: [{ intent: "insert", table: "notes", set: { what: "y" } }] });
      await erase(await tableId("topics"), topic, opOf(t1), opOf(later));
      const [slot] = await rows<{ id: string }>("SELECT id FROM slots WHERE name = 'diary'");
      const scoped = {
        ...ctx(),
        visibility: {
          kind: "scoped",
          slots: [{ slot: slot?.id, tables: [{ table: await tableId("items") }] }],
        },
      };
      const read: Any = await history(s.store, scoped as never, {
        table: "items",
        row: i.ops[0].target.row,
        mode: "as_of",
        as_of: opOf(x),
      });
      expect(read.rows).toHaveLength(1);
      expect(read.rows[0].marks?.partially_deleted).toBeUndefined();
      expect(read.partially_deleted).toBeUndefined();
      // In range, the same read marks it.
      const all = await h({
        table: "items",
        row: i.ops[0].target.row,
        mode: "as_of",
        as_of: opOf(x),
      });
      expect(all.rows[0].marks?.partially_deleted).toBe(true);
    },
    T,
  );

  it(
    "changes: the entry at o of a row revoked before o says before false; a window holding only o has that entry and the result mark",
    async () => {
      const a = await w({ ops: [{ intent: "insert", table: "notes", set: { what: "one" } }] });
      const row = a.ops[0].target.row as string;
      const r = await w({
        ops: [{ intent: "revoke", table: "notes", row, ver: a.ops[0].ver }],
      });
      const back = await w({
        // Put back: the revocation undone.
        ops: [{ table: "notes", row, revert: { undo: opOf(r) } }],
      });
      expect([r.status, back.status]).toEqual(["saved", "saved"]);
      const later = await w({ ops: [{ intent: "insert", table: "notes", set: { what: "x" } }] });
      const [o, c] = [opOf(back), opOf(later)];
      await erase(await tableId("notes"), row, o, c);
      const all = await changes({ table: "notes", row, since: 0 });
      const atO = ofRow(all, row).find((e: Any) => Number(e.seq) === o);
      expect(atO.fields).toEqual({ "*": { before: false } });
      const onlyO = await changes({ table: "notes", row, since: o - 1, until: o });
      expect(ofRow(onlyO, row).map((e: Any) => Number(e.seq))).toEqual([o]);
      expect(onlyO.partially_deleted).toBe(true);
    },
    T,
  );
});
