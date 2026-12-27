// `history` `changes` on a state table when an end of a changed stretch came from content a
// deletion still pending removed (the decision on interval ends of deleted content, §3;
// 04-contract-types `ChangeInterval`): the end is left out and the entry marked; stretches cut
// only inside removed content run together; `as_of` and `changes` give the same days of one
// history. On real deletions; fictional names.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  history,
  pending,
  previewDeletion,
  type ReadTx,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"3".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;

/** A table with no required field: a stretch of kept content may hold only values of null. */
const NOTES = {
  name: "notes",
  kind: "base",
  description: "notes over time",
  time: { type: "state", granularity: "date" },
  fields: [
    { name: "note", type: "text", description: "a note" },
    { name: "tag", type: "text", description: "a tag" },
  ],
};
const BUDGET = {
  name: "budget",
  kind: "base",
  description: "a budget over time",
  time: { type: "state", granularity: "date" },
  fields: [
    { name: "amount", type: "text", required: true, description: "how much" },
    { name: "note", type: "text", description: "a note" },
  ],
};

let s: ReusableStore;
let dir: string;
let anchor: AnchorStore;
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
    now: `2026-11-10T08:${String(++minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
let n = 0;
/** A write of one op with the words given as its evidence (several: one source each). */
const w = (words: string | string[], op: Record<string, unknown>): Promise<Any> =>
  write(s.store, ctx(), {
    sv: 1,
    evidence: (Array.isArray(words) ? words : [words]).map((text) => ({
      kind: "user_message",
      text,
    })),
    idempotency_key: `k-${++n}`,
    ops: [{ table: "budget", ...op }],
  });
const text = (x: unknown) => JSON.stringify(x);

const sourceOf = (words: string) =>
  s.store.read(async (tx) => {
    const r = await tx.query<{ source_id: string; seq: unknown }>(
      `SELECT so.source_id, so.seq FROM sources so JOIN log_content c ON c.seq = so.seq
       WHERE c.path = 'text' AND c.body LIKE $1`,
      [`%${words}%`],
    );
    return { id: r.rows[0]?.source_id as string, seq: Number(r.rows[0]?.seq) };
  });

async function deleteSource(words: string): Promise<Any> {
  const { binding } = await previewDeletion(s.store, { sources: [(await sourceOf(words)).id] });
  return confirmDeletion(s.store, anchor, ctx(), { binding, handle: `dc_${++n}` });
}

const asOf = (entity: string, op: number, more: Record<string, unknown> = {}): Promise<Any> =>
  history(s.store, ctx(), {
    table: "budget",
    entity,
    mode: "as_of",
    as_of: op,
    ...more,
  }) as Promise<Any>;

beforeAll(async () => {
  s = await openReusable("saveslot-interval-ends-changes-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  dir = mkdtempSync(join(tmpdir(), "saveslot-interval-ends-changes-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version: null, timezone: "UTC", tables: [BUDGET, NOTES] },
  });
}, T);
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const changesSince = (since: number): Promise<Any> =>
  history(s.store, ctx(), { table: "budget", mode: "changes", since }) as Promise<Any>;
/**
 * Every start and end a result gives (`valid_from`, `valid_to`, `valid_to_inclusive`, at any
 * depth), as a set.
 */
const daysOf = (x: unknown, inclusive = true): string[] =>
  [
    ...new Set(
      [
        ...text(x).matchAll(
          inclusive
            ? /"valid_(?:from|to|to_inclusive)":"([0-9-]+)"/g
            : /"valid_(?:from|to)":"([0-9-]+)"/g,
        ),
      ].map((m) => m[1] as string),
    ),
  ].sort();
/** Each changed stretch of an entry: its op, start, end ("—" when left out) and mark. */
const stretches = (r: Any) =>
  (r.changes as Any[]).flatMap((e) =>
    ((e.fields.amount ?? []) as Any[]).map((p) => [
      e.seq,
      "valid_from" in p.valid ? p.valid.valid_from : "—",
      "valid_to" in p.valid ? p.valid.valid_to : "—",
      e.partially_deleted === true,
    ]),
  );

/** Resolves the one open conflict item by taking its previous: the operation of the write it makes. */
async function takeThePrevious(): Promise<number> {
  const list = (await pending(s.store, ctx(), {})) as Any;
  const id = list.items[0]?.id as string;
  const detail = (await pending(s.store, ctx(), { id })) as Any;
  const r = (await resolve(s.store, ctx(), {
    id,
    item_ver: detail.item_ver,
    decision: "take_previous",
  })) as Any;
  return r.write.seq as number;
}

/** Takes the one open conflict item's candidate: the operation of the write it makes. */
async function takeTheCandidate(): Promise<number> {
  const list = (await pending(s.store, ctx(), {})) as Any;
  const id = list.items[0]?.id as string;
  const detail = (await pending(s.store, ctx(), { id })) as Any;
  const r = (await resolve(s.store, ctx(), {
    id,
    item_ver: detail.item_ver,
    decision: "take_candidate",
  })) as Any;
  return r.write.seq as number;
}

/** The revoke cells of `entity` given by the write of operation `op`: where and when recorded. */
/**
 * The budget's version table. The schema has two tables, each with a version table, and the order
 * in which the server lists them is not given: after the earlier cases have dropped and made the
 * schema again, PostgreSQL may list the notes' first. So the budget's is found by its name, and
 * exactly one must be found.
 */
async function budgetVer(tx: ReadTx): Promise<string> {
  const r = await tx.query<{ t: string }>(
    `SELECT i.table_name AS t FROM information_schema.tables i
      WHERE i.table_schema = current_schema() AND i.table_name LIKE '%\\_\\_ver'
        AND i.table_name LIKE ANY (SELECT 't\\_' || c.table_id || '\\_v%' FROM catalog c
          WHERE c.structure::jsonb ->> 'name' = 'budget')`,
  );
  if (r.rows.length !== 1)
    throw new Error(`the budget's version tables: ${JSON.stringify(r.rows.map((x) => x.t))}`);
  return (r.rows[0] as { t: string }).t;
}

const revokeCells = (entity: string, op: number) =>
  s.store.read(async (tx) => {
    const t = await budgetVer(tx);
    const r = await tx.query<{ rec_from: number; vf: string; vt: string | null }>(
      `SELECT v.rec_from::int AS rec_from, v.valid_from::text AS vf, v.valid_to::text AS vt
       FROM "${t}" v JOIN log_events e ON e.seq = v.src_event
       WHERE v.row_id = $1 AND v.field_id = 'existence' AND v.revoked AND e.op = $2`,
      [entity, op],
    );
    return r.rows;
  });

async function deleteSources(...words: string[]): Promise<Any> {
  const ids = [];
  for (const x of words) ids.push((await sourceOf(x)).id);
  const { binding } = await previewDeletion(s.store, { sources: ids });
  return confirmDeletion(s.store, anchor, ctx(), { binding, handle: `dc_${++n}` });
}

async function base() {
  const a = await w("5000 from october", {
    intent: "insert",
    valid_from: "2026-10-01",
    set: { amount: "5000" },
  });
  return { a, entity: a.ops[0].target.entity as string, ver: a.ops[0].ver as string };
}

describe("changes: an end from deleted content is left out, the entry marked", () => {
  it(
    "a default end stopping at a removed write's change point; the same days as as_of",
    async () => {
      const { a, entity, ver } = await base();
      const b = await w("DELETED 4000 from 11-20", {
        intent: "update",
        entity,
        ver,
        valid_from: "2026-11-20",
        set: { amount: "SECRET-4000" },
      });
      const c = await w("3000 from 11-10", {
        intent: "update",
        entity,
        ver: b.ops[0].ver,
        valid_from: "2026-11-10",
        set: { amount: "3000" },
      });
      await deleteSource("DELETED 4000 from 11-20");
      const r = await changesSince(0);
      expect(text(r)).not.toContain("SECRET");
      expect(daysOf(r.changes)).not.toContain("2026-11-20");
      // The 3000's own change: its start stated, its end the removed write's change point.
      expect(stretches(r)).toContainEqual([c.seq, "2026-11-10", "—", true]);
      // The removed write's own change: neither end given.
      expect(stretches(r)).toContainEqual([b.seq, "—", "—", true]);
      // The first write, untouched: as ever.
      expect(stretches(r)).toContainEqual([a.seq, "2026-10-01", null, false]);
      // The days the two reads give of this history are the same.
      expect(daysOf(r.changes, false)).toEqual(daysOf((await asOf(entity, c.seq)).rows, false));
    },
    T,
  );

  it(
    "a removed write's stated dates: neither end of its change given",
    async () => {
      const { entity, ver } = await base();
      const b = await w("DELETED 4000 for ten days", {
        intent: "update",
        entity,
        ver,
        valid_from: "2026-11-10",
        valid_to: "2026-11-20",
        set: { amount: "SECRET-4000" },
      });
      await deleteSource("DELETED 4000 for ten days");
      const r = await changesSince(0);
      expect(stretches(r).filter((x) => x[0] === b.seq)).toEqual([[b.seq, "—", "—", true]]);
      expect(daysOf(r.changes)).not.toContain("2026-11-10");
      expect(daysOf(r.changes)).not.toContain("2026-11-20");
    },
    T,
  );

  it(
    "two removed writes side by side, one deletion: the cut between them is not given, the stretches one",
    async () => {
      const { entity, ver } = await base();
      const b1 = await w("DELETED first half", {
        intent: "update",
        entity,
        ver,
        valid_from: "2026-11-01",
        valid_to: "2026-11-10",
        set: { amount: "SECRET-1" },
      });
      const b2 = await w("DELETED second half", {
        intent: "update",
        entity,
        ver: b1.ops[0].ver,
        valid_from: "2026-11-10",
        valid_to: "2026-11-20",
        set: { amount: "SECRET-2" },
      });
      const d = await deleteSources("DELETED first half", "DELETED second half");
      const r = await changesSince(0);
      // The deletion's own change, from both removed values back to 5000: one stretch, no cut.
      const mine = stretches(r).filter((x) => x[0] === d.seq);
      expect(mine).toEqual([[d.seq, "—", "—", true]]);
      expect(daysOf(r.changes)).not.toContain("2026-11-10");
      // Each removed write's own entry: its stretch, both ends its own stated ones, left out.
      for (const op of [b1.seq, b2.seq])
        expect(stretches(r).filter((x) => x[0] === op)).toEqual([[op, "—", "—", true]]);
    },
    T,
  );
});

