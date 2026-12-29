// `history` `as_of` on a state entity when an end of a stretch came from content a deletion still
// pending removed (the decision on interval ends of deleted content; 03-data-model/03-deletion
// «Version table»; 04-contract `history`): the end is left out and the stretch marked; a stretch with
// nothing left is not listed; a business time condition only a withheld end could decide does not
// hit; the stretches whose start is withheld come after the others and page by an ordinal; the
// result says something was left out. On real deletions; fictional names.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  confirmDeletion,
  createOpsContext,
  createTenant,
  history,
  pending,
  policySet,
  previewDeletion,
  query,
  readBufferOf,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { registerActors, revokeItems } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { cancelDeletion, confirmDeletion as confirmByFixture } from "./testing/deletion.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"3".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const AGENT = `ci_${"2".repeat(26)}`;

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
const ctx = (actor = USER) =>
  createOpsContext({
    tenant: TENANT,
    actor,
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
const w = (words: string | string[], op: Record<string, unknown>, actor = USER): Promise<Any> =>
  write(s.store, ctx(actor), {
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
const compiledOf = (name: string) =>
  s.store.read(async (tx) => {
    const r = await tx.query<{ body: string; slot_id: string }>(
      `SELECT c.body, v.slot_id FROM schema_versions v
       JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled' WHERE v.state = 'current'`,
    );
    const tables = JSON.parse(r.rows[0]?.body as string).tables as Any[];
    return { table: tables.find((t) => t.name === name), slot: r.rows[0]?.slot_id as string };
  });

async function deleteSource(words: string): Promise<Any> {
  const { binding } = await previewDeletion(s.store, { sources: [(await sourceOf(words)).id] });
  return confirmDeletion(s.store, anchor, ctx(), { binding, handle: `dc_${++n}` });
}
async function cancel(del: Any, entity: string, words: string) {
  const compiled = await compiledOf("budget");
  await cancelDeletion(s.store, {
    slot: compiled.slot,
    table: compiled.table,
    row: entity,
    sources: [(await sourceOf(words)).seq],
    id: del.deletion.id,
    actor: USER,
    now: ctx().now,
  });
}

/** The write's pending item confirmed, when it has one; else the write. */
async function confirmFirst(wr: Any): Promise<Any> {
  const item = wr.pending?.[0]?.id as string | undefined;
  if (item === undefined) return wr;
  const d: Any = await pending(s.store, ctx(), { id: item });
  return resolve(s.store, ctx(), { id: item, decision: "confirm", item_ver: d.item_ver } as never);
}

const asOf = (entity: string, op: number, more: Record<string, unknown> = {}): Promise<Any> =>
  history(s.store, ctx(), {
    table: "budget",
    entity,
    mode: "as_of",
    as_of: op,
    ...more,
  }) as Promise<Any>;
/** Each row's start, end, amount and mark; an end left out is "—", not null. */
const shape = (r: Any) =>
  (r.rows as Any[]).map((x) => [
    "valid_from" in x ? x.valid_from : "—",
    "valid_to" in x ? x.valid_to : "—",
    x.values.amount ?? "·",
    x.marks?.partially_deleted === true,
  ]);
const daysIn = (r: Any) => text(r.rows);

beforeAll(async () => {
  s = await openReusable("saveslot-interval-ends-as-of-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  s.buffered(false);
  minute = 0;
  dir = mkdtempSync(join(tmpdir(), "saveslot-interval-ends-as-of-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version: null, timezone: "UTC", tables: [BUDGET] },
  });
}, T);
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** #1 5000 from 10-01; then `then`, its words deleted later. */
async function base() {
  const a = await w("5000 from october", {
    intent: "insert",
    valid_from: "2026-10-01",
    set: { amount: "5000" },
  });
  return { a, entity: a.ops[0].target.entity as string, ver: a.ops[0].ver as string };
}

describe("an end from deleted content, read by record time", () => {
  it(
    "a default end stopping at a removed write's change point: two stretches, the second's end left out; back after a cancellation",
    async () => {
      const { entity, ver } = await base();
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
      const before = await asOf(entity, c.seq);
      expect(shape(before)).toEqual([
        ["2026-10-01", "2026-11-10", "5000", false],
        ["2026-11-10", "2026-11-20", "3000", false],
        ["2026-11-20", null, "SECRET-4000", false],
      ]);
      expect(before).not.toHaveProperty("partially_deleted");
      const del = await deleteSource("DELETED 4000 from 11-20");
      const r = await asOf(entity, c.seq);
      // 11-20 was the removed write's: not the 3000's end, nor a third stretch's start.
      expect(shape(r)).toEqual([
        ["2026-10-01", "2026-11-10", "5000", false],
        ["2026-11-10", "—", "3000", true],
      ]);
      expect(r.rows[1]).not.toHaveProperty("valid_to_inclusive");
      expect(daysIn(r)).not.toContain("2026-11-20");
      expect(daysIn(r)).not.toContain("SECRET");
      expect(r.partially_deleted).toBe(true);
      await cancel(del, entity, "DELETED 4000 from 11-20");
      expect(shape(await asOf(entity, c.seq))).toEqual(shape(before));
    },
    T,
  );

  it(
    "a removed write's stated end, open: left out, not null, and no valid_to_inclusive",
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
      // Over the removed write's change point at 11-01: high impact, confirmed.
      const c = await w("3000 for october's second half", {
        intent: "update",
        entity,
        ver: b.ops[0].ver,
        valid_from: "2026-10-15",
        valid_to: "2026-11-10",
        set: { amount: "3000" },
      });
      const item = c.pending?.[0]?.id as string;
      const d: Any = await pending(s.store, ctx(), { id: item });
      const ok: Any = await resolve(s.store, ctx(), {
        id: item,
        decision: "confirm",
        item_ver: d.item_ver,
      } as never);
      await deleteSource("DELETED 4000 from 11-01 on");
      const r = await asOf(entity, ok.write?.seq ?? ok.seq);
      // Its value is left out, but its start is the 3000's stated end: listed, with no end.
      expect(shape(r)).toEqual([
        ["2026-10-01", "2026-10-15", "5000", false],
        ["2026-10-15", "2026-11-10", "3000", false],
        ["2026-11-10", "—", "·", true],
      ]);
      expect(r.rows[2]).not.toHaveProperty("valid_to_inclusive");
      expect(daysIn(r)).not.toContain("2026-11-01");
    },
    T,
  );

  it(
    "an end both neighbours state, one of them removed: given",
    async () => {
      const a = await w("5000 for october to 11-20", {
        intent: "insert",
        valid_from: "2026-10-01",
        valid_to: "2026-11-20",
        set: { amount: "5000" },
      });
      const entity = a.ops[0].target.entity as string;
      const b = await w("DELETED 4000 from 11-20", {
        intent: "update",
        entity,
        ver: a.ops[0].ver,
        valid_from: "2026-11-20",
        set: { amount: "SECRET-4000" },
      });
      await deleteSource("DELETED 4000 from 11-20");
      const r = await asOf(entity, b.seq);
      // 11-20 is #1's own stated end too: given as #1's end (an end is judged by its point).
      expect(shape(r)[0]).toEqual(["2026-10-01", "2026-11-20", "5000", false]);
      // The removed write's own stretch: whether it is listed goes with its own item (decision §1,
      // §2): its value and its own start are withheld, so it is not listed, though #1 states the
      // day; listing it would show that something began there.
      expect(r.rows).toHaveLength(1);
      expect(text(r)).not.toContain("SECRET");
    },
    T,
  );

  it(
    "a row of two fields: an end only one field's removed write gave is given when the other field changes there too",
    async () => {
      const { entity, ver } = await base();
      const b = await w("DELETED 4000 from 11-01", {
        intent: "update",
        entity,
        ver,
        valid_from: "2026-11-01",
        set: { amount: "SECRET-4000" },
      });
      const c = await w("a note from 11-01", {
        intent: "update",
        entity,
        ver: b.ops[0].ver,
        valid_from: "2026-11-01",
        set: { note: "kept" },
      });
      await deleteSource("DELETED 4000 from 11-01");
      const r = await asOf(entity, c.seq);
      expect(shape(r)).toEqual([
        ["2026-10-01", "2026-11-01", "5000", false],
        ["2026-11-01", null, "·", true],
      ]);
    },
    T,
  );

  it(
    "a corrected span's start, resolved at a removed write's change point: left out with the end before it",
    async () => {
      const { entity, ver } = await base();
      const b = await w("DELETED 4000 from 11-05", {
        intent: "update",
        entity,
        ver,
        valid_from: "2026-11-05",
        set: { amount: "SECRET-4000" },
      });
      // A correct with no interval: the stretch holding now (11-10), from 11-05.
      const c = await w("it is 4500", {
        intent: "correct",
        entity,
        ver: b.ops[0].ver,
        set: { amount: "4500" },
      });
      await deleteSource("DELETED 4000 from 11-05");
      const r = await asOf(entity, c.seq);
      // Its end too: open as resolved, the block holding both ends listed (a resolved end is
      // judged by its block: withheld more, as the decision says, §1).
      expect(shape(r)).toEqual([
        ["2026-10-01", "—", "5000", true],
        ["—", "—", "4500", true],
      ]);
      expect(daysIn(r)).not.toContain("2026-11-05");
    },
    T,
  );

  it(
    "a revoke given a start only, its end resolved at a removed write's change point: left out",
    async () => {
      const { entity, ver } = await base();
      const b = await w("DELETED 4000 from 11-20", {
        intent: "update",
        entity,
        ver,
        valid_from: "2026-11-20",
        set: { amount: "SECRET-4000" },
      });
      const c = await w("none from 11-10", {
        intent: "revoke",
        entity,
        ver: b.ops[0].ver,
        valid_from: "2026-11-10",
      });
      await deleteSource("DELETED 4000 from 11-20");
      const r = await asOf(entity, c.seq);
      // The gap's start is the revoke's own; its end (and the next stretch's start) were 11-20.
      expect(shape(r)[0]).toEqual(["2026-10-01", "2026-11-10", "5000", false]);
      expect(daysIn(r)).not.toContain("2026-11-20");
    },
    T,
  );

  it(
    "two deletions: an end the first restated is given after it, and not once the second removes what it stops at",
    async () => {
      const { entity, ver } = await base();
      const b = await w("ONE 4000 from 11-20", {
        intent: "update",
        entity,
        ver,
        valid_from: "2026-11-20",
        set: { amount: "4000" },
      });
      const c = await w("TWO 2000 from 12-01", {
        intent: "update",
        entity,
        ver: b.ops[0].ver,
        valid_from: "2026-12-01",
        set: { amount: "2000" },
      });
      const d = await w("3000 from 11-10", {
        intent: "update",
        entity,
        ver: c.ops[0].ver,
        valid_from: "2026-11-10",
        set: { amount: "3000" },
      });
      // The first deletion restates #4's end: it stops at #3's 12-01 now.
      const d1 = await deleteSource("ONE 4000 from 11-20");
      const after1 = await asOf(entity, d1.seq);
      expect(shape(after1)).toContainEqual(["2026-11-10", "2026-12-01", "3000", false]);
      await deleteSource("TWO 2000 from 12-01");
      const after2 = await asOf(entity, d1.seq);
      // The cell the first deletion recorded is given by its restatement, which the second lists:
      // its value is withheld as well (03-deletion «Version table»), and its end with it.
      expect(shape(after2)).toContainEqual(["2026-11-10", "—", "·", true]);
      expect(daysIn(after2)).not.toContain("2026-12-01");
      expect(d.seq).toBeGreaterThan(0);
    },
    T,
  );

  it(
    "a cell a first deletion recorded, its interval's block listed by a second: the end it gives is left out",
    async () => {
      const { entity, ver } = await base();
      const y = await w("TWO 2000 from 12-01", {
        intent: "update",
        entity,
        ver,
        valid_from: "2026-12-01",
        set: { amount: "2000" },
      });
      // Its end resolved at #2's 12-01 (its interval block has #2 among its deps).
      const x = await w("3000 from 11-10", {
        intent: "update",
        entity,
        ver: y.ops[0].ver,
        valid_from: "2026-11-10",
        set: { amount: "3000" },
      });
      await w("ONE 9 for 11-15 to 12-01", {
        intent: "update",
        entity,
        ver: x.ops[0].ver,
        valid_from: "2026-11-15",
        valid_to: "2026-12-01",
        set: { amount: "9" },
      });
      // The first deletion records #3's cell over 11-15..12-01 again, given by #3's own interval
      // block (#4 is not among its deps: no restatement).
      const d1 = await deleteSource("ONE 9 for 11-15 to 12-01");
      const cells = await s.store.read(async (tx) => {
        const t = (
          await tx.query<{ t: string }>(
            "SELECT table_name AS t FROM information_schema.tables WHERE table_name LIKE '%\\_\\_ver' AND table_name LIKE 't\\_%'",
          )
        ).rows[0]?.t;
        return (
          await tx.query<{ vf: string; vt: string }>(
            `SELECT v.valid_from::text AS vf, v.valid_to::text AS vt FROM "${t}" v
             WHERE v.row_id = $1 AND v.field_id <> 'existence' AND v.rec_from = $2
               AND (SELECT e.op FROM log_events e WHERE e.seq = v.src_event) = $3`,
            [entity, d1.seq, x.seq],
          )
        ).rows;
      });
      expect(cells.map((c) => c.vt)).toContain("2026-12-01");
      expect(shape(await asOf(entity, d1.seq))).toContainEqual([
        "2026-11-10",
        "2026-12-01",
        "3000",
        false,
      ]);
      // The second deletion lists #3's interval block (deletion_seq > the cell's rec_from, d1):
      // read as of d1, the end that cell gives is withheld (03-deletion «Version table»), #3's value kept.
      await deleteSource("TWO 2000 from 12-01");
      const after2 = await asOf(entity, d1.seq);
      expect(shape(after2)).toContainEqual(["2026-11-10", "—", "3000", true]);
      expect(daysIn(after2)).not.toContain("2026-12-01");
    },
    T,
  );

  it(
    "only the value's evidence deleted, the sentence stating the dates kept: the dates are not given either",
    async () => {
      const { entity, ver } = await base();
      const b = await write(s.store, ctx(), {
        sv: 1,
        evidence: [
          { kind: "user_message", text: "DELETED the amount is 4000" },
          { kind: "user_message", text: "for 11-10 to 11-20" },
        ],
        idempotency_key: `k-${++n}`,
        ops: [
          {
            table: "budget",
            intent: "update",
            entity,
            ver,
            valid_from: "2026-11-10",
            valid_to: "2026-11-20",
            set: { amount: "SECRET-4000" },
            evidence_by_field: { amount: [0], valid: [1] },
          },
        ],
      } as never);
      await deleteSource("DELETED the amount is 4000");
      const r = await asOf(entity, (b as Any).seq);
      expect(daysIn(r)).not.toContain("2026-11-10");
      expect(daysIn(r)).not.toContain("2026-11-20");
    },
    T,
  );
  it(
    "a write with no interval: its start `now` is stated and given, its end resolved at a removed write's change point is left out",
    async () => {
      const { entity, ver } = await base();
      const b = await w("DELETED 4000 from 11-20", {
        intent: "update",
        entity,
        ver,
        valid_from: "2026-11-20",
        set: { amount: "SECRET-4000" },
      });
      // Now is 11-10: the head says from `now`, to `next_change` (11-20, the removed write's).
      const c = await w("3000 now", {
        intent: "update",
        entity,
        ver: b.ops[0].ver,
        set: { amount: "3000" },
      });
      await deleteSource("DELETED 4000 from 11-20");
      const r = await asOf(entity, c.seq);
      expect(shape(r)).toEqual([
        ["2026-10-01", "2026-11-10", "5000", false],
        ["2026-11-10", "—", "3000", true],
      ]);
      expect(daysIn(r)).not.toContain("2026-11-20");
    },
    T,
  );

  it(
    "an undo whose write-back stops at a removed write's start: neither the date nor the value",
    async () => {
      const { entity, ver } = await base();
      const b = await w("DELETED 4000 from 11-20", {
        intent: "update",
        entity,
        ver,
        valid_from: "2026-11-20",
        set: { amount: "SECRET-4000" },
      });
      // Over the removed write's change point at 11-20: high impact, confirmed.
      const c0 = await w("3000 for 11-01 to 12-01", {
        intent: "update",
        entity,
        ver: b.ops[0].ver,
        valid_from: "2026-11-01",
        valid_to: "2026-12-01",
        set: { amount: "3000" },
      });
      const c = await confirmFirst(c0);
      const cSeq = c.write?.seq ?? c.seq;
      const cur: Any = await query(s.store, ctx(), { table: "budget" } as never);
      const d0: Any = await write(s.store, ctx(), {
        sv: 1,
        evidence: [{ kind: "user_message", text: "undo that" }],
        idempotency_key: `k-${++n}`,
        ops: [
          {
            table: "budget",
            intent: "update",
            entity,
            ver: cur.rows[0].ver,
            revert: { undo: cSeq },
          },
        ],
      } as never);
      const d = await confirmFirst(d0);
      const dSeq = d.write?.seq ?? d.seq;
      // The write-back gives 5000 back to 11-20 and the removed write's value from there.
      expect(shape(await asOf(entity, dSeq))).toEqual([
        ["2026-10-01", "2026-11-20", "5000", false],
        ["2026-11-20", null, "SECRET-4000", false],
      ]);
      await deleteSource("DELETED 4000 from 11-20");
      const r = await asOf(entity, dSeq);
      expect(shape(r)).toEqual([["2026-10-01", "—", "5000", true]]);
      expect(daysIn(r)).not.toContain("2026-11-20");
      expect(daysIn(r)).not.toContain("SECRET");
    },
    T,
  );
});

describe("a business time condition, the order and the pages", () => {
  it(
    "valid_at in a stretch whose end is left out: no hit, and the result says so, empty or not",
    async () => {
      const { entity, ver } = await base();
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
      // 11-15 is before 11-20, but only the withheld end could say so.
      const r = await asOf(entity, c.seq, { valid_at: "2026-11-15" });
      expect(r.rows).toEqual([]);
      expect(r.partially_deleted).toBe(true);
      // A day the given ends decide: hit, as ever.
      const k = await asOf(entity, c.seq, { valid_at: "2026-10-15" });
      expect(shape(k)).toEqual([["2026-10-01", "2026-11-10", "5000", false]]);
      // Asked day after day, no answer tells where the withheld end is.
      const days = ["2026-11-12", "2026-11-19", "2026-11-20", "2026-11-25", "2026-12-31"];
      const answers = await Promise.all(days.map((d) => asOf(entity, c.seq, { valid_at: d })));
      expect(answers.map((x) => x.rows.length)).toEqual([0, 0, 0, 0, 0]);
    },
    T,
  );

  it(
    "a carried valid_during: a stretch whose given start is in the window hits though its end is left out; one only the withheld end could place does not",
    async () => {
      const { entity, ver } = await base();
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
      s.buffered(true);
      const readOf = async (during: [string, string]) => {
        await query(s.store, ctx(), { table: "budget", valid_during: during } as never);
        return readBufferOf(s.store).entries().at(-1)?.read as string;
      };
      // Starts 11-10, inside the window: its end is after 10-05 whatever it is.
      const wide = await readOf(["2026-10-05", "2026-11-12"]);
      // Starts 11-10, before the window: only its end could say it reaches 11-15.
      const late = await readOf(["2026-11-15", "2026-11-18"]);
      await deleteSource("DELETED 4000 from 11-20");
      const r = await asOf(entity, c.seq, { as_of: { read: wide } });
      expect(shape(r)).toEqual([
        ["2026-10-01", "2026-11-10", "5000", false],
        ["2026-11-10", "—", "3000", true],
      ]);
      const k = await asOf(entity, c.seq, { as_of: { read: late } });
      expect(k.rows).toEqual([]);
      expect(k.partially_deleted).toBe(true);
      expect(daysIn(r) + daysIn(k)).not.toContain("2026-11-20");
    },
    T,
  );

  it(
    "three stretches whose start is left out: after the others, paged one by one without a loss or a repeat, and no withheld day in a position",
    async () => {
      const { entity, ver } = await base();
      // Three notes, each stated by removed words over its own days: the amount runs on.
      let v = ver;
      let last: Any;
      for (const [tag, from, to] of [
        ["A", "2026-11-01", "2026-11-03"],
        ["B", "2026-11-05", "2026-11-07"],
        ["C", "2026-11-09", "2026-11-11"],
      ] as const) {
        last = await w(`DELETED note ${tag}`, {
          intent: "update",
          entity,
          ver: v,
          valid_from: from,
          valid_to: to,
          set: { note: `SECRET-${tag}` },
        });
        v = last.ops[0].ver;
      }
      // A kept change after them: its stretch's start is given, and comes before theirs.
      last = await w("kept 4500 from 11-20", {
        intent: "update",
        entity,
        ver: v,
        valid_from: "2026-11-20",
        set: { amount: "4500" },
      });
      for (const tag of ["A", "B", "C"]) await deleteSource(`DELETED note ${tag}`);
      const whole = await asOf(entity, last.seq);
      const rows: Any[] = [];
      const positions: string[] = [];
      let position: string | undefined;
      for (let i = 0; i < 10; i++) {
        const p = await asOf(entity, last.seq, {
          limit: 1,
          ...(position !== undefined ? { position } : {}),
        });
        rows.push(...p.rows);
        position = p.next_position;
        if (position === undefined) break;
        positions.push(position);
      }
      expect(text(rows)).toBe(text(whole.rows));
      // Those whose start is left out come after the others.
      const starts = (whole.rows as Any[]).map((x) => "valid_from" in x);
      expect(starts.indexOf(false)).toBeGreaterThan(-1);
      expect(starts.slice(starts.indexOf(false)).every((x) => !x)).toBe(true);
      expect(
        (whole.rows as Any[]).filter((x) => "valid_from" in x).map((x) => x.valid_from),
      ).toEqual(["2026-10-01", "2026-11-20"]);
      // No position holds a day the rows leave out.
      const decoded = positions.map((p) => Buffer.from(p, "base64url").toString("utf8")).join("\n");
      for (const day of ["01", "03", "05", "07", "09", "11"])
        expect(decoded).not.toContain(`2026-11-${day}`);
      expect(daysIn(whole)).not.toContain("2026-11-0");
    },
    T,
  );

  it(
    "a position of the format before: handle_expired, format_changed",
    async () => {
      const { entity, ver } = await base();
      const b = await w("4000 from 11-01", {
        intent: "update",
        entity,
        ver,
        valid_from: "2026-11-01",
        set: { amount: "4000" },
      });
      const first = await asOf(entity, b.seq, { limit: 1 });
      const p = JSON.parse(Buffer.from(first.next_position, "base64url").toString("utf8"));
      const old = Buffer.from(JSON.stringify({ ...p, v: 1, k: [p.k[0]] }), "utf8").toString(
        "base64url",
      );
      const e = await asOf(entity, b.seq, { limit: 1, position: old }).catch((x: Any) => x);
      expect(
        { code: e.code, reason: e.detail?.reason },
        JSON.stringify({ ...e, message: e.message }),
      ).toEqual({
        code: "handle_expired",
        reason: "format_changed",
      });
    },
    T,
  );
});

describe("a revoke taken away, its gap since restored by a write of one field", () => {
  // A revoke with an interval and its own words; a later write of `amount` over its gap (it awaits
  // confirmation, being high impact, and is confirmed); the revoke's words then deleted, pending.
  // `note` keeps no value over the revoke's stretch, in a cell no contribution gives, and the
  // revoke's own cell is gone. The revoke's days are its content (03-deletion «There are two kinds of revoke»): only
  // it states them, so they are not given (03-deletion «Version table»: an end of a stretch cut by a revoke
  // goes with that revoke's interval).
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
    await confirmFirst(
      await w("FILL 6000 from 11-05", {
        intent: "update",
        entity,
        ver: r.ops[0].ver,
        valid_from: "2026-11-05",
        valid_to: fillTo,
        set: { amount: "6000" },
      }),
    );
    const at = await s.store.read(async (tx) =>
      Number((await tx.query<{ op: unknown }>("SELECT max(op) AS op FROM log_events")).rows[0]?.op),
    );
    await deleteSource(deleted);
    return { entity, at };
  };

  it(
    "the gap filled whole: neither of the revoke's days is given",
    async () => {
      const { entity, at } = await revokedThenFilled("2026-11-25");
      const r = await asOf(entity, at);
      expect(daysIn(r)).not.toContain("2026-11-10");
      expect(daysIn(r)).not.toContain("2026-11-20");
      expect(r.partially_deleted).toBe(true);
    },
    T,
  );

  it(
    "the revoke kept, the write that filled its gap deleted: the revoke's days are given",
    async () => {
      // The revoke's own words state 11-10 and 11-20 and are kept; only the fill is removed. The
      // revoke votes beside the other ends there (03-deletion «Version table»: a point is withheld only where
      // every end there is), so its days are given.
      const { entity, at } = await revokedThenFilled("2026-11-20", "FILL 6000 from 11-05");
      const r = await asOf(entity, at);
      expect(daysIn(r)).toContain("2026-11-10");
      expect(daysIn(r)).toContain("2026-11-20");
    },
    T,
  );

  it(
    "the gap filled in part: the revoke's start is not given",
    async () => {
      const { entity, at } = await revokedThenFilled("2026-11-15");
      const r = await asOf(entity, at);
      expect(daysIn(r)).not.toContain("2026-11-10");
      expect(r.partially_deleted).toBe(true);
    },
    T,
  );
});

describe("a kept revoke of an interval, a removed write's end at its day", () => {
  // The revoke's day is given only where the revoke cut a field there (03-deletion «Version table», "a cut
  // only in a field that write did not set"): a field's cell meeting the day whose item was
  // recorded before the revoke. A cell a later write left meeting the day, because a removed write
  // starts or ends there, is no cut of the revoke's.
  const setUp = async (
    revokeFrom: string,
    revokeTo: string,
    removedFrom: string,
    removedTo: string,
  ) => {
    const a = await w("5000 from 11-10", {
      intent: "insert",
      valid_from: "2026-11-10",
      set: { amount: "5000" },
    });
    const entity = a.ops[0].target.entity as string;
    const r = await w(`kept none from ${revokeFrom} to ${revokeTo}`, {
      intent: "revoke",
      entity,
      ver: a.ops[0].ver,
      valid_from: revokeFrom,
      valid_to: revokeTo,
    });
    const k = await w("6000 for 10-25 to 11-06", {
      intent: "update",
      entity,
      ver: r.ops[0].ver,
      valid_from: "2026-10-25",
      valid_to: "2026-11-06",
      set: { amount: "6000" },
    });
    const x = await w("DELETED 7000", {
      intent: "update",
      entity,
      ver: k.ops[0].ver,
      valid_from: removedFrom,
      valid_to: removedTo,
      set: { amount: "SECRET-7000" },
    });
    await deleteSource("DELETED 7000");
    return { entity, seq: x.seq as number };
  };

  it(
    "the removed write starts at the revoke's start: the day is not given, its stretch not listed",
    async () => {
      // A revoke over no existence (the row from 11-10), 11-01..11-03; 6000 for 10-25..11-06 kept,
      // written after it; 7000 for 11-01..11-06 removed. 11-01 only the removed write states.
      const { entity, seq } = await setUp("2026-11-01", "2026-11-03", "2026-11-01", "2026-11-06");
      const r = await asOf(entity, seq);
      expect(daysIn(r)).not.toContain("2026-11-01");
      expect(text(r)).not.toContain("SECRET");
      // The removed write's own stretch is not listed; the row exists again from 11-10.
      expect(shape(r)).toEqual([
        ["2026-10-25", "—", "6000", true],
        ["2026-11-10", null, "5000", false],
      ]);
    },
    T,
  );

  it(
    "the removed write ends at the revoke's end: the day is not given",
    async () => {
      const { entity, seq } = await setUp("2026-10-28", "2026-11-01", "2026-10-25", "2026-11-01");
      const r = await asOf(entity, seq);
      expect(daysIn(r)).not.toContain("2026-11-01");
      expect(text(r)).not.toContain("SECRET");
    },
    T,
  );

  it(
    "the revoke cut a field recorded before it, the gap filled by the removed write: the day is given",
    async () => {
      // 5000 from 10-01; the revoke 11-01..11-03 cuts it; 7000 for 11-01..11-03 removed. The
      // revoke is kept and cut the 5000 at 11-01 and 11-03: both its days are given.
      const a = await w("5000 from october", {
        intent: "insert",
        valid_from: "2026-10-01",
        set: { amount: "5000" },
      });
      const entity = a.ops[0].target.entity as string;
      const r = await w("kept none from 11-01 to 11-03", {
        intent: "revoke",
        entity,
        ver: a.ops[0].ver,
        valid_from: "2026-11-01",
        valid_to: "2026-11-03",
      });
      const x = await w("DELETED 7000 for 11-01 to 11-03", {
        intent: "update",
        entity,
        ver: r.ops[0].ver,
        valid_from: "2026-11-01",
        valid_to: "2026-11-03",
        set: { amount: "SECRET-7000" },
      });
      await deleteSource("DELETED 7000 for 11-01 to 11-03");
      const got = await asOf(entity, x.seq);
      expect(text(got)).not.toContain("SECRET");
      expect(shape(got)[0]).toEqual(["2026-10-01", "2026-11-01", "5000", false]);
      expect(daysIn(got)).toContain("2026-11-03");
    },
    T,
  );
});

describe("whether a removed write's stretch is listed, on a row of two fields", () => {
  // It goes with the stretch's own item in each field (decision §1, §2; 03-deletion «Version table»): a
  // field with no cell of its own in the stretch does not vote, so another field's kept end at the
  // day does not list it.
  it(
    "the note ends at the day by the insert's own interval: the stretch is not listed",
    async () => {
      const a = await w("5000 and a note for october to 11-20", {
        intent: "insert",
        valid_from: "2026-10-01",
        valid_to: "2026-11-20",
        set: { amount: "5000", note: "b" },
      });
      const entity = a.ops[0].target.entity as string;
      const x = await w("DELETED 4000 from 11-20", {
        intent: "update",
        entity,
        ver: a.ops[0].ver,
        valid_from: "2026-11-20",
        set: { amount: "SECRET-4000" },
      });
      await deleteSource("DELETED 4000 from 11-20");
      const r = await asOf(entity, x.seq);
      expect(shape(r)).toEqual([["2026-10-01", "2026-11-20", "5000", false]]);
      expect(text(r)).not.toContain("SECRET");
    },
    T,
  );

  it(
    "the note ends at the day by another kept write: the stretch is not listed",
    async () => {
      const a = await w("5000 from october", {
        intent: "insert",
        valid_from: "2026-10-01",
        set: { amount: "5000" },
      });
      const entity = a.ops[0].target.entity as string;
      const n = await w("a note for october to 11-20", {
        intent: "update",
        entity,
        ver: a.ops[0].ver,
        valid_from: "2026-10-01",
        valid_to: "2026-11-20",
        set: { note: "b" },
      });
      const x = await w("DELETED 4000 from 11-20", {
        intent: "update",
        entity,
        ver: n.ops[0].ver,
        valid_from: "2026-11-20",
        set: { amount: "SECRET-4000" },
      });
      await deleteSource("DELETED 4000 from 11-20");
      const r = await asOf(entity, x.seq);
      expect(shape(r)).toEqual([["2026-10-01", "2026-11-20", "5000", false]]);
      expect(text(r)).not.toContain("SECRET");
    },
    T,
  );
});

describe("a revoke request's existence restated as dropped", () => {
  // A deletion's restatement of an item as `dropped` gives it no interval: the item is no longer a
  // contribution from that deletion on, and the giving before it closes there (09 §5.9
  // `restated/<k>`; 03-deletion «Version table»). No operation restates a revoke request's existence so in
  // this version (its interval is the caller's, never resolved away; deleting its words deletes
  // it), so the restatement is laid onto a fixture deletion of another write on the entity: the
  // reads of ends must take the revoke as out of effect from there, not run its earlier giving on.
  it(
    "the revoke's giving closes at the deletion that restates it as dropped",
    async () => {
      const a = await w("5000 from 11-10", {
        intent: "insert",
        valid_from: "2026-11-10",
        set: { amount: "5000" },
      });
      const entity = a.ops[0].target.entity as string;
      const r = await w("kept none from 11-01 to 11-03", {
        intent: "revoke",
        entity,
        ver: a.ops[0].ver,
        valid_from: "2026-11-01",
        valid_to: "2026-11-03",
      });
      const x = await w("DELETED 7000 for 11-20 to 11-25", {
        intent: "update",
        entity,
        ver: r.ops[0].ver,
        valid_from: "2026-11-20",
        valid_to: "2026-11-25",
        set: { amount: "SECRET-7000" },
      });
      const compiled = await compiledOf("budget");
      const items = (upTo: number) =>
        s.store.read((tx) => revokeItems(tx, compiled.table.id, [entity], upTo));
      const before = await items(x.seq);
      expect(before.map((i) => [i.vf, i.vt, i.rec_to])).toEqual([
        ["2026-11-01", "2026-11-03", null],
      ]);
      // The revoke's own event (its `write.base`), which a restatement names.
      const event = await s.store.read(async (tx) =>
        Number(
          (
            await tx.query<{ seq: unknown }>(
              "SELECT seq FROM log_events WHERE op = $1 AND type = 'write.base'",
              [r.seq],
            )
          ).rows[0]?.seq,
        ),
      );
      const del = await confirmByFixture(s.store, {
        slot: compiled.slot,
        table: compiled.table,
        row: entity,
        sources: [(await sourceOf("DELETED 7000 for 11-20 to 11-25")).seq],
        actor: USER,
        now: ctx().now,
        tamper: (b) => {
          const k = Object.keys(b).filter((p) => p.startsWith("restated/")).length;
          b[`restated/${k}`] = { event, existence: 0, status: "dropped" };
        },
      });
      const delOp = await s.store.read(async (tx) =>
        Number(
          (await tx.query<{ op: unknown }>("SELECT op FROM log_events WHERE seq = $1", [del.self]))
            .rows[0]?.op,
        ),
      );
      // In effect from the revoke's operation up to the deletion's, and not after it.
      const after = await items(delOp);
      expect(after.map((i) => [i.vf, i.vt, i.rec_from, i.rec_to])).toEqual([
        ["2026-11-01", "2026-11-03", before[0]?.rec_from, delOp],
      ]);
    },
    T,
  );
});

describe("a revoke request and a write of the same request", () => {
  // The ops of one request share an operation; their `write.base` events follow the ops' order.
  // A revoke cuts what was written before it, by event (03-deletion «Version table»): the update before it
  // in the request is cut, and its day is given; an update after it is not cut.
  const many = (words: string, ops: Record<string, unknown>[]): Promise<Any> =>
    write(s.store, ctx(), {
      sv: 1,
      evidence: [{ kind: "user_message", text: words }],
      idempotency_key: `k-${++n}`,
      ops: ops.map((op) => ({ table: "budget", ...op })),
    });
  const setUp = async (revokeFirst: boolean) => {
    const a = await w("5000 from october", {
      intent: "insert",
      valid_from: "2026-10-01",
      set: { amount: "5000" },
    });
    const entity = a.ops[0].target.entity as string;
    const update = {
      intent: "update",
      entity,
      ver: a.ops[0].ver,
      valid_from: "2026-10-15",
      // After the revoke, an end past its gap: the update restores existence over it.
      ...(revokeFirst ? { valid_to: "2026-11-06" } : {}),
      set: { amount: "6000" },
    };
    const revoke = {
      intent: "revoke",
      entity,
      ver: a.ops[0].ver,
      valid_from: "2026-11-01",
      valid_to: "2026-11-03",
    };
    const r = await many(
      "6000 from 10-15, none for 11-01 to 11-03",
      revokeFirst ? [revoke, update] : [update, revoke],
    );
    // After the revoke, the update fills its gap and awaits confirmation: confirmed, it is written
    // by the resolution, later than the revoke.
    if (revokeFirst) await confirmFirst(r);
    const cur: Any = await query(s.store, ctx(), { table: "budget" } as never);
    const x = await w("DELETED 7000 for 11-01 to 11-03", {
      intent: "update",
      entity,
      ver: (cur.rows as Any[]).find((y) => y.entity === entity)?.ver ?? cur.rows[0].ver,
      valid_from: "2026-11-01",
      valid_to: "2026-11-03",
      set: { amount: "SECRET-7000" },
    });
    await deleteSource("DELETED 7000 for 11-01 to 11-03");
    return { entity, seq: x.seq as number, r };
  };

  it(
    "the update before the revoke: the revoke cut it, and its day is given",
    async () => {
      const { entity, seq } = await setUp(false);
      const got = await asOf(entity, seq);
      expect(text(got)).not.toContain("SECRET");
      expect(shape(got).slice(0, 2)).toEqual([
        ["2026-10-01", "2026-10-15", "5000", false],
        ["2026-10-15", "2026-11-01", "6000", false],
      ]);
    },
    T,
  );
  it(
    "the update after the revoke: the revoke cut nothing it wrote, and the day is not given",
    async () => {
      // The 6000 for 10-15..11-06 is written after the revoke in the request and restores existence
      // over its gap: the revoke cut nothing of it. 11-01 is then only the removed write's start.
      const { entity, seq } = await setUp(true);
      const got = await asOf(entity, seq);
      expect(text(got)).not.toContain("SECRET");
      expect(daysIn(got)).not.toContain("2026-11-01");
    },
    T,
  );
});

describe("whether a stretch is listed: the fields whose own item has an end at its start decide", () => {
  // 03-deletion «Version table»: a stretch whose values are all withheld and whose own item's start is
  // withheld is not listed, even where the stretch next to it gives that day from kept content; the
  // fields whose own item has an end at the start decide, not a revoke's gap or the items with no
  // cell; where no field's own item has one, the start judged by the point decides.
  async function deleteSources(...words: string[]): Promise<Any> {
    const ids: string[] = [];
    for (const x of words) ids.push((await sourceOf(x)).id);
    const { binding } = await previewDeletion(s.store, { sources: ids });
    return confirmDeletion(s.store, anchor, ctx(), { binding, handle: `dc_${++n}` });
  }

  it(
    "both fields removed: nothing is left to list",
    async () => {
      const a = await w("DELETED-A 5000 from october", {
        intent: "insert",
        valid_from: "2026-10-01",
        set: { amount: "SECRET-5000" },
      });
      const entity = a.ops[0].target.entity as string;
      const b = await w("DELETED-N a note for 10-20 to 11-06", {
        intent: "update",
        entity,
        ver: a.ops[0].ver,
        valid_from: "2026-10-20",
        valid_to: "2026-11-06",
        set: { note: "SECRET-note" },
      });
      await deleteSources("DELETED-A", "DELETED-N");
      const r = await asOf(entity, b.seq);
      expect(r.rows).toEqual([]);
      expect(r.partially_deleted).toBe(true);
    },
    T,
  );

  it(
    "a kept amount, a removed amount and a removed note after it: only the kept stretch is listed",
    async () => {
      const { entity, ver } = await base();
      const x = await w("DELETED-A 7000 from 10-10", {
        intent: "update",
        entity,
        ver,
        valid_from: "2026-10-10",
        set: { amount: "SECRET-7000" },
      });
      const y = await w("DELETED-N a note for 10-20 to 11-06", {
        intent: "update",
        entity,
        ver: x.ops[0].ver,
        valid_from: "2026-10-20",
        valid_to: "2026-11-06",
        set: { note: "SECRET-note" },
      });
      await deleteSources("DELETED-A", "DELETED-N");
      const r = await asOf(entity, y.seq);
      expect(shape(r)).toEqual([["2026-10-01", "—", "5000", true]]);
      expect(text(r)).not.toContain("SECRET");
    },
    T,
  );

  // 5000 from 10-01; a kept revoke 11-01..11-03 cuts it; a removed 7000 over part of the gap or
  // from its end. The kept revoke states 11-01 and 11-03, but the removed write's own start is
  // withheld: its stretch is not listed.
  const revokedThen = async (from: string, to: string | undefined) => {
    const { entity, ver } = await base();
    const r = await w("kept none from 11-01 to 11-03", {
      intent: "revoke",
      entity,
      ver,
      valid_from: "2026-11-01",
      valid_to: "2026-11-03",
    });
    const x = await confirmFirst(
      await w("DELETED 7000", {
        intent: "update",
        entity,
        ver: r.ops[0].ver,
        valid_from: from,
        ...(to !== undefined ? { valid_to: to } : {}),
        set: { amount: "SECRET-7000" },
      }),
    );
    await deleteSource("DELETED 7000");
    return asOf(entity, (x.write?.seq ?? x.seq) as number);
  };

  it(
    "a removed write over the revoke's gap: its stretch is not listed",
    async () => {
      const r = await revokedThen("2026-11-01", "2026-11-03");
      expect(shape(r)).toEqual([
        ["2026-10-01", "2026-11-01", "5000", false],
        ["2026-11-03", null, "5000", false],
      ]);
      expect(text(r)).not.toContain("SECRET");
    },
    T,
  );

  it(
    "a removed write over the gap's first day: its stretch is not listed",
    async () => {
      const r = await revokedThen("2026-11-01", "2026-11-02");
      expect(shape(r)).toEqual([
        ["2026-10-01", "2026-11-01", "5000", false],
        ["2026-11-03", null, "5000", false],
      ]);
      expect(daysIn(r)).not.toContain("2026-11-02");
    },
    T,
  );

  it(
    "a removed write from the gap's end: its stretch is not listed",
    async () => {
      const r = await revokedThen("2026-11-03", undefined);
      expect(shape(r)).toEqual([["2026-10-01", "2026-11-01", "5000", false]]);
      expect(text(r)).not.toContain("SECRET");
    },
    T,
  );
});

describe("a revoke and a write in one request: the order by event, not by operation", () => {
  const many = (items: { words: string; op: Record<string, unknown> }[]): Promise<Any> =>
    write(s.store, ctx(), {
      sv: 1,
      evidence: items.map((x) => ({ kind: "user_message", text: x.words })),
      idempotency_key: `k-${++n}`,
      ops: items.map((x, i) => ({ table: "budget", ...x.op, evidence_refs: [i] })),
    } as never);
  const verOf = async (entity: string): Promise<string> =>
    (((await query(s.store, ctx(), { table: "budget" } as never)) as Any).rows as Any[]).find(
      (y) => y.entity === entity,
    ).ver;

  it(
    "a kept revoke over no existence, then a kept write over it in the same request: the removed write's start is not given",
    async () => {
      // The row from 11-10; one request: a revoke 11-01..11-03, then 6000 for 10-25..11-06; then
      // 7000 for 11-01..11-06, removed. 6000 comes after the revoke: the revoke cut nothing of it,
      // and 11-01 is only the removed write's start. (A comparison by operation with "at or
      // before" would give it.)
      const a = await w("5000 from 11-10", {
        intent: "insert",
        valid_from: "2026-11-10",
        set: { amount: "5000" },
      });
      const entity = a.ops[0].target.entity as string;
      const ver = a.ops[0].ver as string;
      const r = await many([
        {
          words: "kept none from 11-01 to 11-03",
          op: { intent: "revoke", entity, ver, valid_from: "2026-11-01", valid_to: "2026-11-03" },
        },
        {
          words: "6000 for 10-25 to 11-06",
          op: {
            intent: "update",
            entity,
            ver,
            valid_from: "2026-10-25",
            valid_to: "2026-11-06",
            set: { amount: "6000" },
          },
        },
      ]);
      await confirmFirst(r);
      const x = await w("DELETED 7000 for 11-01 to 11-06", {
        intent: "update",
        entity,
        ver: await verOf(entity),
        valid_from: "2026-11-01",
        valid_to: "2026-11-06",
        set: { amount: "SECRET-7000" },
      });
      await deleteSource("DELETED 7000 for 11-01 to 11-06");
      const got = await asOf(entity, x.seq);
      expect(daysIn(got)).not.toContain("2026-11-01");
      expect(text(got)).not.toContain("SECRET");
    },
    T,
  );

  it(
    "a kept note, then a removed revoke in the same request, the gap restored by a kept write: the revoke's days are not given",
    async () => {
      // 5000 from 10-01; one request: the note from 10-15, then a revoke 11-01..11-03 (its words
      // removed later); 6000 for 10-25..11-05 restores the gap. The revoke cut the note, written
      // before it in the request; its days are its own and it is removed, so they are not given.
      // (A comparison by operation with "before" would find no cut and leave them to nobody.)
      const { entity, ver } = await base();
      await many([
        {
          words: "a note from 10-15",
          op: { intent: "update", entity, ver, valid_from: "2026-10-15", set: { note: "k" } },
        },
        {
          words: "DELETED none from 11-01 to 11-03",
          op: { intent: "revoke", entity, ver, valid_from: "2026-11-01", valid_to: "2026-11-03" },
        },
      ]);
      const f = await confirmFirst(
        await w("6000 for 10-25 to 11-05", {
          intent: "update",
          entity,
          ver: await verOf(entity),
          valid_from: "2026-10-25",
          valid_to: "2026-11-05",
          set: { amount: "6000" },
        }),
      );
      await deleteSource("DELETED none from 11-01 to 11-03");
      const got = await asOf(entity, (f.write?.seq ?? f.seq) as number);
      expect(daysIn(got)).not.toContain("2026-11-01");
      expect(daysIn(got)).not.toContain("2026-11-03");
    },
    T,
  );
});

describe("whether a stretch is listed beside a revoke's cut gap: the items with no cell do not vote", () => {
  // 03-deletion «Version table»: where a field's own item has an end at a stretch's start, only those fields
  // decide whether it is listed; a revoke's gap next to it, existence a write-back restored, and the
  // field items lying under a revoke take no part. Here a kept revoke's cell ends at the removed
  // write's start, a day the revoke does not state itself (the removed write restores existence
  // from it), and an item with no cell, kept, has an end at that day.
  const verOf = async (entity: string): Promise<string> =>
    (((await query(s.store, ctx(), { table: "budget" } as never)) as Any).rows as Any[]).find(
      (y) => y.entity === entity,
    ).ver;
  /** A kept revoke 11-01..11-20 over the row, then 7000 from 11-05 over its gap, removed. */
  const revokedThenRemoved = async (entity: string) => {
    const r = await w("kept none from 11-01 to 11-20", {
      intent: "revoke",
      entity,
      ver: await verOf(entity),
      valid_from: "2026-11-01",
      valid_to: "2026-11-20",
    });
    const x = await confirmFirst(
      await w("DELETED 7000 from 11-05", {
        intent: "update",
        entity,
        ver: r.ops[0].ver,
        valid_from: "2026-11-05",
        set: { amount: "SECRET-7000" },
      }),
    );
    await deleteSource("DELETED 7000 from 11-05");
    return asOf(entity, (x.write?.seq ?? x.seq) as number);
  };

  it(
    "a kept write-back's start at the removed write's start: its stretch is not listed",
    async () => {
      // 5000 from 10-01; a revoke 11-05..11-10, undone: the undo writes existence back over
      // 11-05..11-10 (no cell of its own). Then the kept revoke and the removed 7000 from 11-05.
      // The write-back's start is 11-05 and it is kept, but only the amount's own item, removed,
      // has an end there among the fields: the stretch from 11-05 is not listed.
      const { entity } = await base();
      const r = await w("none from 11-05 to 11-10", {
        intent: "revoke",
        entity,
        ver: await verOf(entity),
        valid_from: "2026-11-05",
        valid_to: "2026-11-10",
      });
      await confirmFirst(
        await w("undo the none from 11-05", {
          entity,
          ver: await verOf(entity),
          revert: { undo: r.seq },
        }),
      );
      const got = await revokedThenRemoved(entity);
      expect(text(got)).not.toContain("SECRET");
      expect(shape(got)).toEqual([
        ["2026-10-01", "2026-11-01", "5000", false],
        ["2026-11-20", null, "5000", false],
      ]);
    },
    T,
  );

  it(
    "a kept note under the revoke ends at the removed write's start: its stretch is not listed",
    async () => {
      // 5000 from 10-01; a note for 10-20..11-05, kept; then the kept revoke and the removed 7000
      // from 11-05. The note's item ends at 11-05 under the revoke, with no cell there; it is no
      // field's own item in the stretch from 11-05, which is not listed.
      const { entity } = await base();
      await w("a note for 10-20 to 11-05", {
        intent: "update",
        entity,
        ver: await verOf(entity),
        valid_from: "2026-10-20",
        valid_to: "2026-11-05",
        set: { note: "k" },
      });
      const got = await revokedThenRemoved(entity);
      expect(text(got)).not.toContain("SECRET");
      expect(shape(got)).toEqual([
        ["2026-10-01", "2026-10-20", "5000", false],
        ["2026-10-20", "2026-11-01", "5000", false],
        ["2026-11-20", null, "5000", false],
      ]);
    },
    T,
  );
});

describe("a field's no value a removed revoke caused (#651)", () => {
  // 5000 and a note from 10-01; a revoke over 11-10..11-20 (its words deleted later); 6000 over
  // 11-05..11-25 fills the gap, confirmed, and leaves `note` with no value over 11-10..11-20. That
  // stretch of no value is the revoke's effect, content of it (03-deletion «There are two kinds of revoke»,
  // «Version table»): with the revoke taken away by a deletion still pending, it is not given, and the row
  // is marked.
  const setUp = async (deleteRevoke = true) => {
    const a = await w("5000 and a note from october", {
      intent: "insert",
      valid_from: "2026-10-01",
      set: { amount: "5000", note: "n" },
    });
    const entity = a.ops[0].target.entity as string;
    const b = a.ops[0];
    const r = await w("DELETED none from 11-10 to 11-20", {
      intent: "revoke",
      entity,
      ver: b.ver,
      valid_from: "2026-11-10",
      valid_to: "2026-11-20",
    });
    const f = await confirmFirst(
      await w("6000 from 11-05 to 11-25", {
        intent: "update",
        entity,
        ver: r.ops[0].ver,
        valid_from: "2026-11-05",
        valid_to: "2026-11-25",
        set: { amount: "6000" },
      }),
    );
    const fSeq = (f.write?.seq ?? f.seq) as number;
    const d = deleteRevoke ? await deleteSource("DELETED none from 11-10 to 11-20") : undefined;
    return { entity, fSeq, d };
  };
  /** The entity's version, read on a day outside the revoke: today is inside its gap. */
  const verNow = async (entity: string): Promise<string> =>
    (
      ((await query(s.store, ctx(), { table: "budget", valid_at: "2026-11-08" } as never)) as Any)
        .rows as Any[]
    ).find((y) => y.entity === entity).ver;
  const gapRows = (r: Any) =>
    (r.rows as Any[]).filter(
      (x) => x.values.amount === "6000" && x.values.note !== "n" && x.valid_from !== "2026-11-05",
    );

  it(
    "as_of: the note's no value over the revoke's interval is not given, the row marked",
    async () => {
      const { entity, fSeq } = await setUp();
      const r = await asOf(entity, fSeq);
      const inGap = (r.rows as Any[]).filter(
        (x) => x.values.amount === "6000" && x.values.note !== "n",
      );
      expect(inGap.length).toBeGreaterThan(0);
      for (const x of inGap) {
        expect("note" in x.values).toBe(false);
        expect(x.marks?.partially_deleted).toBe(true);
      }
    },
    T,
  );
  /** The operation that put a write in effect: its confirmation's, when it had to be confirmed. */
  const opOf = (x: Any): number => (x.write?.seq ?? x.seq) as number;
  /** The revokes the reads count on `entity`, each with the operation that recorded it. */
  const revokesOn = async (entity: string, upTo: number) => {
    const { table } = await compiledOf("budget");
    const found = await s.store.read((tx) => revokeItems(tx, table.id, [entity], upTo));
    return found.map((i) => [i.vf, i.vt, i.rec_from]);
  };
  /** The intent recorded by the last base write of operation `op`. */
  const intentOf = (op: number): Promise<string> =>
    s.store.read(
      async (tx) =>
        (
          await tx.query<{ intent: string }>(
            `SELECT c.body::jsonb ->> 'intent' AS intent FROM log_events e
             JOIN log_content c ON c.seq = e.seq AND c.path = 'target'
             WHERE e.op = $1 AND e.type = 'write.base' ORDER BY e.seq DESC LIMIT 1`,
            [op],
          )
        ).rows[0]?.intent as string,
    );
  const fill = async (entity: string, amount: string) =>
    confirmFirst(
      await w(`${amount} from 11-05 to 11-25`, {
        intent: "update",
        entity,
        ver: await verNow(entity),
        valid_from: "2026-11-05",
        valid_to: "2026-11-25",
        set: { amount },
      }),
    );

  it(
    "a revoke that had to be confirmed: its no value is not given either, the row marked",
    async () => {
      // A connection's revoke of what the user wrote awaits the user, who confirms it: the
      // confirmation writes the revoke back, with a resolved interval.
      await registerActors(s.store, [AGENT]);
      await policySet(s.store, ctx(), { slot: "home", undo_revoke_others: "user_confirms" });
      const a = await w("5000 and a note from october", {
        intent: "insert",
        valid_from: "2026-10-01",
        set: { amount: "5000", note: "n" },
      });
      const entity = a.ops[0].target.entity as string;
      const r = await w(
        "DELETED none from 11-10 to 11-20",
        {
          intent: "revoke",
          entity,
          ver: a.ops[0].ver,
          valid_from: "2026-11-10",
          valid_to: "2026-11-20",
        },
        AGENT,
      );
      expect(r.pending?.map((x: Any) => x.type)).toEqual(["awaiting_confirmation"]);
      const c = await confirmFirst(r);
      const f = await fill(entity, "6000");
      expect(await revokesOn(entity, opOf(f))).toEqual([["2026-11-10", "2026-11-20", opOf(c)]]);
      const before = gapRows(await asOf(entity, opOf(f)));
      expect(before.length).toBeGreaterThan(0);
      for (const x of before) expect(x.values.note).toBeNull();
      await deleteSource("DELETED none from 11-10 to 11-20");
      const inGap = (await asOf(entity, opOf(f))).rows.filter(
        (x: Any) => x.values.amount === "6000" && x.values.note !== "n",
      );
      expect(inGap.length).toBeGreaterThan(0);
      for (const x of inGap) {
        expect("note" in x.values).toBe(false);
        expect(x.marks?.partially_deleted).toBe(true);
      }
    },
    T,
  );

  it(
    "an undone revoke: what the undo writes back is existence, not a revoke",
    async () => {
      const { entity } = await base();
      const r = await w("none from 11-10 to 11-20", {
        intent: "revoke",
        entity,
        ver: await verNow(entity),
        valid_from: "2026-11-10",
        valid_to: "2026-11-20",
      });
      const u = await confirmFirst(
        await w("undo the none", { entity, ver: await verNow(entity), revert: { undo: r.seq } }),
      );
      const recorded = (await revokesOn(entity, opOf(u))).map((x) => x[2]);
      expect(recorded).toContain(opOf(r));
      expect(recorded).not.toContain(opOf(u));
    },
    T,
  );

  it(
    "an undone undo of a revoke, sent as an update: it writes the revoke back, and that counts",
    async () => {
      const a = await w("5000 and a note from october", {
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
      const u = await confirmFirst(
        await w("undo the none", { entity, ver: await verNow(entity), revert: { undo: r.seq } }),
      );
      // The caller states the intent, so the event does not say `revoke`.
      const back = await confirmFirst(
        await w("undo the undo", {
          intent: "update",
          entity,
          ver: await verNow(entity),
          revert: { undo: opOf(u) },
        }),
      );
      expect(await revokesOn(entity, opOf(back))).toContainEqual([
        "2026-11-10",
        "2026-11-20",
        opOf(back),
      ]);
      expect(await intentOf(opOf(back))).toBe("update");
      const f = await fill(entity, "6000");
      await deleteSource("DELETED none from 11-10 to 11-20");
      const inGap = (await asOf(entity, opOf(f))).rows.filter(
        (x: Any) => x.values.amount === "6000" && x.values.note !== "n",
      );
      expect(inGap.length).toBeGreaterThan(0);
      for (const x of inGap) expect("note" in x.values).toBe(false);
    },
    T,
  );

  it(
    "an undone request, a later revoke and then an update: the earlier revoke is written back, and counts",
    async () => {
      // A revoke 11-10..11-20; one request with a revoke 11-12..11-25 and, after it, a note for
      // October. Undone: existence was revoked over 11-12..11-20 before the request, so a revoke is
      // written back there; the event's intent is that of the request's last write, the update.
      const { entity, ver } = await base();
      const first = await w("none from 11-10 to 11-20", {
        intent: "revoke",
        entity,
        ver,
        valid_from: "2026-11-10",
        valid_to: "2026-11-20",
      });
      const both = {
        sv: 1,
        evidence: [{ kind: "user_message", text: "none from 11-12 to 11-25, and a note" }],
        idempotency_key: `k-${++n}`,
        ops: [
          { intent: "revoke", valid_from: "2026-11-12", valid_to: "2026-11-25" },
          {
            intent: "update",
            valid_from: "2026-10-15",
            valid_to: "2026-10-20",
            set: { note: "k" },
          },
        ].map((op) => ({ table: "budget", entity, ver: first.ops[0].ver, ...op })),
      };
      const later: Any = await write(s.store, ctx(), both as never);
      const u = await confirmFirst(
        await w("undo that request", {
          entity,
          ver: await verNow(entity),
          revert: { undo: later.seq },
        }),
      );
      expect(await intentOf(opOf(u))).toBe("update");
      expect(await revokesOn(entity, opOf(u))).toContainEqual([
        "2026-11-12",
        "2026-11-20",
        opOf(u),
      ]);
    },
    T,
  );

  it(
    "an undone write that had filled a revoke's gap: the revoke counts as it was, none written back",
    async () => {
      const { entity, fSeq } = await setUp(false);
      const before = await revokesOn(entity, fSeq);
      expect(before.map((x) => x.slice(0, 2))).toEqual([["2026-11-10", "2026-11-20"]]);
      const u = await confirmFirst(
        await w("undo the 6000", { entity, ver: await verNow(entity), revert: { undo: fSeq } }),
      );
      expect(await revokesOn(entity, opOf(u))).toEqual(before);
    },
    T,
  );

  it(
    "the revoke kept, another entity's words deleted: its no value is given",
    async () => {
      const { entity, fSeq } = await setUp(false);
      // A deletion confirmed in the tenant, of another entity's words only: cells are tested for
      // being withheld at all, and nothing of the revoke is listed.
      await w("DELETED 100 for another budget", {
        intent: "insert",
        valid_from: "2026-10-01",
        set: { amount: "100" },
      });
      await deleteSource("DELETED 100 for another budget");
      const inGap = gapRows(await asOf(entity, fSeq));
      expect(inGap.length).toBeGreaterThan(0);
      for (const x of inGap) {
        expect(x.values.note).toBeNull();
        expect(x.marks?.partially_deleted).toBeUndefined();
      }
    },
    T,
  );

  it(
    "the note written after the revoke, none of it over the gap: the revoke cut no value of it, and its no value is given",
    async () => {
      // 5000 from 10-01; the revoke over 11-10..11-20 (its words deleted later); then a note for
      // 10-01..11-10 and one from 11-20, both after the revoke; 6000 over 11-05..11-25 fills the
      // gap. The note has no value over 11-10..11-20 because nothing wrote one there, not because
      // the revoke cut it: that no value is given, unmarked.
      const a = await w("5000 from october", {
        intent: "insert",
        valid_from: "2026-10-01",
        set: { amount: "5000" },
      });
      const entity = a.ops[0].target.entity as string;
      const r = await w("DELETED none from 11-10 to 11-20", {
        intent: "revoke",
        entity,
        ver: a.ops[0].ver,
        valid_from: "2026-11-10",
        valid_to: "2026-11-20",
      });
      const n1 = await w("a note to 11-10", {
        intent: "update",
        entity,
        ver: r.ops[0].ver,
        valid_from: "2026-10-01",
        valid_to: "2026-11-10",
        set: { note: "a" },
      });
      const n2 = await w("a note from 11-20", {
        intent: "update",
        entity,
        ver: n1.ops[0].ver,
        valid_from: "2026-11-20",
        set: { note: "b" },
      });
      const f = await confirmFirst(
        await w("6000 from 11-05 to 11-25", {
          intent: "update",
          entity,
          ver: n2.ops[0].ver,
          valid_from: "2026-11-05",
          valid_to: "2026-11-25",
          set: { amount: "6000" },
        }),
      );
      await deleteSource("DELETED none from 11-10 to 11-20");
      const got = await asOf(entity, (f.write?.seq ?? f.seq) as number);
      const inGap = (got.rows as Any[]).filter(
        (x) => x.values.amount === "6000" && x.values.note !== "a" && x.values.note !== "b",
      );
      expect(inGap.length).toBeGreaterThan(0);
      for (const x of inGap) {
        expect("note" in x.values).toBe(true);
        expect(x.values.note).toBeNull();
      }
    },
    T,
  );
  // A history where amount fills the revoke's gap and the revoke's words are deleted later.
  const revokeThenFill = async (noteSet: Record<string, unknown>[]) => {
    const a = await w("5000 from october", {
      intent: "insert",
      valid_from: "2026-10-01",
      set: { amount: "5000" },
    });
    const entity = a.ops[0].target.entity as string;
    let ver = a.ops[0].ver as string;
    for (const [i, op] of noteSet.entries())
      ver = (await w(`note ${i}`, { ...op, entity, ver })).ops[0].ver;
    const r = await w("DELETED none from 11-10 to 11-20", {
      intent: "revoke",
      entity,
      ver,
      valid_from: "2026-11-10",
      valid_to: "2026-11-20",
    });
    const f = await confirmFirst(
      await w("6000 from 11-05 to 11-25", {
        intent: "update",
        entity,
        ver: r.ops[0].ver,
        valid_from: "2026-11-05",
        valid_to: "2026-11-25",
        set: { amount: "6000" },
      }),
    );
    await deleteSource("DELETED none from 11-10 to 11-20");
    return { entity, fSeq: (f.write?.seq ?? f.seq) as number };
  };

  it(
    "the note's cell of no value runs past the revoke's interval: the part the revoke took is still not given",
    async () => {
      // The note "n" over 10-01..11-12: the revoke takes 11-10..11-12 of it. The note's cell of no
      // value runs from 11-10 on, past the revoke's end: over 11-10..11-12 it is the revoke's.
      const { entity, fSeq } = await revokeThenFill([
        { intent: "update", valid_from: "2026-10-01", valid_to: "2026-11-12", set: { note: "n" } },
      ]);
      const r = await asOf(entity, fSeq);
      const over = (r.rows as Any[]).filter(
        (x) => x.values.amount === "6000" && x.values.note !== "n",
      );
      expect(over.length).toBeGreaterThan(0);
      for (const x of over) {
        expect("note" in x.values).toBe(false);
        expect(x.marks?.partially_deleted).toBe(true);
      }
      // No stretch gives the no value: the cell runs past the interval and is withheld whole.
      expect((r.rows as Any[]).some((x) => "note" in x.values && x.values.note === null)).toBe(
        false,
      );
    },
    T,
  );

  it(
    "the note cleared before the revoke: the no value is not the revoke's, and is given",
    async () => {
      // The note "n", then cleared from 10-01, both before the revoke: no value was in effect where
      // the revoke fell, so the no value there is given as it is.
      const { entity, fSeq } = await revokeThenFill([
        { intent: "update", valid_from: "2026-10-01", set: { note: "n" } },
        { intent: "update", valid_from: "2026-10-01", set: { note: null } },
      ]);
      const six = (await asOf(entity, fSeq)).rows.filter((x: Any) => x.values.amount === "6000");
      expect(six.length).toBeGreaterThan(0);
      for (const x of six) {
        expect("note" in x.values).toBe(true);
        expect(x.values.note).toBeNull();
      }
    },
    T,
  );
  it(
    "a kept revoke's no value outside the removed revoke's interval is given",
    async () => {
      // 5000 and a note from 10-01; a revoke over 11-10..11-20 (its words deleted later) and one
      // over 11-25..11-30, kept; 6000 over 11-05..12-05 fills both gaps. The note's no value over
      // 11-25..11-30 is the kept revoke's, apart from the removed one's interval: it is given.
      const a = await w("5000 and a note from october", {
        intent: "insert",
        valid_from: "2026-10-01",
        set: { amount: "5000", note: "n" },
      });
      const entity = a.ops[0].target.entity as string;
      const r1 = await w("DELETED none from 11-10 to 11-20", {
        intent: "revoke",
        entity,
        ver: a.ops[0].ver,
        valid_from: "2026-11-10",
        valid_to: "2026-11-20",
      });
      const r2 = await w("none from 11-25 to 11-30", {
        intent: "revoke",
        entity,
        ver: r1.ops[0].ver,
        valid_from: "2026-11-25",
        valid_to: "2026-11-30",
      });
      const f = await confirmFirst(
        await w("6000 from 11-05 to 12-05", {
          intent: "update",
          entity,
          ver: r2.ops[0].ver,
          valid_from: "2026-11-05",
          valid_to: "2026-12-05",
          set: { amount: "6000" },
        }),
      );
      await deleteSource("DELETED none from 11-10 to 11-20");
      const rows = (await asOf(entity, (f.write?.seq ?? f.seq) as number)).rows as Any[];
      const kept = rows.filter((x) => x.values.amount === "6000" && x.valid_from === "2026-11-25");
      expect(kept.length).toBe(1);
      expect("note" in kept[0].values).toBe(true);
      expect(kept[0].values.note).toBeNull();
      expect(kept[0].marks?.partially_deleted).toBeUndefined();
      // The removed revoke's no value is still not given.
      expect(rows.some((x) => x.values.amount === "6000" && !("note" in x.values))).toBe(true);
    },
    T,
  );

  it(
    "a no value recorded before the removed revoke, read as of then, is given",
    async () => {
      // 5000 and a note from 10-01; a revoke over 11-12..11-15, kept; 6000 over 11-05..11-25 fills
      // it, leaving the note with no value over 11-12..11-15; a note "m" there; then a revoke over
      // 11-10..11-20, its words deleted later. Read as of the fill, the note's no value was
      // recorded before that revoke, which took nothing from it: it is given.
      const a = await w("5000 and a note from october", {
        intent: "insert",
        valid_from: "2026-10-01",
        set: { amount: "5000", note: "n" },
      });
      const entity = a.ops[0].target.entity as string;
      const r0 = await w("none from 11-12 to 11-15", {
        intent: "revoke",
        entity,
        ver: a.ops[0].ver,
        valid_from: "2026-11-12",
        valid_to: "2026-11-15",
      });
      const f = await confirmFirst(
        await w("6000 from 11-05 to 11-25", {
          intent: "update",
          entity,
          ver: r0.ops[0].ver,
          valid_from: "2026-11-05",
          valid_to: "2026-11-25",
          set: { amount: "6000" },
        }),
      );
      const fSeq = (f.write?.seq ?? f.seq) as number;
      await confirmFirst(
        await w("a note m from 11-12 to 11-15", {
          intent: "update",
          entity,
          ver: await verNow(entity),
          valid_from: "2026-11-12",
          valid_to: "2026-11-15",
          set: { note: "m" },
        }),
      );
      await w("DELETED none from 11-10 to 11-20", {
        intent: "revoke",
        entity,
        ver: await verNow(entity),
        valid_from: "2026-11-10",
        valid_to: "2026-11-20",
      });
      await deleteSource("DELETED none from 11-10 to 11-20");
      const rows = (await asOf(entity, fSeq)).rows as Any[];
      const gap = rows.filter((x) => x.values.amount === "6000" && x.valid_from === "2026-11-12");
      expect(gap.length).toBe(1);
      expect("note" in gap[0].values).toBe(true);
      expect(gap[0].values.note).toBeNull();
      expect(gap[0].marks?.partially_deleted).toBeUndefined();
    },
    T,
  );

  it(
    "the note cleared over the gap after the fill: that no value is the clearing write's, and is given",
    async () => {
      // The history of `setUp`, then a note "z" over 11-10..11-20 and the note cleared there by a
      // write of its own, before the revoke's words are deleted: that no value has a contribution
      // (the clearing write's), and is given.
      const { entity } = await setUp(false);
      await confirmFirst(
        await w("a note z from 11-10 to 11-20", {
          intent: "update",
          entity,
          ver: await verNow(entity),
          valid_from: "2026-11-10",
          valid_to: "2026-11-20",
          set: { note: "z" },
        }),
      );
      const c = await confirmFirst(
        await w("no note from 11-10 to 11-20", {
          intent: "update",
          entity,
          ver: await verNow(entity),
          valid_from: "2026-11-10",
          valid_to: "2026-11-20",
          set: { note: null },
        }),
      );
      await deleteSource("DELETED none from 11-10 to 11-20");
      const inGap = gapRows(await asOf(entity, (c.write?.seq ?? c.seq) as number));
      expect(inGap.length).toBeGreaterThan(0);
      for (const x of inGap) {
        expect("note" in x.values).toBe(true);
        expect(x.values.note).toBeNull();
        expect(x.marks?.partially_deleted).toBeUndefined();
      }
    },
    T,
  );
});