describe("changes: the existence entry, a revocation, an insert and an open end from deleted content", () => {
  /** A date a result gives, as any of `valid_from`, `valid_to` or `valid_to_inclusive`. */
  const gives = (r: Any, day: string) => daysOf(r).includes(day);

  it(
    "a stretch only deleted content made exist: neither the field nor the existence entry gives its end",
    async () => {
      const a = await w("5000 for october", {
        intent: "insert",
        valid_from: "2026-10-01",
        valid_to: "2026-11-01",
        set: { amount: "5000" },
      });
      const entity = a.ops[0].target.entity as string;
      await w("DELETED 4000 for 11-01 to 11-20", {
        intent: "update",
        entity,
        ver: a.ops[0].ver,
        valid_from: "2026-11-01",
        valid_to: "2026-11-20",
        set: { amount: "SECRET-4000" },
      });
      const before = await changesSince(0);
      expect(gives(before, "2026-11-20")).toBe(true);
      await deleteSources("DELETED 4000 for 11-01 to 11-20");
      const r = await changesSince(0);
      expect(gives(r, "2026-11-20")).toBe(false);
      expect(gives(r, "2026-11-19")).toBe(false);
      expect(text(r)).not.toContain("SECRET");
    },
    T,
  );

  it(
    "a deleted insert, the whole entity: none of its dates, on any entry",
    async () => {
      await w("DELETED 3000 for 11-05 to 11-25", {
        intent: "insert",
        valid_from: "2026-11-05",
        valid_to: "2026-11-25",
        set: { amount: "SECRET-3000" },
      });
      await deleteSources("DELETED 3000 for 11-05 to 11-25");
      const r = await changesSince(0);
      for (const day of ["2026-11-05", "2026-11-25", "2026-11-24"])
        expect(gives(r, day)).toBe(false);
    },
    T,
  );

  it(
    "a deleted revocation: its stated dates are given on no entry, the field's included",
    async () => {
      const { entity, ver } = await base();
      await w("DELETED none for 11-01 to 11-10", {
        intent: "revoke",
        entity,
        ver,
        valid_from: "2026-11-01",
        valid_to: "2026-11-10",
      });
      const before = await changesSince(0);
      expect(gives(before, "2026-11-01")).toBe(true);
      await deleteSources("DELETED none for 11-01 to 11-10");
      const r = await changesSince(0);
      for (const day of ["2026-11-01", "2026-11-10", "2026-11-09"])
        expect(gives(r, day)).toBe(false);
    },
    T,
  );

  it(
    "a deleted write stated open: its change's end is left out, not null",
    async () => {
      const { entity, ver } = await base();
      const b = await w("DELETED 4000 from 11-01 on", {
        intent: "update",
        entity,
        ver,
        valid_from: "2026-11-01",
        valid_to: "open",
        set: { amount: "SECRET-4000" },
      });
      await deleteSources("DELETED 4000 from 11-01 on");
      const r = await changesSince(0);
      const mine = (r.changes as Any[]).find((e) => e.seq === b.seq);
      for (const p of (mine?.fields.amount ?? []) as Any[]) {
        expect(p.valid).not.toHaveProperty("valid_to");
        expect(p.valid).not.toHaveProperty("valid_to_inclusive");
      }
      expect(gives(r, "2026-11-01")).toBe(false);
    },
    T,
  );
  it(
    "a change over a withheld value and a given one beside it: two stretches, not run together",
    async () => {
      const { entity, ver } = await base();
      const b = await w("DELETED 4000 for 11-10 to 11-20", {
        intent: "update",
        entity,
        ver,
        valid_from: "2026-11-10",
        valid_to: "2026-11-20",
        set: { amount: "SECRET-4000" },
      });
      const c = await w("3000 for 11-05 to 11-15", {
        intent: "update",
        entity,
        ver: b.ops[0].ver,
        valid_from: "2026-11-05",
        valid_to: "2026-11-15",
        set: { amount: "3000" },
        // Over the removed write's change point at 11-10: high impact, taken into effect.
        acknowledge: ["overwrite"],
      });
      expect(c.ops[0].fields.amount[0].result).toBe("applied");
      await deleteSources("DELETED 4000 for 11-10 to 11-20");
      const r = await changesSince(0);
      // Before 3000: 5000 over [11-05, 11-10), the removed value over [11-10, 11-15). They differ
      // (a withheld value equals only another withheld one), so the change has two stretches there.
      const mine = stretches(r).filter((x) => x[0] === c.seq);
      expect(mine.slice(0, 2)).toEqual([
        [c.seq, "2026-11-05", "—", true],
        [c.seq, "—", "2026-11-15", true],
      ]);
      expect(text(r)).not.toContain("SECRET");
    },
    T,
  );
  it(
    "a cut inside one removed write: the remainder the operation reopened is no change",
    async () => {
      const { entity, ver } = await base();
      const b = await w("DELETED 4000 for 11-10 to 11-20", {
        intent: "update",
        entity,
        ver,
        valid_from: "2026-11-10",
        valid_to: "2026-11-20",
        set: { amount: "SECRET-4000" },
      });
      const c = await w("3000 for 11-05 to 11-15", {
        intent: "update",
        entity,
        ver: b.ops[0].ver,
        valid_from: "2026-11-05",
        valid_to: "2026-11-15",
        set: { amount: "3000" },
        acknowledge: ["overwrite"],
      });
      await deleteSources("DELETED 4000 for 11-10 to 11-20");
      const r = await changesSince(0);
      // Over [11-15, 11-20) the removed write gives the value before 3000 and after it (the cell
      // 3000 cut, reopened): one block on both sides, so nothing changed there.
      const entry = (r.changes as Any[]).find((e) => e.seq === c.seq);
      expect(entry.fields.amount).toEqual([
        { before: "5000", after: "3000", valid: { valid_from: "2026-11-05" } },
        { after: "3000", valid: { valid_to: "2026-11-15", valid_to_inclusive: "2026-11-14" } },
      ]);
      expect(entry.partially_deleted).toBe(true);
      expect(text(r)).not.toContain("SECRET");
    },
    T,
  );
  it(
    "one removed write replacing another over the same stretch is still a change",
    async () => {
      const { entity, ver } = await base();
      const b = await w("DELETED 4000 for 11-10 to 11-20", {
        intent: "update",
        entity,
        ver,
        valid_from: "2026-11-10",
        valid_to: "2026-11-20",
        set: { amount: "SECRET-4000" },
      });
      const c = await w("DELETED 3500 for 11-10 to 11-20", {
        intent: "update",
        entity,
        ver: b.ops[0].ver,
        valid_from: "2026-11-10",
        valid_to: "2026-11-20",
        set: { amount: "SECRET-3500" },
        acknowledge: ["overwrite"],
      });
      expect(c.ops[0].fields.amount[0].result).toBe("applied");
      await deleteSources("DELETED 4000 for 11-10 to 11-20", "DELETED 3500 for 11-10 to 11-20");
      const r = await changesSince(0);
      // Before the second write, the first gives the value; after it, the second: two blocks, two
      // withheld values, a change with neither value nor end given.
      const entry = (r.changes as Any[]).find((e) => e.seq === c.seq);
      expect(entry?.fields.amount).toEqual([{ valid: {} }]);
      expect(entry.partially_deleted).toBe(true);
      expect(text(r)).not.toContain("SECRET");
    },
    T,
  );
});

/** The IDs of the base-table fields named `name`, in the slot's current definition. */
const fieldIds = (name: string): Promise<string[]> =>
  s.store.read(async (tx) => {
    const r = await tx.query<{ body: string }>(
      `SELECT c.body FROM schema_versions v JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled'
       WHERE v.state = 'current'`,
    );
    const ids: string[] = [];
    for (const x of r.rows)
      for (const t of (JSON.parse(x.body) as Any).tables)
        for (const f of t.fields ?? []) if (f.name === name) ids.push(f.id);
    return ids;
  });

/**
 * As delete-log-check.fixture.ts `giverStates`: whether a cell that gave the end `day` of an entry of
 * operation `op` on `entity` states that day itself in a block still kept (the side after and the
 * side before; a revoke cell whose block does not state it, by the cells just before it).
 */
const giverStates = (
  entity: string,
  op: number,
  ids: readonly string[] | "all",
  day: string,
): Promise<boolean> =>
  s.store.read(async (tx) => {
    // The entity's version table: the state table this file writes.
    const ver = `"${await budgetVer(tx)}"`;
    /**
     * Whether `day` is an end the write stated itself for the item `field`/`k` of the write whose
     * `write.base` is `event`, its contribution not taken away by a deletion still pending confirmed
     * after the cell was recorded (`recFrom`): 03-deletion «Version table», an end the write stated is
     * withheld only then; "Whether a contribution is present", its value source and the source of
     * its interval parameters. Stated: the head's `ops/<i>/valid` gives the day, mode `given`. A
     * carried value (an adopted candidate, a write-back) is not looked at here.
     */
    const statedKept = async (
      recFrom: number,
      event: number,
      field: string,
      k: number,
      day: string,
    ): Promise<boolean> => {
      const base = await tx.query<{ path: string; body: string | null }>(
        "SELECT path, body FROM log_content WHERE seq = $1 AND path IN ('target', 'valid_sources', $2)",
        [event, `sources/${field}/${k}`],
      );
      const at = (p: string) => {
        const x = base.rows.find((r) => r.path === p)?.body;
        return x === null || x === undefined ? undefined : JSON.parse(x);
      };
      const i = at("target")?.op_index;
      const intervalFrom = at("valid_sources");
      const valueFrom = at(`sources/${field}/${k}`);
      if (typeof i !== "number" || !Array.isArray(intervalFrom) || !Array.isArray(valueFrom))
        return false;
      if (valueFrom.some((x: { kind?: string; source?: unknown }) => x.kind !== "value"))
        return false;
      const head = (
        await tx.query<{ h: number | null }>(
          "SELECT max(seq)::int AS h FROM log_events WHERE type = 'write.head' AND seq < $1",
          [event],
        )
      ).rows[0]?.h;
      if (head === null || head === undefined) return false;
      const valid = (
        await tx.query<{ body: string | null }>(
          "SELECT body FROM log_content WHERE seq = $1 AND path = $2",
          [head, `ops/${i}/valid`],
        )
      ).rows[0]?.body;
      if (valid === null || valid === undefined) return false;
      const v = JSON.parse(valid);
      const stated = [v.from, v.to].some(
        (e: { mode?: string; value?: string } | undefined) =>
          e?.mode === "given" && e.value === day,
      );
      if (!stated) return false;
      const sources = [
        ...new Set([...intervalFrom, ...valueFrom.map((x: { source?: unknown }) => x.source)]),
      ];
      if (!sources.every((x) => Number.isInteger(x))) return false;
      const taken = await tx.query(
        `SELECT 1 FROM pending_blocks WHERE deletion_seq > $1
           AND (seq IN (${sources.join(", ")}) OR (seq = $2 AND path = $3) OR (seq = $4 AND path = $5))`,
        [recFrom, head, `ops/${i}/valid`, event, `fields/${field}/${k}`],
      );
      return taken.rows.length === 0;
    };
    /**
     * Whether a field item of the row, in effect at `at`, lies under a revoke cell whose end at `day`
     * (on `side`) is not the revoke's own, and gives that day from content still kept: its latest
     * giving up to `at` (its own `span/<f>/<k>` with the `status` of `fields/<f>/<k>`, or a
     * restatement of it) is `applied` or `corroborated`, its interval ends at `day` on `side`, and
     * that block is listed by no deletion still pending confirmed after it, or `day` is an end the
     * write stated itself and its contribution is not taken away (`statedKept`). A revoke cell is
     * given where a field item in effect lies under it (apply/settle.ts); an end the write stated
     * or a resolved one is given unless taken away or listed (03-deletion «Version table», "Who gave an
     * end"). Read off the content table, not the implementation's readers.
     */
    const underKept = async (
      row: string,
      at: number,
      side: "from" | "to",
      day: string,
    ): Promise<boolean> => {
      const r = await tx.query<{
        event: number;
        field: string;
        k: number;
        op: number;
        status: string | null;
        valid: string | null;
        gseq: number;
        gpath: string;
      }>(
        `SELECT DISTINCT ON (g.event, g.field, g.k) g.event::int AS event, g.field, g.k,
                g.op::int AS op, g.status, g.valid::text AS valid, g.gseq::int AS gseq, g.gpath
         FROM (
           SELECT b.seq AS event, split_part(sp.path, '/', 2) AS field,
                  split_part(sp.path, '/', 3)::int AS k, b.op, fx.body::jsonb ->> 'status' AS status,
                  sp.body::jsonb -> 'valid' AS valid, b.seq AS gseq, sp.path AS gpath
           FROM log_events b
           JOIN log_content sp ON sp.seq = b.seq AND sp.path ~ '^span/f[0-9]+/[0-9]+$'
             AND sp.body IS NOT NULL
           LEFT JOIN log_content fx ON fx.seq = b.seq AND fx.path = 'fields/' || substring(sp.path FROM 6)
           WHERE b.type = 'write.base' AND b.target_row = $1 AND b.op <= $2
           UNION ALL
           SELECT b.seq, rc.body::jsonb ->> 'field', (rc.body::jsonb ->> 'k')::int, re.op,
                  rc.body::jsonb ->> 'status', rc.body::jsonb -> 'valid', rc.seq, rc.path
           FROM log_events re
           JOIN log_content rc ON rc.seq = re.seq AND rc.path LIKE 'restated/%' AND rc.body IS NOT NULL
           JOIN log_events b ON b.seq = (rc.body::jsonb ->> 'event')::bigint
             AND b.type = 'write.base' AND b.target_row = $1
           WHERE re.type IN ('deletion.confirmed', 'deletion.cancelled') AND re.op <= $2
             AND rc.body::jsonb ? 'field'
         ) g
         ORDER BY g.event, g.field, g.k, g.op DESC, g.gseq DESC`,
        [row, at],
      );
      for (const g of r.rows) {
        if (g.status !== "applied" && g.status !== "corroborated") continue;
        if (g.valid === null) continue;
        const v = JSON.parse(g.valid) as { from?: string; to?: string };
        if ((side === "to" ? v.to : v.from) !== day) continue;
        const listed =
          (
            await tx.query(
              "SELECT 1 FROM pending_blocks WHERE seq = $1 AND path = $2 AND deletion_seq > $3",
              [g.gseq, g.gpath, g.op],
            )
          ).rows.length > 0;
        if (!listed) return true;
        if (await statedKept(g.op, g.event, g.field, g.k, day)) return true;
      }
      return false;
    };
    const visit = async (at: number): Promise<boolean> => {
      const r = await tx.query<{
        field_id: string;
        src_event: unknown;
        src_field: string | null;
        src_k: number | null;
        revoked: boolean | null;
        rec_from: unknown;
        at_to: boolean;
      }>(
        `SELECT field_id, src_event, src_field, src_k, revoked, rec_from, valid_to::text = $3 AS at_to FROM ${ver}
         WHERE row_id = $1 AND rec_from <= $2 AND (rec_to IS NULL OR rec_to > $2)
           AND (valid_from::text = $3 OR valid_to::text = $3)`,
        [entity, at, day],
      );
      for (const c of r.rows) {
        if (ids !== "all" && c.field_id !== "existence" && !ids.includes(c.field_id)) continue;
        if (c.src_event === null || c.src_field === null) continue;
        const b = await tx.query<{ seq: unknown; path: string; body: string | null }>(
          `SELECT g.seq, g.path, g.body FROM (
             (SELECT rc.seq, rc.path, rc.body, 1 AS o FROM log_content rc JOIN log_events re ON re.seq = rc.seq
              WHERE re.type IN ('deletion.confirmed', 'deletion.cancelled') AND rc.seq <= $1
                AND rc.path LIKE 'restated/%' AND rc.body IS NOT NULL
                AND (rc.body::jsonb ->> 'event')::bigint = $2 AND rc.body::jsonb ->> 'field' = $3
                AND (rc.body::jsonb ->> 'k')::int = $4
              ORDER BY rc.seq DESC LIMIT 1)
             UNION ALL
             (SELECT seq, path, body, 2 AS o FROM log_content
              WHERE seq = $2 AND path = 'span/' || $3 || '/' || $4::text)
           ) g ORDER BY g.o LIMIT 1`,
          [Number(c.rec_from), Number(c.src_event), c.src_field, c.src_k ?? 0],
        );
        const g = b.rows[0];
        const body =
          g?.body === null || g?.body === undefined ? undefined : (JSON.parse(g.body) as Any);
        const pending =
          g !== undefined &&
          (
            await tx.query("SELECT 1 FROM pending_blocks WHERE seq = $1 AND path = $2", [
              Number(g.seq),
              g.path,
            ])
          ).rows.length > 0;
        const v = body?.valid ?? body?.seen_valid;
        const states = body?.status !== "dropped" && (v?.from === day || v?.to === day);
        if (states && !pending) return true;
        // The block giving the cell is listed, but the day is an end the write stated itself and
        // its contribution is not taken away: given (03-deletion «Version table», "Who gave an end").
        if (
          states &&
          (await statedKept(
            Number(c.rec_from),
            Number(c.src_event),
            c.src_field,
            c.src_k ?? 0,
            day,
          ))
        )
          return true;
        if (!states && c.field_id === "existence" && c.revoked === true) {
          // A field item in effect lying under the revoke cell, its end there kept (`underKept`).
          if (await underKept(entity, at, c.at_to ? "to" : "from", day)) return true;
          // Just before the revoke's own operation, not a later one that recorded its cell again
          // (03-deletion «Version table»: "the cells that gave that end just before the revoke").
          const own = (
            await tx.query<{ op: unknown }>("SELECT op FROM log_events WHERE seq = $1", [
              Number(c.src_event),
            ])
          ).rows[0]?.op;
          if (await visit(Number(own ?? c.rec_from) - 1)) return true;
        }
      }
      return false;
    };
    return (await visit(op)) || (await visit(op - 1));
  });

/**
 * Every day a `changes` entry of `entity` in `r` gives is one `as_of` gives at the entry's
 * operation or just before it: a day `as_of` leaves out would be removed content's. Accepted, as
 * in delete-log-check.fixture.ts:
 * - `valid_to_inclusive`, not checked: it is `valid_to` less a day, and `valid_to` is;
 * - a day a cell that gave that end states itself in a block still kept (`giverStates`).
 */
async function checkDays(r: Any, entity: string): Promise<void> {
  const days = (rows: unknown) =>
    new Set([...text(rows).matchAll(/"valid_(?:from|to)":"([0-9-]+)"/g)].map((m) => m[1]));
  for (const e of r.changes as Any[]) {
    if (e.target.entity !== entity) continue;
    const at = await asOf(entity, e.seq).catch(() => ({ rows: [] }));
    const before = await asOf(entity, e.seq - 1).catch(() => ({ rows: [] }));
    const known = new Set([...days(at.rows), ...days(before.rows)]);
    for (const [name, value] of Object.entries(e.fields as Record<string, Any>))
      for (const p of Array.isArray(value) ? value : [])
        for (const end of ["valid_from", "valid_to"] as const) {
          const day = p.valid[end];
          if (typeof day !== "string" || known.has(day)) continue;
          const ids = name === "*" ? "all" : await fieldIds(name);
          if (await giverStates(entity, e.seq, ids, day)) continue;
          expect({ seq: e.seq, field: name, end, day, accepted: false }).toEqual({
            seq: e.seq,
            field: name,
            end,
            day,
            accepted: true,
          });
        }
  }
}
/** `checkDays` on `changes` since the start; returns the result. */
async function daysInAsOf(entity: string): Promise<Any> {
  const r = await changesSince(0);
  await checkDays(r, entity);
  return r;
}

describe("changes gives no day as_of leaves out, at the entry's operation or the one before", () => {
  it(
    "a deleted write of only one field",
    async () => {
      const { entity, ver } = await base();
      await w("DELETED note for 11-10 to 11-20", {
        intent: "update",
        entity,
        ver,
        valid_from: "2026-11-10",
        valid_to: "2026-11-20",
        set: { note: "SECRET-note" },
      });
      await deleteSources("DELETED note for 11-10 to 11-20");
      const r = await daysInAsOf(entity);
      expect(daysOf(r.changes)).not.toContain("2026-11-10");
      expect(daysOf(r.changes)).not.toContain("2026-11-20");
      expect(text(r)).not.toContain("SECRET");
      // Kept ends are given (the check above only bounds changes by as_of).
      expect(daysOf(r.changes, false)).toContain("2026-10-01");
    },
    T,
  );
  it(
    "a deleted field next to a kept write of another field over the same dates",
    async () => {
      const { entity, ver } = await base();
      const b = await w("DELETED note for 11-10 to 11-20", {
        intent: "update",
        entity,
        ver,
        valid_from: "2026-11-10",
        valid_to: "2026-11-20",
        set: { note: "SECRET-note" },
      });
      await w("3000 for 11-10 to 11-20", {
        intent: "update",
        entity,
        ver: b.ops[0].ver,
        valid_from: "2026-11-10",
        valid_to: "2026-11-20",
        set: { amount: "3000" },
      });
      await deleteSources("DELETED note for 11-10 to 11-20");
      const r = await daysInAsOf(entity);
      // The kept write states both dates itself: they stay.
      expect(daysOf(r.changes)).toContain("2026-11-10");
      expect(text(r)).not.toContain("SECRET");
    },
    T,
  );
  it(
    "a kept revoke inside a deleted write",
    async () => {
      const { entity, ver } = await base();
      const b = await w("DELETED 4000 for november", {
        intent: "update",
        entity,
        ver,
        valid_from: "2026-11-01",
        valid_to: "2026-12-01",
        set: { amount: "SECRET-4000" },
      });
      await w("none for 11-10 to 11-20", {
        intent: "revoke",
        entity,
        ver: b.ops[0].ver,
        valid_from: "2026-11-10",
        valid_to: "2026-11-20",
      });
      await deleteSources("DELETED 4000 for november");
      const r = await daysInAsOf(entity);
      expect(daysOf(r.changes)).not.toContain("2026-12-01");
      expect(text(r)).not.toContain("SECRET");
      // Kept ends are given (the check above only bounds changes by as_of).
      expect(daysOf(r.changes, false)).toContain("2026-11-10");
      expect(daysOf(r.changes, false)).toContain("2026-11-20");
    },
    T,
  );
  it(
    "a deleted write over a kept revoke",
    async () => {
      const { entity, ver } = await base();
      const b = await w("none for 11-10 to 11-20", {
        intent: "revoke",
        entity,
        ver,
        valid_from: "2026-11-10",
        valid_to: "2026-11-20",
      });
      await w("DELETED 4000 for 11-05 to 11-25", {
        intent: "update",
        entity,
        ver: b.ops[0].ver,
        valid_from: "2026-11-05",
        valid_to: "2026-11-25",
        set: { amount: "SECRET-4000" },
        acknowledge: ["overwrite"],
      });
      await deleteSources("DELETED 4000 for 11-05 to 11-25");
      const r = await daysInAsOf(entity);
      expect(daysOf(r.changes)).not.toContain("2026-11-05");
      expect(daysOf(r.changes)).not.toContain("2026-11-25");
      expect(text(r)).not.toContain("SECRET");
      // Kept ends are given (the check above only bounds changes by as_of).
      expect(daysOf(r.changes, false)).toContain("2026-11-10");
      expect(daysOf(r.changes, false)).toContain("2026-11-20");
    },
    T,
  );
  it(
    "a deleted insert followed by a kept update",
    async () => {
      const a = await w("DELETED 5000 for 11-05 to 11-25", {
        intent: "insert",
        valid_from: "2026-11-05",
        valid_to: "2026-11-25",
        set: { amount: "SECRET-5000" },
      });
      const entity = a.ops[0].target.entity as string;
      await w("3000 for 11-10 to 11-15", {
        intent: "update",
        entity,
        ver: a.ops[0].ver,
        valid_from: "2026-11-10",
        valid_to: "2026-11-15",
        set: { amount: "3000" },
      });
      await deleteSources("DELETED 5000 for 11-05 to 11-25");
      const r = await daysInAsOf(entity);
      expect(daysOf(r.changes)).not.toContain("2026-11-05");
      expect(daysOf(r.changes)).not.toContain("2026-11-25");
      expect(text(r)).not.toContain("SECRET");
      // Kept ends are given (the check above only bounds changes by as_of).
      expect(daysOf(r.changes, false)).toContain("2026-11-10");
      expect(daysOf(r.changes, false)).toContain("2026-11-15");
    },
    T,
  );
  it(
    "a deleted default-end write followed by a kept write",
    async () => {
      const { entity, ver } = await base();
      const b = await w("DELETED 4000 from 11-10", {
        intent: "update",
        entity,
        ver,
        valid_from: "2026-11-10",
        set: { amount: "SECRET-4000" },
      });
      await w("3000 from 11-20", {
        intent: "update",
        entity,
        ver: b.ops[0].ver,
        valid_from: "2026-11-20",
        set: { amount: "3000" },
      });
      await deleteSources("DELETED 4000 from 11-10");
      const r = await daysInAsOf(entity);
      expect(daysOf(r.changes)).not.toContain("2026-11-10");
      expect(text(r)).not.toContain("SECRET");
      // Kept ends are given (the check above only bounds changes by as_of).
      expect(daysOf(r.changes, false)).toContain("2026-11-20");
    },
    T,
  );
  it(
    "a deleted two-field write cutting a kept one",
    async () => {
      const { entity, ver } = await base();
      await w("DELETED 4000 and a note for 11-10 to 11-20", {
        intent: "update",
        entity,
        ver,
        valid_from: "2026-11-10",
        valid_to: "2026-11-20",
        set: { amount: "SECRET-4000", note: "SECRET-note" },
      });
      await deleteSources("DELETED 4000 and a note for 11-10 to 11-20");
      const r = await daysInAsOf(entity);
      expect(daysOf(r.changes)).not.toContain("2026-11-10");
      expect(daysOf(r.changes)).not.toContain("2026-11-20");
      expect(text(r)).not.toContain("SECRET");
      // Kept ends are given (the check above only bounds changes by as_of).
      expect(daysOf(r.changes, false)).toContain("2026-10-01");
    },
    T,
  );
  it(
    "the check itself: a removed write's end put on a kept revoke's start is refused",
    async () => {
      const { entity, ver } = await base();
      const b = await w("DELETED 4000 for november", {
        intent: "update",
        entity,
        ver,
        valid_from: "2026-11-01",
        valid_to: "2026-12-01",
        set: { amount: "SECRET-4000" },
      });
      const c = await w("none for 11-10 to 11-20", {
        intent: "revoke",
        entity,
        ver: b.ops[0].ver,
        valid_from: "2026-11-10",
        valid_to: "2026-11-20",
      });
      await deleteSources("DELETED 4000 for november");
      const r = await daysInAsOf(entity);
      // The revoke's entry, its start replaced by the removed write's end (12-01): `as_of` gives
      // neither, the result is marked, the entry is a revoke's. Only the stated start tells it.
      const forged = JSON.parse(text(r));
      const entry = forged.changes.find((e: Any) => e.seq === c.seq);
      const stretch = Object.values(entry.fields as Record<string, Any[]>)
        .flat()
        .find((p: Any) => p.valid.valid_from === "2026-11-10");
      stretch.valid.valid_from = "2026-12-01";
      await expect(checkDays(forged, entity)).rejects.toThrow();
    },
    T,
  );
  it(
    "a revoke of the whole entity over a deleted insert: its start, the insert's, is not given",
    async () => {
      const a = await w("DELETED 5000 from october", {
        intent: "insert",
        valid_from: "2026-10-01",
        set: { amount: "SECRET-5000" },
      });
      const entity = a.ops[0].target.entity as string;
      await w("gone", { intent: "revoke", entity, ver: a.ops[0].ver });
      await deleteSources("DELETED 5000 from october");
      const r = await daysInAsOf(entity);
      expect(daysOf(r.changes)).not.toContain("2026-10-01");
      expect(text(r)).not.toContain("SECRET");
      // Every end here is removed content's; the entries are still there, marked.
      expect((r.changes as Any[]).length).toBeGreaterThan(0);
      expect(
        (r.changes as Any[])
          .filter((e) => e.intent === "revoke")
          .every((e) => e.partially_deleted === true),
      ).toBe(true);
    },
    T,
  );
  it(
    "a revoke of an interval cut short where a deleted insert began: that start is given on no entry",
    async () => {
      const a = await w("DELETED 5000 from 11-05", {
        intent: "insert",
        valid_from: "2026-11-05",
        set: { amount: "SECRET-5000" },
      });
      const entity = a.ops[0].target.entity as string;
      // Its cells run only where the insert gave existence: from 11-05, not its own 11-01.
      const b = await w("gone 11-01 to 11-07", {
        intent: "revoke",
        entity,
        ver: a.ops[0].ver,
        valid_from: "2026-11-01",
        valid_to: "2026-11-07",
      });
      await w("3000 for 11-01 to 11-07", {
        intent: "update",
        entity,
        ver: b.ops[0].ver,
        valid_from: "2026-11-01",
        valid_to: "2026-11-07",
        set: { amount: "3000" },
      });
      await deleteSources("DELETED 5000 from 11-05");
      const r = await daysInAsOf(entity);
      expect(daysOf(r.changes)).not.toContain("2026-11-05");
      expect(text(r)).not.toContain("SECRET");
      // Kept ends are given (the check above only bounds changes by as_of).
      expect(daysOf(r.changes, false)).toContain("2026-11-01");
      expect(daysOf(r.changes, false)).toContain("2026-11-07");
    },
    T,
  );
  it(
    "an end a deletion's results gave, those results listed by a later deletion: not given",
    async () => {
      const a = await w("DELETED-A 1000 from 11-01", {
        intent: "insert",
        valid_from: "2026-11-01",
        set: { amount: "SECRET-1000", note: "SECRET-note" },
      });
      const entity = a.ops[0].target.entity as string;
      const b = await w("DELETED-B 7 from 11-09", {
        intent: "update",
        entity,
        ver: a.ops[0].ver,
        valid_from: "2026-11-09",
        set: { amount: "SECRET-7" },
      });
      const c = await w("2 for 11-03 to 11-05", {
        intent: "update",
        entity,
        ver: b.ops[0].ver,
        valid_from: "2026-11-03",
        valid_to: "2026-11-05",
        set: { amount: "2" },
      });
      await w("gone from 11-11", {
        intent: "revoke",
        entity,
        ver: c.ops[0].ver,
        valid_from: "2026-11-11",
      });
      // The first deletion's results cut the note's cells at B's start, 11-09; the second
      // deletion lists those results: 11-09 is B's alone.
      await deleteSources("DELETED-A 1000 from 11-01");
      await deleteSources("DELETED-B 7 from 11-09");
      const r = await daysInAsOf(entity);
      expect(daysOf(r.changes)).not.toContain("2026-11-09");
      expect(text(r)).not.toContain("SECRET");
      // Kept ends are given (the check above only bounds changes by as_of).
      expect(daysOf(r.changes, false)).toContain("2026-11-03");
      expect(daysOf(r.changes, false)).toContain("2026-11-05");
      expect(daysOf(r.changes, false)).toContain("2026-11-11");
    },
    T,
  );
  it(
    "an end of a field a deleted write did not give, where it made the entity exist: not given",
    async () => {
      const a = await w("DELETED-A 1000 from october", {
        intent: "insert",
        valid_from: "2026-10-01",
        set: { amount: "SECRET-1000", note: "SECRET-note" },
      });
      const entity = a.ops[0].target.entity as string;
      const r = await w("DELETED-R gone 11-01 to 11-07", {
        intent: "revoke",
        entity,
        ver: a.ops[0].ver,
        valid_from: "2026-11-01",
        valid_to: "2026-11-07",
      });
      // The write makes the entity exist over [11-01, 11-03) with no note: an empty note cell
      // no contribution gave, its ends the write's.
      await w("DELETED-W 3 for 11-01 to 11-03", {
        intent: "update",
        entity,
        ver: r.ops[0].ver,
        valid_from: "2026-11-01",
        valid_to: "2026-11-03",
        set: { amount: "SECRET-3" },
      });
      await deleteSources("DELETED-A 1000 from october");
      await deleteSources("DELETED-R gone 11-01 to 11-07");
      await deleteSources("DELETED-W 3 for 11-01 to 11-03");
      const days = await daysInAsOf(entity);
      expect(daysOf(days.changes)).not.toContain("2026-11-01");
      expect(text(days)).not.toContain("SECRET");
      // Every end here is removed content's; the entries are still there, marked.
      expect((days.changes as Any[]).length).toBeGreaterThan(0);
      expect(
        (days.changes as Any[])
          .filter((e) => e.intent === "revoke")
          .every((e) => e.partially_deleted === true),
      ).toBe(true);
    },
    T,
  );
  it(
    "a field's cell cut short where a deleted insert made the entity exist: that end is existence's",
    async () => {
      const a = await w("DELETED-A 1000 from 11-05", {
        intent: "insert",
        valid_from: "2026-11-05",
        set: { amount: "SECRET-1000" },
      });
      const entity = a.ops[0].target.entity as string;
      await w("DELETED-R gone 11-01 to 11-07", {
        intent: "revoke",
        entity,
        ver: a.ops[0].ver,
        valid_from: "2026-11-01",
        valid_to: "2026-11-07",
      });
      // From the insert's ver: a candidate against the revoke, which its deletion makes effective,
      // its note cut short at 11-05 where the insert made the entity exist.
      await w("a note for 11-01 to 11-07", {
        intent: "update",
        entity,
        ver: a.ops[0].ver,
        valid_from: "2026-11-01",
        valid_to: "2026-11-07",
        set: { note: "lunch" },
      });
      await deleteSources("DELETED-R gone 11-01 to 11-07");
      await deleteSources("DELETED-A 1000 from 11-05");
      const days = await daysInAsOf(entity);
      expect(daysOf(days.changes)).not.toContain("2026-11-05");
      expect(text(days)).not.toContain("SECRET");
      // Kept ends are given (the check above only bounds changes by as_of).
      expect(daysOf(days.changes, false)).toContain("2026-11-07");
    },
    T,
  );
  it(
    "the check: a day a deleted write stated itself is not a giver's, though the write stated it",
    async () => {
      const { entity, ver } = await base();
      await w("DELETED-W a note for 11-01 to 11-07", {
        intent: "update",
        entity,
        ver,
        valid_from: "2026-11-01",
        valid_to: "2026-11-07",
        set: { note: "lunch" },
      });
      const d = await deleteSources("DELETED-W a note for 11-01 to 11-07");
      // The block giving the note's cell is listed, the day is one the write stated, and the
      // write's own source is taken away by that deletion, confirmed after the cell's record.
      expect(await giverStates(entity, d.seq, await fieldIds("note"), "2026-11-07")).toBe(false);
      const days = await daysInAsOf(entity);
      expect(daysOf(days.changes)).not.toContain("2026-11-07");
    },
    T,
  );
  it(
    "the check: a resolved end whose block a pending deletion lists is not a giver's, the write kept",
    async () => {
      const { entity, ver } = await base();
      const x = await w("DELETED-X a note x from 11-07", {
        intent: "update",
        entity,
        ver,
        valid_from: "2026-11-07",
        set: { note: "x" },
      });
      // No end given: resolved to 11-07, where X's note starts; the block recording it has X
      // among its deps.
      await w("a note lunch from 11-01", {
        intent: "update",
        entity,
        ver: x.ops[0].ver,
        valid_from: "2026-11-01",
        set: { note: "lunch" },
      });
      const d = await deleteSources("DELETED-X a note x from 11-07");
      expect(await giverStates(entity, d.seq, await fieldIds("note"), "2026-11-07")).toBe(false);
      const days = await daysInAsOf(entity);
      expect(daysOf(days.changes)).not.toContain("2026-11-07");
    },
    T,
  );
  it(
    "the check: a cell recorded after the deletion that took a write away is not that write's",
    async () => {
      const { entity, ver } = await base();
      const n = await w("DELETED-N a note for 11-01 to 11-07", {
        intent: "update",
        entity,
        ver,
        valid_from: "2026-11-01",
        valid_to: "2026-11-07",
        set: { note: "lunch" },
      });
      const d = await deleteSources("DELETED-N a note for 11-01 to 11-07");
      const later = await w("tea for 11-03 to 11-05", {
        intent: "update",
        entity,
        ver: `v${d.seq}.0`,
        valid_from: "2026-11-03",
        valid_to: "2026-11-05",
        set: { note: "tea" },
      });
      // A deletion confirmed before a cell's record takes the write's contribution out of the
      // replay from then on: no cell recorded after it is given by that write, so the check's
      // "confirmed after the record" has no cell to tell apart.
      const after = await s.store.read(async (tx) => {
        const written = (
          await tx.query<{ b: number }>(
            "SELECT min(seq)::int AS b FROM log_events WHERE type = 'write.base' AND seq > $1",
            [n.seq],
          )
        ).rows[0]?.b;
        const t = await budgetVer(tx);
        const q = async (where: string, params: unknown[]) =>
          (await tx.query(`SELECT 1 FROM "${t}" WHERE ${where}`, params as never)).rows.length;
        return {
          recorded: await q("rec_from > $1", [d.seq]),
          given: await q("src_event = $1 AND rec_from > $2", [written, d.seq]),
        };
      });
      expect(after.recorded).toBeGreaterThan(0);
      expect(after.given).toBe(0);
      expect(await giverStates(entity, later.seq, await fieldIds("note"), "2026-11-07")).toBe(
        false,
      );
      await daysInAsOf(entity);
    },
    T,
  );
  it(
    "a revoke's cell recorded again by a deletion: its cut-short start goes with the existence just before the revoke",
    async () => {
      const a = await w("DELETED-A2 1 from 11-05", {
        intent: "insert",
        valid_from: "2026-11-05",
        set: { amount: "1", note: "a" },
      });
      const entity = a.ops[0].target.entity as string;
      const r = await w("gone 11-01 to 11-07", {
        intent: "revoke",
        entity,
        ver: a.ops[0].ver,
        valid_from: "2026-11-01",
        valid_to: "2026-11-07",
      });
      // From the insert's ver: a candidate against the revoke, then taken.
      await w("DELETED-W2 2 for 11-01 to 11-07", {
        intent: "update",
        entity,
        ver: a.ops[0].ver,
        valid_from: "2026-11-01",
        valid_to: "2026-11-07",
        set: { amount: "2" },
      });
      await takeTheCandidate();
      const d1 = await deleteSources("DELETED-W2 2 for 11-01 to 11-07");
      const d2 = await deleteSources("DELETED-A2 1 from 11-05");
      // The revoke's cell over [11-05, 11-07) is recorded again by d1, after the revoke's own
      // operation: the case is about which moment is "just before the revoke".
      expect(await revokeCells(entity, r.seq)).toContainEqual({
        rec_from: d1.seq,
        vf: "2026-11-05",
        vt: "2026-11-07",
      });
      // By the spec, worked out by hand: the cell's start 11-05 is not one the revoke states (it
      // states 11-01); just before the revoke the cells giving 11-05 are the insert's, a start it
      // stated, taken away by d2 confirmed after their record. Not given in d1's entry nor d2's.
      const days = await changesSince(0);
      for (const e of (days.changes as Any[]).filter((x) => x.seq === d1.seq || x.seq === d2.seq)) {
        expect([e.seq, daysOf(e)]).toEqual([e.seq, daysOf(e).filter((d) => d !== "2026-11-05")]);
        expect([e.seq, e.partially_deleted]).toEqual([e.seq, true]);
      }
      expect(text(days)).not.toContain("2026-11-05");
    },
    T,
  );
  it(
    "a whole-entity revoke's cell recorded again by a deletion: its end goes with the existence just before the revoke",
    async () => {
      const a = await w("DELETED-A3 1 from 10-01", {
        intent: "insert",
        valid_from: "2026-10-01",
        set: { amount: "1" },
      });
      const entity = a.ops[0].target.entity as string;
      const forty = await w("DELETED-F 1 for 11-01 to 11-03", {
        intent: "update",
        entity,
        ver: a.ops[0].ver,
        valid_from: "2026-11-01",
        valid_to: "2026-11-03",
        set: { amount: "2" },
      });
      const gone = await w("gone", { intent: "revoke", entity, ver: forty.ops[0].ver });
      const taken = gone.seq as number;
      // From F's ver, after the revoke: a candidate against it.
      await w("1 for 11-01 to 11-05", {
        intent: "update",
        entity,
        ver: forty.ops[0].ver,
        valid_from: "2026-11-01",
        valid_to: "2026-11-05",
        set: { amount: "1" },
        acknowledge: ["overwrite"],
      });
      const d1 = await deleteSources("DELETED-A3 1 from 10-01");
      const d2 = await deleteSources("DELETED-F 1 for 11-01 to 11-03");
      // The revoke (at `taken`) has its cell over [11-01, 11-03) recorded
      // again by d1, after the revoke's own operation.
      expect(await revokeCells(entity, taken)).toContainEqual({
        rec_from: d1.seq,
        vf: "2026-11-01",
        vt: "2026-11-03",
      });
      // By the spec, worked out by hand: a whole-entity revoke states no end; 11-03 goes with the
      // existence it revoked, just before its operation: there the only cell with an end at 11-03
      // is the amount F wrote, an end F stated, taken away by d2 confirmed after its record (the
      // insert's item has no end there, its cell is only cut by F's; the revoke's own cell then
      // runs from 10-01). So d2's entry gives no 11-03 for `*`; its start 11-01 is
      // stated by the kept write after it, and is given.
      const days = await changesSince(0);
      const e = (days.changes as Any[]).find((x) => x.seq === d2.seq);
      expect(e?.fields["*"]?.map((x: Any) => x.valid.valid_to ?? "—")).toEqual(["—"]);
      expect(e?.fields["*"]?.map((x: Any) => x.valid.valid_from ?? "—")).toEqual(["2026-11-01"]);
      expect(e?.partially_deleted).toBe(true);
      // 11-03 is F's alone, and F is deleted: no entry gives it (d1's included).
      expect(daysOf(days.changes)).not.toContain("2026-11-03");
      // The same from a window that starts after the revoke's operation: the cells just before
      // it lie outside the window, and are read all the same.
      const late = (await changesSince(d1.seq)).changes as Any[];
      expect(late.map((x) => x.seq)).toEqual([d2.seq]);
      expect(late[0]?.fields["*"]?.map((x: Any) => x.valid.valid_to ?? "—")).toEqual(["—"]);
      expect(late[0]?.partially_deleted).toBe(true);
    },
    T,
  );
  it(
    "the check: a kept end a revoke's cell recorded again borrows is the giver's from just before the revoke",
    async () => {
      const a = await w("DELETED-A4 1 from 10-01", {
        intent: "insert",
        valid_from: "2026-10-01",
        set: { amount: "1" },
      });
      const entity = a.ops[0].target.entity as string;
      const f = await w("2 for 11-01 to 11-03", {
        intent: "update",
        entity,
        ver: a.ops[0].ver,
        valid_from: "2026-11-01",
        valid_to: "2026-11-03",
        set: { amount: "2" },
      });
      const gone = await w("gone", { intent: "revoke", entity, ver: f.ops[0].ver });
      const d1 = await deleteSources("DELETED-A4 1 from 10-01");
      expect(await revokeCells(entity, gone.seq)).toContainEqual({
        rec_from: d1.seq,
        vf: "2026-11-01",
        vt: "2026-11-03",
      });
      // By the spec, worked out by hand: the revoke's cell, recorded again by d1, ends at 11-03, an
      // end it does not state; just before the revoke's operation the cell with an end there is the
      // amount F wrote, an end F stated, and F is kept: given, in d1's entry. The check takes it
      // from the cells just before the revoke (just before d1, where the cell was recorded again,
      // no cell has an end at 11-03).
      const days = await daysInAsOf(entity);
      const e = (days.changes as Any[]).find((x) => x.seq === d1.seq);
      expect(daysOf(e)).toContain("2026-11-03");
      expect(await giverStates(entity, d1.seq, "all", "2026-11-03")).toBe(true);
    },
    T,
  );
  it(
    "a revoke's cell recorded again: its end goes with the cells just before the revoke's own operation, not the recording one's",
    async () => {
      // A (deleted) 1 from 10-01; X (kept) 2 for 11-01..11-03; F (deleted) 3 over X; the whole
      // entity revoked; A and F deleted together, which records the revoke's cell again as
      // 11-01..11-03. The end 11-03 the revoke does not state goes with the cells just before the
      // revoke (03-deletion «Version table»): F's, removed, so it is not given. X, kept, states the same
      // day, but only as an item under the revoke, and its own entry gives the day already: this
      // withholds more, leaks nothing (08-open-questions, the cases the test for an end withholds
      // more).
      const a = await w("DELETED-A5 1 from 10-01", {
        intent: "insert",
        valid_from: "2026-10-01",
        set: { amount: "1" },
      });
      const entity = a.ops[0].target.entity as string;
      const x = await w("2 for 11-01 to 11-03", {
        intent: "update",
        entity,
        ver: a.ops[0].ver,
        valid_from: "2026-11-01",
        valid_to: "2026-11-03",
        set: { amount: "2" },
      });
      const f = await w("DELETED-F5 3 for 11-01 to 11-03", {
        intent: "update",
        entity,
        ver: x.ops[0].ver,
        valid_from: "2026-11-01",
        valid_to: "2026-11-03",
        set: { amount: "3" },
      });
      const gone = await w("gone", { intent: "revoke", entity, ver: f.ops[0].ver });
      const d1 = await deleteSources("DELETED-A5 1 from 10-01", "DELETED-F5 3 for 11-01 to 11-03");
      // The revoke's cell, recorded again by d1 over X's 11-01..11-03 (A and F removed).
      expect(await revokeCells(entity, gone.seq)).toContainEqual({
        rec_from: d1.seq,
        vf: "2026-11-01",
        vt: "2026-11-03",
      });
      // By the spec, worked out by hand: the revoke's cell ends at 11-03, an end it does not state;
      // it goes with the cells that gave it just before the revoke (03-deletion «Version table»): F's,
      // an end F stated, its contribution taken away by d1: not given in d1's entry. X, kept, lies
      // under the revoke with the same end, but the items under it are looked at only where
      // nothing else gives the day. Just before d1, where the cell was recorded again, no cell
      // meets 11-03 (the revoke's cell then ran from 10-01 on): read there, X would give it.
      const r = await changesSince(0);
      const e = (r.changes as Any[]).find((c) => c.seq === d1.seq);
      expect(e?.fields["*"]).toBeDefined();
      expect(daysOf(e)).not.toContain("2026-11-03");
      expect(e?.partially_deleted).toBe(true);
    },
    T,
  );
  /**
   * A from 11-05; R revokes 11-03..11-09; W, from A's ver, a candidate over 11-01..11-07; the item
   * resolved by taking the previous: the existence written back over 11-03..11-07; then W's source
   * deleted. `until`, when given, is the W of a wider span (11-01..`until`).
   */
  const writtenBack = async (until = "2026-11-07") => {
    const a = await w("A3 1 from 11-05", {
      intent: "insert",
      valid_from: "2026-11-05",
      set: { amount: "1", note: "a" },
    });
    const entity = a.ops[0].target.entity as string;
    const r = await w("R gone 11-03 to 11-09", {
      intent: "revoke",
      entity,
      ver: a.ops[0].ver,
      valid_from: "2026-11-03",
      valid_to: "2026-11-09",
    });
    const said = `DELETED-W5 2 for 11-01 to ${until.slice(5)}`;
    await w(said, {
      intent: "update",
      entity,
      ver: a.ops[0].ver,
      valid_from: "2026-11-01",
      valid_to: until,
      set: { amount: "2" },
    });
    const back = await takeThePrevious();
    const d = await deleteSources(said);
    return { entity, r: r.seq as number, back, d: d.seq as number };
  };
  it(
    "an end a write-back cut, its interval block removed: not given in changes, the entries marked",
    async () => {
      const x = await writtenBack();
      // By the spec, worked out by hand: 11-07 is where the written-back existence ends, a
      // write-back's interval (03-deletion «Version table», a resolved end); its block has W among its
      // deps and is listed by d, confirmed after it: not given. 11-05 is A's stated start, kept.
      const days = await changesSince(0);
      const entry = (op: number) => (days.changes as Any[]).find((e) => e.seq === op);
      expect(entry(x.back)?.fields["*"]?.map((e: Any) => e.valid)).toEqual([
        { valid_from: "2026-11-05" },
      ]);
      expect(entry(x.d)?.fields["*"]?.map((e: Any) => e.valid)).toEqual([
        { valid_from: "2026-11-05" },
      ]);
      expect([entry(x.back)?.partially_deleted, entry(x.d)?.partially_deleted]).toEqual([
        true,
        true,
      ]);
      expect(entry(x.r)?.fields["*"]?.map((e: Any) => e.valid.valid_from)).toEqual(["2026-11-05"]);
      expect(daysOf(days.changes)).not.toContain("2026-11-07");
      expect(daysOf(days.changes)).not.toContain("2026-11-06");
    },
    T,
  );
  it(
    "as_of: an end a write-back cut, its interval block removed, is left out, A kept",
    async () => {
      const x = await writtenBack();
      // The same end read by record time at the resolution (the check that changes gives no day
      // as_of leaves out runs one way only, and cannot see this).
      const at = await asOf(x.entity, x.back);
      expect(daysOf(at)).not.toContain("2026-11-07");
      expect(daysOf(at)).toContain("2026-11-05");
      expect(at.partially_deleted).toBe(true);
    },
    T,
  );
  it(
    "a write-back reaching the revoke's own stated end: that end is given (R kept)",
    async () => {
      const x = await writtenBack("2026-11-10");
      // The written-back existence runs 11-03..11-09 (to R's end, W reaching past it): no revoke
      // cell is cut short at 11-09; R, kept, states it. Given everywhere.
      const days = await changesSince(0);
      const entry = (op: number) => (days.changes as Any[]).find((e) => e.seq === op);
      expect(entry(x.back)?.fields["*"]?.map((e: Any) => e.valid.valid_to)).toEqual(["2026-11-09"]);
      expect(entry(x.d)?.fields["*"]?.map((e: Any) => e.valid.valid_to)).toEqual(["2026-11-09"]);
    },
    T,
  );
  it(
    "a write-back's end, the revoke's cell recorded again by a later write: still not given",
    async () => {
      // As above, and after the resolution X fills 11-08..11-09 (kept): the revoke's cell is
      // recorded again, [11-07, 11-08), by X.
      const a = await w("A3 1 from 11-05", {
        intent: "insert",
        valid_from: "2026-11-05",
        set: { amount: "1", note: "a" },
      });
      const entity = a.ops[0].target.entity as string;
      await w("R gone 11-03 to 11-09", {
        intent: "revoke",
        entity,
        ver: a.ops[0].ver,
        valid_from: "2026-11-03",
        valid_to: "2026-11-09",
      });
      await w("DELETED-W6 2 for 11-01 to 11-07", {
        intent: "update",
        entity,
        ver: a.ops[0].ver,
        valid_from: "2026-11-01",
        valid_to: "2026-11-07",
        set: { amount: "2" },
      });
      const back = await takeThePrevious();
      const x = await w("X 3 for 11-08 to 11-09", {
        intent: "update",
        entity,
        ver: `v${back}.0`,
        valid_from: "2026-11-08",
        valid_to: "2026-11-09",
        set: { amount: "3", note: "x" },
      });
      const d = await deleteSources("DELETED-W6 2 for 11-01 to 11-07");
      // By the spec, by hand: 11-07 is the write-back's end, its block listed by d; X states
      // 11-08 and 11-09 itself, kept.
      const days = await changesSince(0);
      const entry = (op: number) => (days.changes as Any[]).find((e) => e.seq === op);
      expect(entry(back)?.fields["*"]?.map((e: Any) => e.valid)).toEqual([
        { valid_from: "2026-11-05" },
      ]);
      expect(entry(d.seq)?.fields["*"]?.map((e: Any) => e.valid.valid_to)).not.toContain(
        "2026-11-07",
      );
      expect(daysOf(entry(x.seq))).toEqual(expect.arrayContaining(["2026-11-08", "2026-11-09"]));
      expect(daysOf(days.changes)).not.toContain("2026-11-07");
    },
    T,
  );
  it(
    "a write-back's start, removed: not given; its end, the revoke's own, given",
    async () => {
      // A from 11-01; R revokes 11-03..11-09; W from A's ver over 11-05..11-12, a candidate; the
      // previous taken: the existence written back over 11-05..11-09, the revoke's cell [11-03, 11-05).
      const a = await w("A7 1 from 11-01", {
        intent: "insert",
        valid_from: "2026-11-01",
        set: { amount: "1", note: "a" },
      });
      const entity = a.ops[0].target.entity as string;
      await w("R gone 11-03 to 11-09", {
        intent: "revoke",
        entity,
        ver: a.ops[0].ver,
        valid_from: "2026-11-03",
        valid_to: "2026-11-09",
      });
      await w("DELETED-W7 2 for 11-05 to 11-12", {
        intent: "update",
        entity,
        ver: a.ops[0].ver,
        valid_from: "2026-11-05",
        valid_to: "2026-11-12",
        set: { amount: "2" },
      });
      const back = await takeThePrevious();
      const d = await deleteSources("DELETED-W7 2 for 11-05 to 11-12");
      // By the spec, by hand: 11-05 is W's stated start, where the write-back begins: its block
      // listed by d, not given; 11-09 is R's stated end, kept, given.
      const days = await changesSince(0);
      const entry = (op: number) => (days.changes as Any[]).find((e) => e.seq === op);
      for (const op of [back, d.seq])
        expect(entry(op)?.fields["*"]?.map((e: Any) => e.valid)).toEqual([
          { valid_to: "2026-11-09", valid_to_inclusive: "2026-11-08" },
        ]);
      expect(daysOf(days.changes)).not.toContain("2026-11-05");
    },
    T,
  );
  it(
    "a write-back's end a kept item states too: given",
    async () => {
      // A over 11-05..11-07, then B from 11-07 (kept); R revokes 11-03..11-09; W from B's ver over
      // 11-01..11-07, a candidate; the previous taken; W's source deleted.
      const a = await w("A8 1 for 11-05 to 11-07", {
        intent: "insert",
        valid_from: "2026-11-05",
        valid_to: "2026-11-07",
        set: { amount: "1", note: "a" },
      });
      const entity = a.ops[0].target.entity as string;
      const b = await w("B8 4 from 11-07", {
        intent: "update",
        entity,
        ver: a.ops[0].ver,
        valid_from: "2026-11-07",
        set: { amount: "4", note: "b" },
      });
      await w("R gone 11-03 to 11-09", {
        intent: "revoke",
        entity,
        ver: b.ops[0].ver,
        valid_from: "2026-11-03",
        valid_to: "2026-11-09",
      });
      await w("DELETED-W8 2 for 11-01 to 11-07", {
        intent: "update",
        entity,
        ver: b.ops[0].ver,
        valid_from: "2026-11-01",
        valid_to: "2026-11-07",
        set: { amount: "2" },
      });
      const back = await takeThePrevious();
      const d = await deleteSources("DELETED-W8 2 for 11-01 to 11-07");
      // By the spec, by hand: the resolution's and the deletion's `*` stretch [11-05, 11-07) end
      // where the write-back ends, and where A's stated end is too, kept: a row's end is withheld
      // only when every end on it is: given, in changes and as_of.
      const days = await daysInAsOf(entity);
      const entry = (op: number) => (days.changes as Any[]).find((e) => e.seq === op);
      for (const op of [back, d.seq])
        expect(entry(op)?.fields["*"]?.map((e: Any) => e.valid.valid_to)).toEqual(["2026-11-07"]);
      expect(daysOf(await asOf(entity, back))).toContain("2026-11-07");
    },
    T,
  );
  it(
    "a write-back restated by a first deletion, then removed by a second: each end by the block giving it then",
    async () => {
      // A from 11-05; R revokes 11-03..11-09; W1 over 11-01..11-07 and W2 over 11-01..11-08, both
      // from A's ver: one item, two candidates; the previous taken: the existence written back
      // over 11-03..11-08.
      const a = await w("A4 1 from 11-05", {
        intent: "insert",
        valid_from: "2026-11-05",
        set: { amount: "1", note: "a" },
      });
      const entity = a.ops[0].target.entity as string;
      await w("R gone 11-03 to 11-09", {
        intent: "revoke",
        entity,
        ver: a.ops[0].ver,
        valid_from: "2026-11-03",
        valid_to: "2026-11-09",
      });
      await w("DELETED-W41 2 for 11-01 to 11-07", {
        intent: "update",
        entity,
        ver: a.ops[0].ver,
        valid_from: "2026-11-01",
        valid_to: "2026-11-07",
        set: { amount: "2" },
      });
      await w("DELETED-W42 3 for 11-01 to 11-08", {
        intent: "update",
        entity,
        ver: a.ops[0].ver,
        valid_from: "2026-11-01",
        valid_to: "2026-11-08",
        set: { amount: "3" },
      });
      await takeThePrevious();
      const d1 = await deleteSources("DELETED-W42 3 for 11-01 to 11-08");
      // By the spec, by hand, after d1: the write-back is restated over 11-03..11-07 (W1 alone):
      // 11-08 was W2's alone, its block listed by d1: not given anywhere; 11-07, W1's stated end in
      // the restatement, kept: given in d1's entry.
      // (Ends only: 11-08 is also R's 11-09 less a day, `valid_to_inclusive`, kept.)
      const one = await changesSince(0);
      expect(daysOf(one.changes, false)).not.toContain("2026-11-08");
      expect(daysOf((one.changes as Any[]).find((e) => e.seq === d1.seq))).toContain("2026-11-07");
      await deleteSources("DELETED-W41 2 for 11-01 to 11-07");
      // After d2: the restatement is listed too: 11-07 given nowhere.
      const two = await changesSince(0);
      expect(daysOf(two.changes, false)).not.toContain("2026-11-08");
      expect(daysOf(two.changes, false)).not.toContain("2026-11-07");
    },
    T,
  );
  /**
   * A from 11-05 (S10); R revokes 11-03..11-09 (kept); W, from A's ver, a note over 11-01..11-07,
   * a candidate; A's source deleted: W takes effect, under R (the entity has no amount, which is
   * required, so it exists nowhere): R's cell is [11-03, 11-07), where W's note ends.
   */
  const underRevoke = async () => {
    const a = await w("DELETED-A9 1 from 11-05", {
      intent: "insert",
      valid_from: "2026-11-05",
      set: { amount: "1", note: "a" },
    });
    const entity = a.ops[0].target.entity as string;
    await w("R gone 11-03 to 11-09", {
      intent: "revoke",
      entity,
      ver: a.ops[0].ver,
      valid_from: "2026-11-03",
      valid_to: "2026-11-09",
    });
    await w("DELETED-W9 a note for 11-01 to 11-07", {
      intent: "update",
      entity,
      ver: a.ops[0].ver,
      valid_from: "2026-11-01",
      valid_to: "2026-11-07",
      set: { note: "lunch" },
    });
    const d1 = await deleteSources("DELETED-A9 1 from 11-05");
    return { entity, d1: d1.seq as number };
  };
  it(
    "the check: an end of a revoke's cell a kept field item under it states is given",
    async () => {
      const x = await underRevoke();
      // By the spec, by hand: 11-07 is W's stated end, its contribution kept: given; the check
      // must take it from W's item, which has no cell.
      const days = await daysInAsOf(x.entity);
      const e = (days.changes as Any[]).find((c) => c.seq === x.d1);
      expect(daysOf(e, false)).toContain("2026-11-07");
    },
    T,
  );
  it(
    "an end of a revoke's cell only a removed field item under it states: not given",
    async () => {
      await underRevoke();
      const d2 = await deleteSources("DELETED-W9 a note for 11-01 to 11-07");
      // By the spec, by hand: once W is removed 11-07 is a day only removed content states: not
      // given in d1's entry nor d2's; d2's `*` starts at R's own 11-03, kept.
      const days = await changesSince(0);
      const entry = (op: number) => (days.changes as Any[]).find((e) => e.seq === op);
      expect(entry(d2.seq)?.fields["*"]?.map((e: Any) => e.valid.valid_from)).toContain(
        "2026-11-03",
      );
      expect(daysOf(days.changes)).not.toContain("2026-11-07");
      expect(daysOf(days.changes)).not.toContain("2026-11-06");
    },
    T,
  );
  it(
    "the check: an end of a revoke's cell kept items under it give (an adopted candidate, an undo's write-backs) is given",
    async () => {
      // A from 10-01 (S10); R revokes 11-01..11-07; W from A's ver over 11-03..11-05, a candidate,
      // taken; that taking undone (write-backs registered only, uncovered), confirmed; A deleted:
      // R's cell is [11-03, 11-05), where the items under it lie.
      const a = await w("DELETED-A11 1 from 10-01", {
        intent: "insert",
        valid_from: "2026-10-01",
        set: { amount: "1", note: "a" },
      });
      const entity = a.ops[0].target.entity as string;
      await w("R gone 11-01 to 11-07", {
        intent: "revoke",
        entity,
        ver: a.ops[0].ver,
        valid_from: "2026-11-01",
        valid_to: "2026-11-07",
      });
      await w("W11 2 for 11-03 to 11-05", {
        intent: "update",
        entity,
        ver: a.ops[0].ver,
        valid_from: "2026-11-03",
        valid_to: "2026-11-05",
        set: { amount: "2", note: "w" },
      });
      const taken = await takeTheCandidate();
      const undo = await w("undo the take", {
        entity,
        ver: `v${taken}.0`,
        revert: { undo: taken },
      });
      const item = undo.ops[0].fields.amount[0].item as string;
      const detail = (await pending(s.store, ctx(), { id: item })) as Any;
      await resolve(s.store, ctx(), { id: item, item_ver: detail.item_ver, decision: "confirm" });
      const d = await deleteSources("DELETED-A11 1 from 10-01");
      // By the spec, by hand: 11-03 and 11-05 are the ends of the items under R there (the adopted
      // candidate's interval, the write-backs' interval), resolved, their blocks not listed: given.
      const days = await daysInAsOf(entity);
      const e = (days.changes as Any[]).find((c) => c.seq === d.seq);
      expect(e?.fields["*"]?.map((c: Any) => c.valid.valid_from)).toContain("2026-11-05");
    },
    T,
  );
  it(
    "a write under a revoke, undone (write-backs registered only), then removed: its ends nowhere",
    async () => {
      // The property's seed 11 class: A from 10-01 (removed); the whole entity revoked; W over
      // 11-01..11-03 under the revoke; W undone, its write-backs `uncovered`; A deleted: R's cell is
      // [11-01, 11-03), where W's items lie under it; then W deleted.
      const a = await w("DELETED-A16 1 from 10-01", {
        intent: "insert",
        valid_from: "2026-10-01",
        set: { amount: "1" },
      });
      const entity = a.ops[0].target.entity as string;
      const r = await w("gone", { intent: "revoke", entity, ver: a.ops[0].ver });
      const ww = await w("DELETED-W16 2 for 11-01 to 11-03", {
        intent: "update",
        entity,
        ver: r.ops[0].ver,
        valid_from: "2026-11-01",
        valid_to: "2026-11-03",
        set: { amount: "2" },
      });
      await w("undo W", {
        entity,
        ver: ww.ops[0].ver,
        revert: { undo: ww.seq },
        acknowledge: ["overwrite"],
      });
      const d1 = await deleteSources("DELETED-A16 1 from 10-01");
      expect(await revokeCells(entity, r.seq)).toContainEqual({
        rec_from: d1.seq,
        vf: "2026-11-01",
        vt: "2026-11-03",
      });
      // By the spec, by hand: W kept, its stated ends are given (the check takes them from W's
      // items under the revoke); once W is removed they are a removed write's only: nowhere.
      const one = await daysInAsOf(entity);
      const e = (one.changes as Any[]).find((c) => c.seq === d1.seq);
      expect(daysOf(e, false)).toEqual(expect.arrayContaining(["2026-11-01", "2026-11-03"]));
      await deleteSources("DELETED-W16 2 for 11-01 to 11-03");
      const two = await daysInAsOf(entity);
      expect(daysOf(two.changes)).not.toContain("2026-11-01");
      expect(daysOf(two.changes)).not.toContain("2026-11-03");
      expect((two.changes as Any[]).every((c) => c.partially_deleted === true)).toBe(true);
    },
    T,
  );
  it(
    "the fallback does not outvote the cells just before a revoke",
    async () => {
      // X from 11-05 (kept); A from 11-05 over it (S11); the whole entity revoked; A deleted: the
      // revoke's ends go with the cells just before it, A's, taken: not given, though X (in
      // effect, superseded) has the same start.
      const xw = await w("X 5 from 11-05", {
        intent: "insert",
        valid_from: "2026-11-05",
        set: { amount: "5", note: "x" },
      });
      const entity = xw.ops[0].target.entity as string;
      const a = await w("DELETED-A10 6 from 11-05", {
        intent: "update",
        entity,
        ver: xw.ops[0].ver,
        valid_from: "2026-11-05",
        set: { amount: "6", note: "a" },
      });
      const r = await w("gone", { intent: "revoke", entity, ver: a.ops[0].ver });
      await deleteSources("DELETED-A10 6 from 11-05");
      const days = await changesSince(0);
      const e = (days.changes as Any[]).find((c) => c.seq === r.seq);
      expect(e?.fields["*"]?.map((c: Any) => c.valid)).toEqual([{}]);
    },
    T,
  );
  it(
    "a revoke of the whole entity over a kept insert: its start is given",
    async () => {
      const a = await w("5000 from october", {
        intent: "insert",
        valid_from: "2026-10-01",
        set: { amount: "5000" },
      });
      const entity = a.ops[0].target.entity as string;
      // A deletion elsewhere in the tenant, so that ends are judged at all.
      const b = await w("DELETED note for 11-10 to 11-20", {
        intent: "update",
        entity,
        ver: a.ops[0].ver,
        valid_from: "2026-11-10",
        valid_to: "2026-11-20",
        set: { note: "SECRET-note" },
      });
      const c = await w("gone", { intent: "revoke", entity, ver: b.ops[0].ver });
      await deleteSources("DELETED note for 11-10 to 11-20");
      const r = await daysInAsOf(entity);
      const revoke = (r.changes as Any[]).find((e) => e.seq === c.seq);
      expect(revoke.fields["*"]).toEqual([
        { before: true, after: false, valid: { valid_from: "2026-10-01", valid_to: null } },
      ]);
      expect(text(r)).not.toContain("SECRET");
    },
    T,
  );
  it(
    "a deleted insert, then two revokes of the whole entity (a property counterexample)",
    async () => {
      const a = await w("DELETED 5000 from october", {
        intent: "insert",
        valid_from: "2026-10-01",
        set: { amount: "SECRET-5000" },
      });
      const entity = a.ops[0].target.entity as string;
      const b = await w("gone", { intent: "revoke", entity, ver: a.ops[0].ver });
      await w("gone again", { intent: "revoke", entity, ver: b.ops[0].ver });
      await deleteSources("DELETED 5000 from october");
      const r = await daysInAsOf(entity);
      expect(daysOf(r.changes)).not.toContain("2026-10-01");
      expect(text(r)).not.toContain("SECRET");
      // Every end here is removed content's; the entries are still there, marked.
      expect((r.changes as Any[]).length).toBeGreaterThan(0);
      expect(
        (r.changes as Any[])
          .filter((e) => e.intent === "revoke")
          .every((e) => e.partially_deleted === true),
      ).toBe(true);
    },
    T,
  );
  it(
    "nine revokes of the whole entity over a deleted insert: the walk back reaches the insert",
    async () => {
      const a = await w("DELETED 5000 from october", {
        intent: "insert",
        valid_from: "2026-10-01",
        set: { amount: "SECRET-5000" },
      });
      const entity = a.ops[0].target.entity as string;
      let ver = a.ops[0].ver;
      for (let i = 0; i < 9; i++)
        ver = (await w(`gone ${i}`, { intent: "revoke", entity, ver })).ops[0].ver;
      await deleteSources("DELETED 5000 from october");
      const r = await daysInAsOf(entity);
      expect(daysOf(r.changes)).not.toContain("2026-10-01");
      expect(text(r)).not.toContain("SECRET");
      // Every end here is removed content's; the entries are still there, marked.
      expect((r.changes as Any[]).length).toBeGreaterThan(0);
      expect(
        (r.changes as Any[])
          .filter((e) => e.intent === "revoke")
          .every((e) => e.partially_deleted === true),
      ).toBe(true);
    },
    T,
  );
});

describe("changes: a revoke taken away, its gap since restored by a write of one field", () => {
  // As in interval-ends-as-of.test.ts: a revoke with an interval and its own words; a later write of
  // `amount` over its gap, confirmed; the revoke's words then deleted, pending. Only the revoke
  // states its days, and its cell is gone where `amount` restored existence: no entry gives them.
  const revokedThenFilled = async (
    fillTo: string,
    deleted = "DELETED none from 11-10 to 11-20",
  ) => {
    const a = await w("5000 from october, a note", {
      intent: "insert",
      valid_from: "2026-10-01",
      set: { amount: "5000", note: "n" },
    });
    const entity = a.ops[0].target.entity as string;
    const r = await w("DELETED none from 11-10 to 11-20", {
      intent: "revoke",
      entity,
      ver: a.ops[0].ver,
      valid_from: "2026-11-10",
      valid_to: "2026-11-20",
    });
    const u: Any = await w("FILL 6000 from 11-05", {
      intent: "update",
      entity,
      ver: r.ops[0].ver,
      valid_from: "2026-11-05",
      valid_to: fillTo,
      set: { amount: "6000" },
    });
    const item = u.pending?.[0]?.id as string;
    const d = (await pending(s.store, ctx(), { id: item })) as Any;
    await resolve(s.store, ctx(), { id: item, decision: "confirm", item_ver: d.item_ver } as never);
    const del = await deleteSource(deleted);
    return { entity, deletion: del.seq as number };
  };
  const entryAt = (r: Any, seq: number) => (r.changes as Any[]).find((e) => e.seq === seq);

  it(
    "the gap filled whole: no entry gives the revoke's days; the deletion's entry is marked",
    async () => {
      const { deletion } = await revokedThenFilled("2026-11-25");
      const r = await changesSince(0);
      expect(daysOf(r)).not.toContain("2026-11-10");
      expect(daysOf(r)).not.toContain("2026-11-20");
      expect(entryAt(r, deletion)?.partially_deleted).toBe(true);
    },
    T,
  );

  it(
    "the revoke kept, the write that filled its gap deleted: its entry gives the revoke's days",
    async () => {
      // The revoke's words state 11-10 and 11-20 and are kept; the fill is removed. On the fill's
      // own entry the revoke votes beside the other ends there (03-deletion «Version table»), so 11-20,
      // which only the revoke states there, is given.
      await revokedThenFilled("2026-11-20", "FILL 6000 from 11-05");
      const r = await changesSince(0);
      const fill = (r.changes as Any[]).filter((e) => e.intent === "update").at(-1);
      expect(daysOf(fill)).toContain("2026-11-20");
    },
    T,
  );

  it(
    "the gap filled in part: no entry gives the revoke's start",
    async () => {
      const { deletion } = await revokedThenFilled("2026-11-15");
      const r = await changesSince(0);
      expect(daysOf(r)).not.toContain("2026-11-10");
      expect(entryAt(r, deletion)?.partially_deleted).toBe(true);
    },
    T,
  );
});

describe("changes: an executed deletion's entry at c, another deletion pending", () => {
  it(
    "the stretches at c give no day only the pending deletion's content states",
    async () => {
      // 5000 from 10-01; a note from 10-15 (S1); 4000 for 11-10..11-20 (S2). S1 deleted, then S2;
      // the first deletion executed. Its entry at c gives the fields' stretches after it, each end
      // judged as any entry's (03-deletion «Version table»): 11-10 and 11-20 only S2 states, and S2's
      // deletion is pending, so they are not given, as as_of at that operation leaves them out.
      const a = await w("5000 from october", {
        intent: "insert",
        valid_from: "2026-10-01",
        set: { amount: "5000" },
      });
      const entity = a.ops[0].target.entity as string;
      const n1 = await w("DEL1 a note from 10-15", {
        intent: "update",
        entity,
        ver: a.ops[0].ver,
        valid_from: "2026-10-15",
        set: { note: "x" },
      });
      await w("DEL2 4000 for 11-10 to 11-20", {
        intent: "update",
        entity,
        ver: n1.ops[0].ver,
        valid_from: "2026-11-10",
        valid_to: "2026-11-20",
        set: { amount: "4000" },
      });
      const d1 = await deleteSource("DEL1 a note from 10-15");
      await deleteSource("DEL2 4000 for 11-10 to 11-20");
      await executeDeletion(s.store, anchor, {
        tenant: TENANT as never,
        id: d1.deletion.id,
        now: ctx().now,
      });
      const c = d1.seq as number;
      const r = await changesSince(0);
      const atC = (r.changes as Any[]).filter((e) => e.seq === c);
      expect(atC.length).toBeGreaterThan(0);
      expect(daysOf(atC)).not.toContain("2026-11-10");
      expect(daysOf(atC)).not.toContain("2026-11-20");
      expect(daysOf(await asOf(entity, c))).not.toContain("2026-11-10");
    },
    T,
  );
});

describe("changes: a revoke over no existence, a removed write starting at its day", () => {
  // The row from 11-05; a revoke 11-01..11-03, where the row does not exist, so it holds no cell;
  // then `amount` from 11-01, its words deleted, pending. 11-01 is that write's start: the `note`
  // cell no contribution gave starts there only because the write's existence does, and the revoke
  // cuts nothing there. So only removed content states 11-01, and the deletion's entry does not give
  // it (03-deletion «Version table», "Who gave an end decides"; the decision on interval ends of deleted
  // content, §1). Red now: after the deletion nothing meets 11-01, and the revoke's interval votes
  // there all the same (read/ends.ts `cutVotes`, through `sideVote`), so the side after gives it.
  it(
    "the deletion's entry does not give the removed write's start, which the revoke's interval shares",
    async () => {
      const a = await w("5000 from 11-05, a note", {
        intent: "insert",
        valid_from: "2026-11-05",
        set: { amount: "5000", note: "n" },
      });
      const entity = a.ops[0].target.entity as string;
      const r = await w("none from 11-01 to 11-03", {
        intent: "revoke",
        entity,
        ver: a.ops[0].ver,
        valid_from: "2026-11-01",
        valid_to: "2026-11-03",
      });
      const u: Any = await w("DELETED 6000 from 11-01", {
        intent: "update",
        entity,
        ver: r.ops[0].ver,
        valid_from: "2026-11-01",
        set: { amount: "6000" },
      });
      const item = u.pending?.[0]?.id as string | undefined;
      if (item !== undefined) {
        const d = (await pending(s.store, ctx(), { id: item })) as Any;
        await resolve(s.store, ctx(), {
          id: item,
          decision: "confirm",
          item_ver: d.item_ver,
        } as never);
      }
      const del = await deleteSource("DELETED 6000 from 11-01");
      const ch = await changesSince(0);
      const entry = (ch.changes as Any[]).find((e) => e.seq === del.seq);
      expect(entry?.partially_deleted).toBe(true);
      expect(daysOf(entry)).not.toContain("2026-11-01");
      expect(text(ch)).not.toContain("6000");
    },
    T,
  );
});

describe("changes: an executed deletion's entry at c, a field unchanged where another changes", () => {
  it(
    "a field's stretches at c run together where its value does not change",
    async () => {
      // 5000 and a note "x" from 11-05; the note "y" from 11-07 (kept); 4000 for 11-05..11-09
      // (DEL1), deleted and the deletion executed. At c `amount` is 5000 from 11-05 on: one
      // stretch, as any entry gives a field's (04-contract «changes and the stretches an executed deletion erased»). 11-07
      // is the note's change only; it is no end of `amount`'s.
      const a = await w("5000 and a note from 11-05", {
        intent: "insert",
        valid_from: "2026-11-05",
        set: { amount: "5000", note: "x" },
      });
      const entity = a.ops[0].target.entity as string;
      const n = await w("a note y from 11-07", {
        intent: "update",
        entity,
        ver: a.ops[0].ver,
        valid_from: "2026-11-07",
        set: { note: "y" },
      });
      await w("DEL1 4000 for 11-05 to 11-09", {
        intent: "update",
        entity,
        ver: n.ops[0].ver,
        valid_from: "2026-11-05",
        valid_to: "2026-11-09",
        set: { amount: "4000" },
      });
      const d1 = await deleteSource("DEL1 4000 for 11-05 to 11-09");
      await executeDeletion(s.store, anchor, {
        tenant: TENANT as never,
        id: d1.deletion.id,
        now: ctx().now,
      });
      const c = d1.seq as number;
      const atC = ((await changesSince(0)).changes as Any[]).filter((e) => e.seq === c);
      expect(atC).toHaveLength(1);
      expect(atC[0].fields.amount).toEqual([
        { after: "5000", valid: { valid_from: "2026-11-05", valid_to: null } },
      ]);
      expect(atC[0].fields.note).toHaveLength(2);
    },
    T,
  );
});

describe("as_of: a stretch of kept content with only values of null", () => {
  it(
    "is listed: a kept null is a value given, and nothing in it is withheld",
    async () => {
      // A table with no required field: a note from 10-01; the note cleared from 10-10, kept; a
      // tag for 10-05..10-20, removed. After 10-20 the stretch holds the kept clear's null and no
      // tag: nothing in it is withheld, so it is listed (03-deletion «Version table»: only a stretch whose
      // values are all withheld and whose own item's start is withheld is not listed). Its start,
      // stated only by the removed write, is left out.
      const a = await w("a note from october", {
        table: "notes",
        intent: "insert",
        valid_from: "2026-10-01",
        set: { note: "n" },
      });
      const entity = a.ops[0].target.entity as string;
      const b = await w("the note cleared from 10-10", {
        table: "notes",
        intent: "update",
        entity,
        ver: a.ops[0].ver,
        valid_from: "2026-10-10",
        set: { note: null },
      });
      const x = await w("DELETED a tag for 10-05 to 10-20", {
        table: "notes",
        intent: "update",
        entity,
        ver: b.ops[0].ver,
        valid_from: "2026-10-05",
        valid_to: "2026-10-20",
        set: { tag: "SECRET-x" },
      });
      await deleteSource("DELETED a tag for 10-05 to 10-20");
      const r = (await history(s.store, ctx(), {
        table: "notes",
        entity,
        mode: "as_of",
        as_of: x.seq,
      })) as Any;
      expect(text(r)).not.toContain("SECRET");
      const last = (r.rows as Any[]).at(-1);
      expect(last.valid_to).toBeNull();
      expect(last.values).toEqual({ note: null, tag: null });
      expect("valid_from" in last).toBe(false);
    },
    T,
  );
});
