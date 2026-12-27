// Reads by record time of a row a deletion took something from (03-data-model/03-deletion.md
// «What it looks like after the deletion is a new version», «Version table»): the version table keeps the earlier versions, but what a
// removed contribution gave there is not readable while the deletion is pending (and, for a
// value the write's own block gave, once it is carried out); that place is marked
// `partially_deleted`. `history`'s `as_of` and `changes`, and a
// query's later page read as of its first page's operation. A cancellation makes it readable
// again. Fictional names.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  cancelDeletion as cancelPending,
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  history,
  pending,
  previewDeletion,
  query,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cancelDeletion } from "./testing/deletion.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"3".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;

const LUNCH = {
  name: "lunches",
  kind: "base",
  description: "one row per lunch",
  time: { type: "none" },
  fields: [
    { name: "amount", type: "text", required: true, description: "what it cost" },
    { name: "place", type: "text", description: "where" },
  ],
};
const BUDGET = {
  name: "budget",
  kind: "base",
  description: "the monthly budget over time",
  time: { type: "state", granularity: "date" },
  fields: [
    { name: "amount", type: "text", required: true, description: "how much" },
    { name: "note", type: "text", description: "a note" },
  ],
};
/** BUDGET with no required field: any field with a value makes the entity exist. */
const LOOSE = {
  ...BUDGET,
  name: "loose",
  description: "notes over time, none required",
  fields: BUDGET.fields.map(({ required: _, ...f }: Record<string, unknown>) => f),
};
/** BUDGET with its two fields one field group (a conflict unit of both). */
const PLANS = {
  ...BUDGET,
  name: "plans",
  description: "the monthly plan over time",
  together: [["amount", "note"]],
};
const PEOPLE = {
  name: "people",
  kind: "base",
  description: "a person",
  time: { type: "none" },
  fields: [
    { name: "name", type: "text", required: true, description: "who" },
    { name: "tag", type: "text", description: "a tag" },
  ],
};
const MEALS = {
  name: "meals",
  kind: "base",
  description: "a meal",
  time: { type: "event", field: "day" },
  fields: [
    { name: "day", type: "date", required: true, description: "when" },
    { name: "person", type: "ref", description: "who", ref: { table: "people", target: "row" } },
  ],
};

/** A timeless table with no required field: a row can hold nothing. */
const MEMOS = {
  name: "memos",
  kind: "base",
  description: "a memo",
  time: { type: "none" },
  fields: [
    { name: "x", type: "text", description: "a line" },
    { name: "y", type: "text", description: "another line" },
  ],
};

/** LUNCH with its two fields one field group. */
const SNACKS = { ...LUNCH, name: "snacks", together: [["amount", "place"]] };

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
const w = (words: string, ops: unknown[]): Promise<Any> =>
  write(s.store, ctx(), {
    sv: 1,
    evidence: [{ kind: "user_message", text: words }],
    idempotency_key: `k-${++n}`,
    ops,
  });
const text = (x: unknown) => JSON.stringify(x);

/** The source whose text is `words`: its ID and its event. */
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

/** Deletes the sources `words` (one deletion), by a confirmed deletion; its receipt. */
async function deleteSource(...words: string[]): Promise<Any> {
  const ids = [];
  for (const x of words) ids.push((await sourceOf(x)).id);
  const { binding } = await previewDeletion(s.store, { sources: ids });
  return confirmDeletion(s.store, anchor, ctx(), { binding, handle: `dc_${++n}` });
}

/**
 * The blocks pending deletions list, cleared as carrying a deletion out clears them (their bodies
 * gone, recorded as removed, no longer pending): the store as after a tombstone, at storage level.
 */
const carriedOut = () =>
  s.store.write(async (tx) => {
    await tx.query(
      `UPDATE log_content c SET body = NULL, checksum = NULL, removed_by = p.deletion_seq
       FROM pending_blocks p WHERE c.seq = p.seq AND c.path = p.path`,
    );
    await tx.query("DELETE FROM pending_blocks");
  });

const asOf = (table: string, target: Record<string, string>, op: number, more = {}) =>
  history(s.store, ctx(), { table, ...target, mode: "as_of", as_of: op, ...more }) as Promise<Any>;
const changesSince = (table: string, since: number) =>
  history(s.store, ctx(), { table, mode: "changes", since }) as Promise<Any>;

beforeAll(async () => {
  s = await openReusable("saveslot-history-pending-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  dir = mkdtempSync(join(tmpdir(), "saveslot-history-pending-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: {
      slot: "home",
      base_version: null,
      timezone: "UTC",
      tables: [LUNCH, BUDGET, LOOSE, PEOPLE, MEALS, PLANS, MEMOS, SNACKS],
    },
  });
}, T);
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** A lunch of 45 at home, corrected to 35 at the cafe by words then deleted. */
async function lunchCorrected() {
  const a = await w("lunch was 45 at home", [
    { intent: "insert", table: "lunches", set: { amount: "45", place: "home" } },
  ]);
  const row = a.ops[0].target.row as string;
  const b = await w("DELETED-WORDS: 35 at the cafe", [
    { intent: "correct", table: "lunches", row, set: { amount: "35", place: "CAFE-SECRET" } },
  ]);
  return { row, a: a.seq as number, b: b.seq as number };
}

describe("history as_of: what a removed contribution gave is not given, the row marked", () => {
  it(
    "timeless table: pending, carried out, and cancelled",
    async () => {
      const { row, a, b } = await lunchCorrected();
      expect((await asOf("lunches", { row }, b)).rows[0].values).toEqual({
        amount: "35",
        place: "CAFE-SECRET",
      });
      const del = await deleteSource("DELETED-WORDS");
      const pending = await asOf("lunches", { row }, b);
      expect(text(pending)).not.toContain("CAFE-SECRET");
      expect(text(pending)).not.toContain('"35"');
      expect(pending.rows[0].values).toEqual({});
      expect(pending.rows[0].marks).toMatchObject({ partially_deleted: true });
      // Before the correction, and after the deletion: nothing removed there.
      const before = await asOf("lunches", { row }, a);
      expect(before.rows[0].values).toEqual({ amount: "45", place: "home" });
      expect(before.rows[0].marks?.partially_deleted).toBeUndefined();
      const after = await asOf("lunches", { row }, del.seq);
      expect(after.rows[0].values).toEqual({ amount: "45", place: "home" });
      expect(after.rows[0].marks?.partially_deleted).toBeUndefined();
      // `detailed`: the fields' sources are not given either.
      expect(text(await asOf("lunches", { row }, b, { detail: "detailed" }))).not.toContain(
        "CAFE-SECRET",
      );
      // Cancelled: readable again.
      const { table, slot } = await compiledOf("lunches");
      await cancelDeletion(s.store, {
        slot,
        table,
        row,
        sources: [(await sourceOf("DELETED-WORDS")).seq],
        id: del.deletion.id,
        actor: USER,
        now: ctx().now,
      });
      const back = await asOf("lunches", { row }, b);
      expect(back.rows[0].values).toEqual({ amount: "35", place: "CAFE-SECRET" });
      expect(back.rows[0].marks?.partially_deleted).toBeUndefined();
    },
    T,
  );

  // Carried out, the giver being the write's own block: it is still found once cleared (by the
  // cell's own src_event, src_field, src_k), so the value stays withheld. Not so for a giver that
  // is a restatement, found by what its cleared body named: after execution is open
  // (08-open-questions), and this version does not reach that state.
  it(
    "carried out, the giver the write's own block: still not given",
    async () => {
      const { row, b } = await lunchCorrected();
      await deleteSource("DELETED-WORDS");
      await carriedOut();
      const r = await asOf("lunches", { row }, b);
      expect(text(r)).not.toContain("CAFE-SECRET");
      expect(r.rows[0].marks).toMatchObject({ partially_deleted: true });
    },
    T,
  );

  it(
    "state table: the stretch the removed write gave, its value and both its ends, is not listed",
    async () => {
      const a = await w("budget is 5000 from october", [
        { intent: "insert", table: "budget", valid_from: "2026-10-01", set: { amount: "5000" } },
      ]);
      const entity = a.ops[0].target.entity as string;
      const b = await w("DELETED-WORDS: 4000 for ten days", [
        {
          intent: "update",
          table: "budget",
          entity,
          ver: a.ops[0].ver,
          valid_from: "2026-11-10",
          valid_to: "2026-11-20",
          set: { amount: "SECRET-4000" },
        },
      ]);
      await deleteSource("DELETED-WORDS");
      const r = await asOf("budget", { entity }, b.seq);
      expect(text(r)).not.toContain("SECRET-4000");
      // Its dates are the removed write's words too (the decision on interval ends): its own
      // stretch has nothing left and is not listed; its neighbours' ends there are not given.
      expect(text(r.rows)).not.toContain("2026-11-10");
      expect(text(r.rows)).not.toContain("2026-11-20");
      expect(
        r.rows.map((x: Any) => [x.valid_from, x.valid_to, x.values, x.marks?.partially_deleted]),
      ).toEqual([
        ["2026-10-01", undefined, { amount: "5000", note: null }, true],
        [undefined, null, { amount: "5000", note: null }, true],
      ]);
      expect(r.partially_deleted).toBe(true);
    },
    T,
  );
  // What a reader of the rows as text goes by (05-surfaces «Per-row boundary»): a value left out is
  // a key absent from that stretch's `values`, not a `null`, and the other stretches keep theirs.
  it(
    "state table: a stretch that lost one value keeps its others, the key of the lost one absent",
    async () => {
      const a = await w("budget is 5000 from october, fixed", [
        {
          intent: "insert",
          table: "budget",
          valid_from: "2026-10-01",
          set: { amount: "5000", note: "fixed" },
        },
      ]);
      const entity = a.ops[0].target.entity as string;
      const b = await w("DELETED-WORDS: 4000 from november 10", [
        {
          intent: "update",
          table: "budget",
          entity,
          ver: a.ops[0].ver,
          valid_from: "2026-11-10",
          set: { amount: "SECRET-4000" },
        },
      ]);
      const shape = (r: Any) =>
        r.rows.map((x: Any) => [Object.entries(x.values), x.marks?.partially_deleted ?? null]);
      expect(shape(await asOf("budget", { entity }, b.seq))).toEqual([
        [
          [
            ["amount", "5000"],
            ["note", "fixed"],
          ],
          null,
        ],
        [
          [
            ["amount", "SECRET-4000"],
            ["note", "fixed"],
          ],
          null,
        ],
      ]);
      await deleteSource("DELETED-WORDS");
      const r = await asOf("budget", { entity }, b.seq);
      expect(text(r)).not.toContain("SECRET-4000");
      // The later stretch: `amount` is not there at all, `note` is.
      expect(shape(r)).toEqual([
        [
          [
            ["amount", "5000"],
            ["note", "fixed"],
          ],
          true,
        ],
        [[["note", "fixed"]], true],
      ]);
    },
    T,
  );

  it(
    "state table: the first stretch is the one that lost a value",
    async () => {
      const a = await w("budget is 5000 from october, fixed", [
        {
          intent: "insert",
          table: "budget",
          valid_from: "2026-10-01",
          set: { amount: "5000", note: "fixed" },
        },
      ]);
      const entity = a.ops[0].target.entity as string;
      const b = await w("DELETED-WORDS: it was 4000 until november 10", [
        {
          intent: "update",
          table: "budget",
          entity,
          ver: a.ops[0].ver,
          valid_from: "2026-10-01",
          valid_to: "2026-11-10",
          set: { amount: "SECRET-4000" },
        },
      ]);
      await deleteSource("DELETED-WORDS");
      const r = await asOf("budget", { entity }, b.seq);
      expect(text(r)).not.toContain("SECRET-4000");
      expect(r.rows.map((x: Any) => Object.entries(x.values))).toEqual([
        [["note", "fixed"]],
        [
          ["amount", "5000"],
          ["note", "fixed"],
        ],
      ]);
    },
    T,
  );
});

describe("a stretch with no value a cancellation recorded: its ends go with existence too", () => {
  // The cancellation records the note's stretch with no value again; its start is where the row
  // starts, which only the first write states, and that write is deleted afterwards.
  for (const kept of [false, true])
    it(
      `as_of and changes do not give the day only the removed write states${kept ? ", a later value kept" : ""}`,
      async () => {
        const DAY = "2026-11-03";
        const a = await w("DELETED-WORDS: budget is 5000 from november 3", [
          { intent: "insert", table: "budget", valid_from: DAY, set: { amount: "5000" } },
        ]);
        const entity = a.ops[0].target.entity as string;
        let ver = a.ops[0].ver;
        if (kept) {
          const k = await w("3000 for five days", [
            {
              intent: "update",
              table: "budget",
              entity,
              ver,
              valid_from: "2026-11-20",
              valid_to: "2026-11-25",
              set: { amount: "3000" },
            },
          ]);
          ver = k.ops[0].ver;
        }
        await w("NOTE-WORDS: a note for five days", [
          {
            intent: "update",
            table: "budget",
            entity,
            ver,
            valid_from: "2026-11-10",
            valid_to: "2026-11-15",
            set: { note: "n" },
          },
        ]);
        const first = await deleteSource("NOTE-WORDS");
        const id = first.deletion.id;
        const c: Any = await cancelPending(s.store, anchor, ctx() as never, {
          id,
          request: { content: JSON.stringify({ id, decision: "cancel" }) },
        });
        const op = Number(String(c.item_ver).split(".")[1]);
        // Nothing of the first write deleted yet: the day is given.
        expect((await asOf("budget", { entity }, op)).rows[0].valid_from).toBe(DAY);
        await deleteSource("DELETED-WORDS");
        const r = await asOf("budget", { entity }, op);
        expect(text(r.rows)).not.toContain(DAY);
        expect(text((await changesSince("budget", 0)).changes)).not.toContain(DAY);
        // What kept content states is still given.
        expect(r.rows.map((x: Any) => [x.valid_from, x.valid_to, x.values.note])).toContainEqual([
          "2026-11-10",
          "2026-11-15",
          "n",
        ]);
      },
      T,
    );
});

describe("an item's stretches: a cut only removed content states goes with its day", () => {
  it(
    "the merge base's: the removed write's stretch and its neighbours are one, marked",
    async () => {
      const a = await w("budget is 5000 from november 1", [
        { intent: "insert", table: "budget", valid_from: "2026-11-01", set: { amount: "5000" } },
      ]);
      const entity = a.ops[0].target.entity as string;
      const set = (words: string, ver: string, amount: string, from: string, to: string) =>
        w(words, [
          {
            intent: "update",
            table: "budget",
            entity,
            ver,
            valid_from: from,
            valid_to: to,
            set: { amount },
            acknowledge: ["overwrite"],
          },
        ]);
      const x = await set("DELETED-WORDS", a.ops[0].ver, "4000", "2026-11-10", "2026-11-20");
      const base = x.ops[0].ver as string;
      await set("one for the month", base, "1", "2026-11-05", "2026-11-28");
      const c = await set("two for the month", base, "2", "2026-11-05", "2026-11-28");
      const id = c.ops[0].fields.amount[0].item as string;
      const previous = async () =>
        ((await pending(s.store, ctx(), { id } as never)) as Any).previous as Any;
      const spans = (p: Any) => p.spans.map((y: Any) => [y.valid_from, y.valid_to, y.values]);
      const whole = [
        ["2026-11-05", "2026-11-10", { amount: "5000" }],
        ["2026-11-10", "2026-11-20", { amount: "4000" }],
        ["2026-11-20", "2026-11-28", { amount: "5000" }],
      ];
      expect(spans(await previous())).toEqual(whole);
      const del = await deleteSource("DELETED-WORDS");
      const p = await previous();
      expect(spans(p)).toEqual([["2026-11-05", "2026-11-28", {}]]);
      expect(p).toMatchObject({ exists: true, partially_deleted: true });
      await cancelPending(s.store, anchor, ctx() as never, {
        id: del.deletion.id,
        request: { content: JSON.stringify({ id: del.deletion.id, decision: "cancel" }) },
      });
      expect(spans(await previous())).toEqual(whole);
    },
    T,
  );
});

describe.each(["budget", "loose"])(
  "%s: several deletions on a row, only some carried out: what the pending one removed is not given",
  (table) => {
    // Carrying a deletion out records the row's cells again, those a write still pending deletion
    // gave as well, and the stretches with no value next to them, all at that deletion's place.
    const NOTE = { from: "2026-11-20", to: "2026-11-25" };
    const VALUE = "PENDING-VALUE";
    /** What the write whose deletion is carried out did, apart from the note's days. */
    const OTHER: Record<string, Record<string, unknown>> = {
      "a write of the other field": { intent: "update", set: { amount: "9" } },
      "a write of the same field": { intent: "update", set: { note: "o" } },
      "a write of both fields": { intent: "update", set: { amount: "9", note: "o" } },
      "a revoke": { intent: "revoke" },
    };
    /** Where it lies: apart from the note's stretch, before or after it, or over it. */
    const AT: Record<string, readonly [string, string]> = {
      "before it": ["2026-11-12", "2026-11-16"],
      "after it": ["2026-11-27", "2026-11-29"],
      "over it": ["2026-11-18", "2026-11-28"],
    };
    for (const [what, op] of Object.entries(OTHER))
      for (const [where, [valid_from, valid_to]] of Object.entries(AT))
        for (const noteLast of [true, false])
          for (const noteFirst of [false, true]) {
            // A note is not written where the row is revoked.
            if (what === "a revoke" && where === "over it" && noteLast) continue;
            it(
              `${what} ${where}, the note written ${noteLast ? "last" : "first"} and deleted ${noteFirst ? "first" : "last"}`,
              async () => {
                const a = await w("budget is 5000 from november 1", [
                  {
                    intent: "insert",
                    table,
                    valid_from: "2026-11-01",
                    set: { amount: "5000" },
                  },
                ]);
                const entity = a.ops[0].target.entity as string;
                let ver = a.ops[0].ver;
                const other = async () => {
                  const r = await w("OTHER-WORDS", [
                    { ...op, table, entity, ver, valid_from, valid_to },
                  ]);
                  ver = r.ops[0].ver ?? ver;
                };
                const note = async () => {
                  const r = await w("PENDING-WORDS", [
                    {
                      intent: "update",
                      table,
                      entity,
                      ver,
                      valid_from: NOTE.from,
                      valid_to: NOTE.to,
                      set: { note: VALUE },
                    },
                  ]);
                  ver = r.ops[0].ver ?? ver;
                };
                for (const step of noteLast ? [other, note] : [note, other]) await step();
                const dels: Record<string, Any> = {};
                for (const x of noteFirst ? ["PENDING", "OTHER"] : ["OTHER", "PENDING"])
                  dels[x] = await deleteSource(`${x}-WORDS`);
                const carry = (x: string) =>
                  executeDeletion(s.store, anchor, {
                    tenant: TENANT as never,
                    id: dels[x].deletion.id,
                    now: ctx().now,
                  });
                const top = Math.max(...Object.values(dels).map((d) => Number(d.seq)));
                /** The reads that give the removed write's days or its value. */
                const giving = async () => {
                  const reads: [string, Any][] = [
                    ["changes", await changesSince(table, 0)],
                    ["query", await query(s.store, ctx(), { table } as never)],
                    [
                      "timeline",
                      await history(s.store, ctx(), {
                        table,
                        entity,
                        mode: "timeline",
                      } as never),
                    ],
                  ];
                  for (let at = Number(a.seq); at <= top; at++)
                    reads.push([`as_of ${at}`, await asOf(table, { entity }, at)]);
                  return reads
                    .filter(([, r]) => [NOTE.from, NOTE.to, VALUE].some((x) => text(r).includes(x)))
                    .map(([name]) => name);
                };
                const found = {
                  pending: await giving(),
                  one: [] as string[],
                  both: [] as string[],
                };
                await carry("OTHER");
                found.one = await giving();
                await carry("PENDING");
                found.both = await giving();
                expect(found).toEqual({ pending: [], one: [], both: [] });
              },
              T,
            );
          }
  },
);

describe.each(["budget", "loose"])(
  "%s: three deletions on a row, some carried out or cancelled: what a pending one removed is not given",
  (table) => {
    const VALUE = "PENDING-VALUE";
    /** The writes after the insert; the note's is the one whose deletion stays pending. */
    const WRITES = {
      X: { valid_from: "2026-11-12", valid_to: "2026-11-16", set: { amount: "9" } },
      Y: { valid_from: "2026-11-18", valid_to: "2026-11-28", set: { amount: "8" } },
      N: { valid_from: "2026-11-20", valid_to: "2026-11-25", set: { note: VALUE } },
    } as const;
    type Name = keyof typeof WRITES;
    // `-X` deletes X's source, `+X` cancels that deletion, `!X` carries it out.
    const HISTORIES = [
      // The one carried out is not the first.
      ["-X", "-Y", "-N", "!Y"],
      ["-X", "-N", "-Y", "!Y"],
      ["-N", "-X", "-Y", "!Y"],
      // Two of the three, in either order.
      ["-X", "-Y", "-N", "!X", "!Y"],
      ["-X", "-Y", "-N", "!Y", "!X"],
      ["-X", "-N", "-Y", "!X", "!Y"],
      ["-N", "-X", "-Y", "!Y", "!X"],
      // A cancellation in between.
      ["-X", "+X", "-Y", "-N", "!Y"],
      ["-X", "-Y", "+X", "-N", "!Y"],
      ["-Y", "-X", "+Y", "-N", "!X"],
      ["-X", "-N", "+X", "-Y", "!Y"],
      ["-X", "-Y", "-N", "+Y", "!X"],
      ["-N", "+N", "-X", "-N", "!X"],
      ["-X", "-N", "+N", "-N", "!X"],
      ["-X", "+X", "-X", "-N", "!X"],
    ];
    for (const order of ["XYN", "NXY", "XNY"])
      for (const steps of HISTORIES)
        it(
          `written ${order}: ${steps.join(" ")}`,
          async () => {
            const a = await w("budget is 5000 from november 1", [
              {
                intent: "insert",
                table,
                valid_from: "2026-11-01",
                set: { amount: "5000" },
              },
            ]);
            const entity = a.ops[0].target.entity as string;
            let ver = a.ops[0].ver;
            for (const x of order as Iterable<Name>) {
              const r = await w(`${x}-WORDS`, [
                { intent: "update", table, entity, ver, ...WRITES[x] },
              ]);
              ver = r.ops[0].ver;
            }
            const ids: Record<string, string> = {};
            const removed = new Set<Name>();
            let top = Number(a.seq);
            for (const step of steps) {
              const x = step[1] as Name;
              const id = ids[x] as string;
              if (step[0] === "-") {
                const d = await deleteSource(`${x}-WORDS`);
                ids[x] = d.deletion.id;
                removed.add(x);
              } else if (step[0] === "+") {
                await cancelPending(s.store, anchor, ctx() as never, {
                  id,
                  request: { content: JSON.stringify({ id, decision: "cancel" }) },
                });
                removed.delete(x);
              } else
                await executeDeletion(s.store, anchor, {
                  tenant: TENANT as never,
                  id,
                  now: ctx().now,
                });
              top = await s.store.read(async (tx) =>
                Number(
                  (await tx.query<{ op: unknown }>("SELECT max(op) AS op FROM log_events")).rows[0]
                    ?.op,
                ),
              );
              const reads: [string, Any][] = [
                ["changes", await changesSince(table, 0)],
                ["query", await query(s.store, ctx(), { table } as never)],
              ];
              for (let at = Number(a.seq); at <= top; at++)
                reads.push([`as_of ${at}`, await asOf(table, { entity }, at)]);
              // No read gives the days or the value of a write removed.
              const giving = reads.flatMap(([name, r]) =>
                [...removed].flatMap((y) => {
                  const v = WRITES[y];
                  return [v.valid_from, v.valid_to, ...(y === "N" ? [VALUE] : [])]
                    .filter((z) => text(r).includes(z))
                    .map((z) => `${name}: ${z}`);
                }),
              );
              expect({ after: step, giving }).toEqual({ after: step, giving: [] });
              // The row as it is now has every day the writes kept state.
              const now = text(await asOf(table, { entity }, top));
              const kept = (Object.keys(WRITES) as Name[]).filter((y) => !removed.has(y));
              const missing = kept
                .flatMap((y) => [WRITES[y].valid_from, WRITES[y].valid_to])
                .filter((z) => !now.includes(z));
              expect({ after: step, missing }).toEqual({ after: step, missing: [] });
            }
          },
          T,
        );
  },
);

// A start of `now` is no day in the request itself: the head records the slot's day, or the instant,
// it was taken at, and that is a day the write states.
describe("a write starting now, kept, on a row a pending deletion touches: its start is given", () => {
  // Past midnight in the slot's time zone, still the day before in UTC.
  const at = (hh: string) => ({ ...ctx(), now: `2026-11-10T${hh}:30:00.000Z` });
  for (const [granularity, start, from, to] of [
    ["date", "2026-11-11", "2026-11-20", "2026-11-25"],
    ["instant", "2026-11-10T16:30:00.000Z", "2026-11-20T01:00:00.000Z", "2026-11-25T01:00:00.000Z"],
  ] as const)
    it.each(["pending", "executed", "cancelled"])(
      `by ${granularity}, the deletion %s`,
      async (state) => {
        const made: Any = await schemaDraft(s.store, ctx(), {
          document: {
            slot: "away",
            base_version: null,
            timezone: "Asia/Tokyo",
            tables: [{ ...BUDGET, name: "fares", time: { type: "state", granularity } }],
          },
        } as never);
        expect(made.outcome).toBe("applied");
        const put = (words: string, hh: string, op: Record<string, unknown>): Promise<Any> =>
          write(
            s.store,
            at(hh) as never,
            {
              sv: 1,
              evidence: [{ kind: "user_message", text: words }],
              idempotency_key: `k-${++n}`,
              ops: [{ table: "away.fares", ...op }],
            } as never,
          );
        const a = await put("KEPT-WORDS", "16", { intent: "insert", set: { amount: "5" } });
        const entity = a.ops[0].target.entity as string;
        const b = await put("DELETED-WORDS", "17", {
          intent: "update",
          entity,
          ver: a.ops[0].ver,
          valid_from: from,
          valid_to: to,
          set: { note: "NOTE-SECRET" },
        });
        const d = await deleteSource("DELETED-WORDS");
        if (state === "executed")
          await executeDeletion(s.store, anchor, {
            tenant: TENANT as never,
            id: d.deletion.id,
            now: ctx().now,
          });
        if (state === "cancelled")
          await cancelPending(s.store, anchor, ctx() as never, {
            id: d.deletion.id,
            request: { content: "cancel" },
          });
        // Before the write deleted, and at its deletion.
        for (const op of [a.seq, d.seq]) {
          const r = await asOf("away.fares", { entity }, op);
          expect(r.rows[0]).toMatchObject({ valid_from: start, values: { amount: "5" } });
        }
        const c = await changesSince("away.fares", 0);
        const made0 = c.changes.find((x: Any) => x.seq === a.seq);
        // Carried out, the entry where the erased stretch begins has no interval.
        if (state !== "executed") expect(made0.fields.amount[0].valid.valid_from).toBe(start);
        // The row as it was with the write deleted: neither of its days, unless it was put back.
        if (state !== "executed") {
          const then = text([await asOf("away.fares", { entity }, b.seq), c]);
          for (const x of [from, to, "NOTE-SECRET"])
            expect({ x, given: then.includes(x) }).toEqual({ x, given: state === "cancelled" });
        }
      },
      T,
    );
});

/**
 * The store as a release before 0.6.0 left it: the existence blocks of deletions' results name
 * nothing they rest on, and so no deletion confirmed there lists one.
 */
const asEarlier = () =>
  s.store.write(async (tx) => {
    const blocks = `SELECT c.seq, c.path FROM log_content c JOIN log_events e ON e.seq = c.seq
      WHERE e.type IN ('deletion.confirmed', 'deletion.cancelled') AND c.path ~ '^results/[0-9]+/existence$'`;
    await tx.query(
      `UPDATE log_content SET body = jsonb_set(body::jsonb, '{deps}', '[]')::text
       WHERE (seq, path) IN (${blocks}) AND body::jsonb ? 'deps'`,
    );
    await tx.query(`DELETE FROM pending_blocks WHERE (seq, path) IN (${blocks})`);
  });

describe("no field required: a deletion's results name nothing the row's days rest on", () => {
  // `earlier`: the deletions confirmed by a release before 0.6.0, the store then opened by this one.
  for (const [steps, earlier] of [
    ["-Y", "-P", "!Y", "!P"],
    ["-Y", "-P", "!P", "!Y"],
    ["-Y", "+Y", "-P", "!P"],
  ].flatMap((x) => [[x, false] as const, [x, true] as const]))
    it(
      `the row's days outside the first write's: ${steps.join(" ")}${earlier ? ", confirmed by an earlier release" : ""}`,
      async () => {
        const days = { P: ["2026-03-12", "2026-03-16"], Y: ["2026-09-05", "2026-09-15"] };
        const a = await w("a from may", [
          { intent: "insert", table: "loose", valid_from: "2026-05-01", set: { amount: "a" } },
        ]);
        const entity = a.ops[0].target.entity as string;
        let ver = a.ops[0].ver;
        for (const x of ["P", "Y"] as const) {
          const [valid_from, valid_to] = days[x];
          const r = await w(`${x}-WORDS`, [
            {
              intent: "update",
              table: "loose",
              entity,
              ver,
              valid_from,
              valid_to,
              set: { note: x },
            },
          ]);
          ver = r.ops[0].ver;
        }
        const ids: Record<string, string> = {};
        const removed = new Set<"P" | "Y">();
        for (const step of steps) {
          const x = step[1] as "P" | "Y";
          const id = ids[x] as string;
          if (step[0] === "-") {
            ids[x] = (await deleteSource(`${x}-WORDS`)).deletion.id;
            if (earlier) await asEarlier();
            removed.add(x);
          } else if (step[0] === "+") {
            await cancelPending(s.store, anchor, ctx() as never, {
              id,
              request: { content: JSON.stringify({ id, decision: "cancel" }) },
            });
            removed.delete(x);
          } else
            await executeDeletion(s.store, anchor, { tenant: TENANT as never, id, now: ctx().now });
          const top = await s.store.read(async (tx) =>
            Number(
              (await tx.query<{ op: unknown }>("SELECT max(op) AS op FROM log_events")).rows[0]?.op,
            ),
          );
          const reads = [text(await changesSince("loose", 0))];
          for (let at = Number(a.seq); at <= top; at++)
            reads.push(text(await asOf("loose", { entity }, at)));
          const giving = [...removed].flatMap((y) =>
            days[y].filter((d) => reads.some((r) => r.includes(d))),
          );
          expect({ after: step, giving }).toEqual({ after: step, giving: [] });
        }
      },
      T,
    );
});

// The parameter of a write given neither a start nor an end is listed by no deletion (09 §5.7), so
// it does not tell whether the write is kept: with all it said deleted, the write states no day.
describe("a write given no days, deleted: it does not state the day it was made", () => {
  const TODAY = '"2026-11-10"'; // As a day; every entry has its instant.
  const DAY = "2026-11-12";
  /** `a` in May, `Y` in March, then `P`; the entity, and what every read gives. */
  async function written(p: (on: Record<string, unknown>) => Promise<Any>) {
    const a = await w("a from may", [
      {
        intent: "insert",
        table: "loose",
        valid_from: "2026-05-01",
        valid_to: "2026-06-01",
        set: { amount: "a" },
      },
    ]);
    const on = { intent: "update", table: "loose", entity: a.ops[0].target.entity };
    const y = await w("Y-WORDS", [
      {
        ...on,
        ver: a.ops[0].ver,
        valid_from: "2026-03-05",
        valid_to: "2026-03-15",
        set: { note: "Y" },
      },
    ]);
    const made = await p({ ...on, ver: y.ops[0].ver });
    const reads = async () => {
      const top = await s.store.read(async (tx) =>
        Number(
          (await tx.query<{ op: unknown }>("SELECT max(op) AS op FROM log_events")).rows[0]?.op,
        ),
      );
      const out = [text(await changesSince("loose", 0))];
      for (let at = Number(a.seq); at <= top; at++)
        out.push(text(await asOf("loose", { entity: on.entity }, at)));
      return out;
    };
    return { made, reads };
  }

  it.each([false, true])(
    "also where a block names nothing it rests on: %s",
    async (earlier) => {
      const { reads } = await written((on) => w("P-WORDS", [{ ...on, set: { note: "P" } }]));
      expect((await reads()).some((r) => r.includes(TODAY))).toBe(true);
      const y = await deleteSource("Y-WORDS");
      if (earlier) await asEarlier();
      await deleteSource("P-WORDS");
      if (earlier) await asEarlier();
      expect((await reads()).filter((r) => r.includes(TODAY))).toEqual([]);
      await executeDeletion(s.store, anchor, {
        tenant: TENANT as never,
        id: y.deletion.id,
        now: ctx().now,
      });
      expect((await reads()).filter((r) => r.includes(TODAY))).toEqual([]);
    },
    T,
  );

  it(
    "the words of its value deleted, those of its days kept: it still states them",
    async () => {
      const { made, reads } = await written((on) =>
        write(
          s.store,
          ctx() as never,
          {
            sv: 1,
            evidence: [
              { kind: "user_message", text: "P-WORDS" },
              { kind: "user_message", text: "from the twelfth of november" },
            ],
            idempotency_key: `k-${++n}`,
            ops: [
              {
                ...on,
                valid_from: DAY,
                set: { amount: "P" },
                evidence_by_field: { amount: [0], valid: [1] },
              },
            ],
          } as never,
        ),
      );
      expect(made.status).toBe("saved");
      // Seen where the other judgement, by what the blocks name, says nothing against the day.
      const y = await deleteSource("Y-WORDS");
      await asEarlier();
      await deleteSource("P-WORDS");
      await asEarlier();
      await executeDeletion(s.store, anchor, {
        tenant: TENANT as never,
        id: y.deletion.id,
        now: ctx().now,
      });
      expect((await reads()).some((r) => r.includes(DAY))).toBe(true);
    },
    T,
  );
});

describe("history changes: the side a removed contribution gave is not given, the entry marked", () => {
  it(
    "the correction and the deletion, each with the removed side left out",
    async () => {
      const { a } = await lunchCorrected();
      await deleteSource("DELETED-WORDS");
      const r = await changesSince("lunches", a);
      expect(text(r)).not.toContain("CAFE-SECRET");
      expect(text(r)).not.toContain('"35"');
      const entries = r.changes ?? r.rows ?? r.entries;
      expect(entries.length).toBeGreaterThanOrEqual(2);
      for (const e of entries) expect(e.marks ?? e).toMatchObject({ partially_deleted: true });
    },
    T,
  );

  // `*` as a field: a side only a removed revoke gave is not given, the entry marked.
  it(
    "existence: the side only a removed revoke gave is left out",
    async () => {
      const a = await w("budget is 5000 from november 5", [
        { intent: "insert", table: "budget", valid_from: "2026-11-05", set: { amount: "5000" } },
      ]);
      const entity = a.ops[0].target.entity as string;
      const b = await w("DELETED-WORDS: no budget in early november", [
        {
          intent: "revoke",
          table: "budget",
          entity,
          ver: a.ops[0].ver,
          valid_from: "2026-11-01",
          valid_to: "2026-11-07",
        },
      ]);
      const c = await w("budget was 3000 in early november", [
        {
          intent: "update",
          table: "budget",
          entity,
          ver: b.ops[0].ver,
          valid_from: "2026-11-01",
          valid_to: "2026-11-07",
          set: { amount: "3000" },
        },
      ]);
      const entryOf = (r: Any, seq: number) => r.changes.find((e: Any) => e.seq === seq);
      // Before the deletion: the revoke's side is given.
      const seen = entryOf(await changesSince("budget", 0), c.seq);
      expect(seen.fields["*"]).toEqual([
        {
          before: false,
          after: true,
          valid: {
            valid_from: "2026-11-05",
            valid_to: "2026-11-07",
            valid_to_inclusive: "2026-11-06",
          },
        },
      ]);
      expect(seen.partially_deleted).toBeUndefined();
      await deleteSource("DELETED-WORDS");
      const r = await changesSince("budget", 0);
      const made = entryOf(r, c.seq);
      expect(made.fields["*"]).toEqual([
        {
          after: true,
          valid: {
            valid_from: "2026-11-05",
            valid_to: "2026-11-07",
            valid_to_inclusive: "2026-11-06",
          },
        },
      ]);
      expect(made.partially_deleted).toBe(true);
      // The revoke's own entry: its after side is the removed revoke's.
      const revoked = entryOf(r, b.seq);
      expect(text(revoked.fields["*"] ?? [])).not.toContain("false");
      expect(revoked.partially_deleted).toBe(true);
      // The insert gave nothing removed.
      expect(entryOf(r, a.seq).partially_deleted).toBeUndefined();
    },
    T,
  );

  /**
   * A budget of 5000 from November 1, revoked over [Nov 1, Nov 4) by `first` and over
   * [Nov 4, Nov 7) by `second`, then 3000 over [Nov 1, Nov 7): the entity, and the update's seq.
   */
  async function revokedTwice(first: string, second: string) {
    const a = await w("budget is 5000 from november 1", [
      { intent: "insert", table: "budget", valid_from: "2026-11-01", set: { amount: "5000" } },
    ]);
    const entity = a.ops[0].target.entity as string;
    const revoke = (ver: unknown, valid_from: string, valid_to: string) => ({
      intent: "revoke",
      table: "budget",
      entity,
      ver,
      valid_from,
      valid_to,
    });
    const b = await w(first, [revoke(a.ops[0].ver, "2026-11-01", "2026-11-04")]);
    const c = await w(second, [revoke(b.ops[0].ver, "2026-11-04", "2026-11-07")]);
    const d = await w("budget was 3000 in early november", [
      {
        intent: "update",
        table: "budget",
        entity,
        ver: c.ops[0].ver,
        valid_from: "2026-11-01",
        valid_to: "2026-11-07",
        set: { amount: "3000" },
      },
    ]);
    return { entity, seq: d.seq as number };
  }
  const entryAt = (r: Any, seq: number) => r.changes.find((e: Any) => e.seq === seq);

  const nov = (from: string, to: string, inclusive: string) => ({
    valid_from: `2026-11-${from}`,
    valid_to: `2026-11-${to}`,
    valid_to_inclusive: `2026-11-${inclusive}`,
  });

  // A removed revoke next to a kept one: the stretch is cut at their common end, the kept part's
  // side still given. Not cutting there, or running the pieces together without comparing what
  // each hides, gives one stretch.
  it(
    "existence: a removed revoke next to a kept one, the kept one's side still given",
    async () => {
      const { seq } = await revokedTwice(
        "KEPT-WORDS: none to nov 4",
        "DELETED-WORDS: none to nov 7",
      );
      const seen = entryAt(await changesSince("budget", 0), seq);
      expect(seen.fields["*"]).toEqual([
        { before: false, after: true, valid: nov("01", "07", "06") },
      ]);
      expect(seen.partially_deleted).toBeUndefined();
      await deleteSource("DELETED-WORDS");
      const made = entryAt(await changesSince("budget", 0), seq);
      expect(made.fields["*"]).toEqual([
        { before: false, after: true, valid: nov("01", "04", "03") },
        { after: true, valid: nov("04", "07", "06") },
      ]);
      expect(made.partially_deleted).toBe(true);
    },
    T,
  );

  it(
    "existence: of two revokes only the first removed, the second's side still given",
    async () => {
      const { seq } = await revokedTwice(
        "DELETED-ONE: none to nov 4",
        "DELETED-TWO: none to nov 7",
      );
      await deleteSource("DELETED-ONE");
      const made = entryAt(await changesSince("budget", 0), seq);
      expect(made.fields["*"]).toEqual([
        { after: true, valid: nov("01", "04", "03") },
        { before: false, after: true, valid: nov("04", "07", "06") },
      ]);
      expect(made.partially_deleted).toBe(true);
    },
    T,
  );

  it(
    "existence: the deletion cancelled, the entry reads as before it, unmarked",
    async () => {
      const { entity, seq } = await revokedTwice(
        "KEPT-WORDS: none to nov 4",
        "DELETED-WORDS: none to nov 7",
      );
      const seen = entryAt(await changesSince("budget", 0), seq);
      const del = await deleteSource("DELETED-WORDS");
      const { table, slot } = await compiledOf("budget");
      await cancelDeletion(s.store, {
        slot,
        table,
        row: entity,
        sources: [(await sourceOf("DELETED-WORDS")).seq],
        id: del.deletion.id,
        actor: USER,
        now: ctx().now,
      });
      expect(entryAt(await changesSince("budget", 0), seq)).toEqual(seen);
    },
    T,
  );

  // One write revoking two neighbouring stretches, each op with its own evidence: the revoke's own
  // entry is cut at the removed op's end on its after side, the update's on its before side.
  it(
    "existence: one write's two neighbouring revokes, only one op's evidence deleted",
    async () => {
      const a = await w("budget is 5000 from november 1", [
        { intent: "insert", table: "budget", valid_from: "2026-11-01", set: { amount: "5000" } },
      ]);
      const entity = a.ops[0].target.entity as string;
      const revoke = (valid_from: string, valid_to: string, ref: number) => ({
        intent: "revoke",
        table: "budget",
        entity,
        ver: a.ops[0].ver,
        valid_from,
        valid_to,
        evidence_refs: [ref],
      });
      const b: Any = await write(s.store, ctx(), {
        sv: 1,
        evidence: [
          { kind: "user_message", text: "KEPT-WORDS: none to nov 4" },
          { kind: "user_message", text: "DELETED-WORDS: none to nov 7" },
        ],
        idempotency_key: `k-${++n}`,
        ops: [revoke("2026-11-01", "2026-11-04", 0), revoke("2026-11-04", "2026-11-07", 1)],
      });
      const c = await w("budget was 3000 in early november", [
        {
          intent: "update",
          table: "budget",
          entity,
          ver: b.ops[1].ver,
          valid_from: "2026-11-01",
          valid_to: "2026-11-07",
          set: { amount: "3000" },
        },
      ]);
      await deleteSource("DELETED-WORDS");
      const r = await changesSince("budget", 0);
      const revoked = entryAt(r, b.seq);
      // The second stretch's end, Nov 7, only the deleted words state: no cell or item kept gives
      // it (the existence from Nov 7 is cut there by that revoke), so it is left out (03-deletion
      // «Version table»); its start, Nov 4, the kept revoke states as its end, so it is given.
      expect(revoked.fields["*"]).toEqual([
        { before: true, after: false, valid: nov("01", "04", "03") },
        { before: true, valid: { valid_from: "2026-11-04" } },
      ]);
      expect(revoked.partially_deleted).toBe(true);
      const made = entryAt(r, c.seq);
      expect(made.fields["*"]).toEqual([
        { before: false, after: true, valid: nov("01", "04", "03") },
        { after: true, valid: nov("04", "07", "06") },
      ]);
      expect(made.partially_deleted).toBe(true);
    },
    T,
  );

  // Carried out, the entity's record from o to c is erased: between them only the entries at o
  // and at c, of fixed shape (04-contract «`history`», how the two are recognized).
  it(
    "existence: the deletion carried out, only the entries at o and at c",
    async () => {
      const { seq } = await revokedTwice(
        "KEPT-WORDS: none to nov 4",
        "DELETED-WORDS: none to nov 7",
      );
      const del = await deleteSource("DELETED-WORDS");
      await executeDeletion(s.store, anchor, {
        tenant: TENANT as never,
        id: del.deletion.id,
        now: ctx().now,
      });
      const r = await changesSince("budget", 0);
      expect(entryAt(r, seq)).toBeUndefined();
      const ends = r.changes.filter((e: Any) => e.intent === "deletion");
      expect(ends.map((e: Any) => e.fields["*"])).toEqual([{ after: true }, { before: true }]);
      const [c, o] = ends.map((e: Any) => e.seq as number);
      expect(r.changes.filter((e: Any) => e.seq > o && e.seq < c)).toEqual([]);
    },
    T,
  );
});

/** How a read ends: refused with [code, reason], or "given". */
const outcome = (p: Promise<unknown>) =>
  p.then(
    () => "given",
    (e: { code?: string; detail?: { reason?: string } }) => {
      if (e.code === undefined) throw e;
      return [e.code, e.detail?.reason];
    },
  );

describe("a query's later page, read as of its first page's operation", () => {
  it(
    "after a deletion between the pages: the position expired, read again from the first page",
    async () => {
      // Newest first: the corrected lunch is on the second page.
      await lunchCorrected();
      await w("another lunch", [
        { intent: "insert", table: "lunches", set: { amount: "10", place: "aaa" } },
      ]);
      const first: Any = await query(s.store, ctx(), { table: "lunches", limit: 1 });
      expect(first.rows.map((x: Any) => x.values.amount)).toEqual(["10"]);
      const position = first.next_position ?? first.position ?? first.next;
      expect(position, text(first)).toBeDefined();
      await deleteSource("DELETED-WORDS");
      // What is not given changed between the pages: the position expired (04-contract §15).
      expect(
        await outcome(query(s.store, ctx(), { table: "lunches", limit: 1, position })),
      ).toEqual(["handle_expired", "deletion_changed"]);
      // Read again from the first page: the removed value is not there.
      const again: Any = await query(s.store, ctx(), { table: "lunches" });
      expect(text(again)).not.toContain("CAFE-SECRET");
    },
    T,
  );
});

describe("what the deletion itself gave, and the other reads by record time", () => {
  it(
    "a value the deletion restated is given, unmarked; a later page agrees with the first page",
    async () => {
      // 4000; a source later deleted corrects it; 6000; an undo of the 6000 writes back the
      // deleted source's value; the deletion restates that write-back as 4000, keeping its k.
      const w0 = await w("person at 4000", [
        { intent: "insert", table: "people", set: { name: "v4000", tag: "x" } },
      ]);
      const row = w0.ops[0].target.row as string;
      const a = await w("DELETED-WORDS: NAME-SECRET", [
        { intent: "correct", table: "people", row, set: { name: "NAME-SECRET" } },
      ]);
      const b = await w("six", [
        { intent: "correct", table: "people", row, set: { name: "v6000" } },
      ]);
      const u = await w("undo six", [
        { table: "people", row, ver: b.ops[0].ver, revert: { undo: b.seq } },
      ]);
      // Another person after, so that this one is on the second page of a query.
      await w("another", [{ intent: "insert", table: "people", set: { name: "other", tag: "y" } }]);
      const first: Any = await query(s.store, ctx(), { table: "people", limit: 1 });
      const del = await deleteSource("DELETED-WORDS");
      // One more after the deletion: this person (versioned by the deletion) on page two again.
      await w("a third", [{ intent: "insert", table: "people", set: { name: "third", tag: "z" } }]);
      const now: Any = await query(s.store, ctx(), { table: "people" });
      expect(now.rows.find((x: Any) => x.row === row).values).toEqual({ name: "v4000", tag: "x" });
      const atDeletion = await asOf("people", { row }, del.seq);
      expect(atDeletion.rows[0].values).toEqual({ name: "v4000", tag: "x" });
      expect(atDeletion.rows[0].marks?.partially_deleted).toBeUndefined();
      for (const op of [a.seq, u.seq]) {
        const r = await asOf("people", { row }, op);
        expect(text(r)).not.toContain("NAME-SECRET");
        expect(r.rows[0].marks).toMatchObject({ partially_deleted: true });
      }
      // A page read as of an operation after the deletion: as a first page in that state.
      const again: Any = await query(s.store, ctx(), { table: "people", limit: 1 });
      const later: Any = await query(s.store, ctx(), {
        table: "people",
        limit: 1,
        position: again.next_position,
      });
      expect(later.rows[0].values).toEqual({ name: "v4000", tag: "x" });
      expect(later.rows[0].marks?.partially_deleted).toBeUndefined();
      // And the later page of a first page from before the deletion: its position expired
      // (04-contract §15); read by record time, the value is withheld (as `atDeletion` shows).
      expect(
        await outcome(
          query(s.store, ctx(), { table: "people", limit: 1, position: first.next_position }),
        ),
      ).toEqual(["handle_expired", "deletion_changed"]);
    },
    T,
  );

  it(
    "a state table over an interval: the later page expired, the stretch withheld by record time",
    async () => {
      const a = await w("budget is 5000 from october", [
        { intent: "insert", table: "budget", valid_from: "2026-10-01", set: { amount: "5000" } },
      ]);
      const entity = a.ops[0].target.entity as string;
      const b = await w("DELETED-WORDS: 4000 for ten days", [
        {
          intent: "update",
          table: "budget",
          entity,
          ver: a.ops[0].ver,
          valid_from: "2026-11-10",
          valid_to: "2026-11-20",
          set: { amount: "SECRET-4000" },
        },
      ]);
      const during = { table: "budget", valid_during: ["2026-10-01", null], limit: 1 };
      const first: Any = await query(s.store, ctx(), during);
      expect(first.rows[0].valid_from).toBe("2026-10-01");
      await deleteSource("DELETED-WORDS");
      expect(
        await outcome(query(s.store, ctx(), { ...during, position: first.next_position })),
      ).toEqual(["handle_expired", "deletion_changed"]);
      // Read by record time as of the removed write: neither its value nor its dates, its own
      // stretch not listed (nothing of it left), the result marked.
      const r = await asOf("budget", { entity }, b.seq);
      expect(text(r)).not.toContain("SECRET-4000");
      expect(text(r.rows)).not.toContain("2026-11-10");
      expect(r.partially_deleted).toBe(true);
    },
    T,
  );

  it(
    "as_of paged after a deletion confirmed before its first page: the pages are the whole read, withheld and marked",
    async () => {
      // The deletion is before the first page, so the position is not expired, and the stretch
      // the removed write gave is read page by page: as the whole read gives it.
      const a = await w("budget is 5000 from october", [
        { intent: "insert", table: "budget", valid_from: "2026-10-01", set: { amount: "5000" } },
      ]);
      const entity = a.ops[0].target.entity as string;
      const b = await w("DELETED-WORDS: 4000 for ten days", [
        {
          intent: "update",
          table: "budget",
          entity,
          ver: a.ops[0].ver,
          valid_from: "2026-11-10",
          valid_to: "2026-11-20",
          set: { amount: "SECRET-4000" },
        },
      ]);
      await deleteSource("DELETED-WORDS");
      const params = { table: "budget", entity, mode: "as_of", as_of: b.seq };
      const whole: Any = await history(s.store, ctx(), params);
      const rows: Any[] = [];
      let position: string | undefined;
      for (let i = 0; i < 10; i++) {
        const p: Any = await history(s.store, ctx(), {
          ...params,
          limit: 1,
          ...(position !== undefined ? { position } : {}),
        });
        rows.push(...p.rows);
        position = p.next_position;
        if (position === undefined) break;
      }
      const shape = (r: Any[]) =>
        r.map((x: Any) => [x.valid_from, x.valid_to, x.values, x.marks?.partially_deleted ?? null]);
      expect(rows.length).toBeGreaterThan(1);
      expect(text(rows)).not.toContain("SECRET-4000");
      expect(shape(rows)).toEqual(shape(whole.rows));
      expect(rows.some((x: Any) => x.marks?.partially_deleted === true)).toBe(true);
    },
    T,
  );

  it(
    "timeline: an operation's value before, when a removed contribution gave it, is not given",
    async () => {
      const { row } = await lunchCorrected();
      await w("now the bistro", [
        { intent: "correct", table: "lunches", row, set: { place: "bistro" } },
      ]);
      expect(text(await history(s.store, ctx(), { table: "lunches", row }))).toContain(
        "CAFE-SECRET",
      );
      await deleteSource("DELETED-WORDS");
      const t = await history(s.store, ctx(), { table: "lunches", row });
      expect(text(t)).not.toContain("CAFE-SECRET");
    },
    T,
  );

  it(
    "a referenced row's summary (detailed): the removed value left out, the referring row marked",
    async () => {
      const p = await w("DELETED-WORDS: his name is NAME-SECRET", [
        { intent: "insert", table: "people", set: { name: "NAME-SECRET", tag: "t1" } },
      ]);
      const person = p.ops[0].target.row as string;
      // The tag from a source that stays.
      await w("his tag is t2", [
        { intent: "correct", table: "people", row: person, set: { tag: "t2" } },
      ]);
      const m = await w("a meal with him", [
        { intent: "insert", table: "meals", set: { day: "2026-11-01", person } },
      ]);
      const meal = m.ops[0].target.row as string;
      const before = await asOf("meals", { row: meal }, m.seq, { detail: "detailed" });
      expect(text(before)).toContain("NAME-SECRET");
      await deleteSource("DELETED-WORDS");
      const r = await asOf("meals", { row: meal }, m.seq, { detail: "detailed" });
      expect(text(r)).not.toContain("NAME-SECRET");
      expect(r.rows[0].detail.fields.person.ref.values).toEqual({ tag: "t2" });
      expect(r.rows[0].marks).toMatchObject({ partially_deleted: true });
    },
    T,
  );

  it(
    "a withheld stretch never runs together with neighbours that would read the same",
    async () => {
      // The removed write gives only `note`; withheld, the stretch reads as its neighbours do.
      const a = await w("budget is 5000 from october", [
        { intent: "insert", table: "budget", valid_from: "2026-10-01", set: { amount: "5000" } },
      ]);
      const entity = a.ops[0].target.entity as string;
      const b = await w("DELETED-WORDS: a note for ten days", [
        {
          intent: "update",
          table: "budget",
          entity,
          ver: a.ops[0].ver,
          valid_from: "2026-11-10",
          valid_to: "2026-11-20",
          set: { note: "NOTE-SECRET" },
        },
      ]);
      // A query's first page before the deletion: its next page expired after it (04-contract
      // §15). Read by record time, the withheld stretch stays apart from its neighbours.
      const during = { table: "budget", valid_during: ["2026-10-01", null], limit: 1 };
      const first: Any = await query(s.store, ctx(), during);
      await deleteSource("DELETED-WORDS");
      expect(
        await outcome(query(s.store, ctx(), { ...during, position: first.next_position })),
      ).toEqual(["handle_expired", "deletion_changed"]);
      const r = await asOf("budget", { entity }, b.seq);
      expect(text(r)).not.toContain("NOTE-SECRET");
      // Three stretches still; the note's dates were the removed write's words, so the ends at
      // 11-10 and 11-20 are not given either (the decision on interval ends), and the stretches
      // whose start is not given come after the others.
      expect(
        r.rows.map((x: Any) => [x.valid_from, x.valid_to, x.values, x.marks?.partially_deleted]),
      ).toEqual([
        ["2026-10-01", undefined, { amount: "5000", note: null }, true],
        [undefined, undefined, { amount: "5000" }, true],
        [undefined, null, { amount: "5000", note: null }, true],
      ]);
      expect(text(r.rows)).not.toContain("2026-11-10");
      expect(text(r.rows)).not.toContain("2026-11-20");
    },
    T,
  );

  it(
    "changes: from one removed value to another is still a change, its entry marked",
    async () => {
      const a = await w("lunch was 45", [
        { intent: "insert", table: "lunches", set: { amount: "45", place: "home" } },
      ]);
      const row = a.ops[0].target.row as string;
      await w("DELETED-ONE", [
        { intent: "correct", table: "lunches", row, set: { place: "SECRET-A" } },
      ]);
      const two = await w("DELETED-TWO", [
        { intent: "correct", table: "lunches", row, set: { place: "SECRET-B" } },
      ]);
      await deleteSource("DELETED-ONE", "DELETED-TWO");
      const r = await changesSince("lunches", a.seq);
      expect(text(r)).not.toContain("SECRET-");
      const entry = r.changes.find((e: Any) => e.seq === two.seq);
      expect(entry, text(r)).toBeDefined();
      expect(entry.partially_deleted).toBe(true);
    },
    T,
  );
});

describe("the block that gave a cell its value, and the deletions confirmed after it was recorded", () => {
  /** 4000 by X; S1 corrects it; 6000; an undo of the 6000 writes back S1's value. */
  async function restatedLater() {
    const w0 = await w("X-WORDS person at 4000", [
      { intent: "insert", table: "people", set: { name: "X-4000", tag: "x" } },
    ]);
    const row = w0.ops[0].target.row as string;
    const a = await w("S1-WORDS", [
      { intent: "correct", table: "people", row, set: { name: "S1-VALUE" } },
    ]);
    const b = await w("six", [{ intent: "correct", table: "people", row, set: { name: "v6000" } }]);
    const u = await w("undo six", [
      { table: "people", row, ver: b.ops[0].ver, revert: { undo: b.seq } },
    ]);
    return { row, w0: w0.seq as number, a: a.seq as number, u: u.seq as number };
  }
  const nameAt = async (row: string, op: number) => {
    const r = await asOf("people", { row }, op);
    return { values: r.rows[0]?.values, partial: r.rows[0]?.marks?.partially_deleted === true };
  };

  it(
    "D1 restates the write-back with X's value; D2 then deletes X: the restated cell is withheld too",
    async () => {
      const { row, u } = await restatedLater();
      const d1 = await deleteSource("S1-WORDS");
      // D1 alone: its own restatement gives X's value, not withheld.
      expect(await nameAt(row, d1.seq)).toEqual({
        values: { name: "X-4000", tag: "x" },
        partial: false,
      });
      expect((await nameAt(row, u)).values).toEqual({ tag: "x" });
      await deleteSource("X-WORDS");
      // D2 lists D1's restatement: the cell recorded at D1 is now of deleted content as well.
      const at19 = await asOf("people", { row }, d1.seq);
      expect(text(at19)).not.toContain("X-4000");
      expect(at19.rows[0].marks).toMatchObject({ partially_deleted: true });
    },
    T,
  );

  it(
    "D1 confirmed then cancelled: nothing is withheld for it any more, before or after",
    async () => {
      const { row, a, u } = await restatedLater();
      const d1 = await deleteSource("S1-WORDS");
      expect((await nameAt(row, a)).partial).toBe(true);
      const { table, slot } = await compiledOf("people");
      await cancelDeletion(s.store, {
        slot,
        table,
        row,
        sources: [(await sourceOf("S1-WORDS")).seq],
        id: d1.deletion.id,
        actor: USER,
        now: ctx().now,
      });
      expect(await nameAt(row, a)).toEqual({
        values: { name: "S1-VALUE", tag: "x" },
        partial: false,
      });
      expect(await nameAt(row, u)).toEqual({
        values: { name: "S1-VALUE", tag: "x" },
        partial: false,
      });
      expect(await nameAt(row, d1.seq)).toEqual({
        values: { name: "X-4000", tag: "x" },
        partial: false,
      });
      // After the cancellation, as now.
      const now: Any = await query(s.store, ctx(), { table: "people" });
      const latest = await nameAt(row, Number(String(now.rows[0].ver).slice(1).split(".")[0]));
      expect(latest).toEqual({ values: now.rows[0].values, partial: false });
    },
    T,
  );

  it(
    "D1 restates, its cancellation restates again, D2 lists only D1's: the cancellation's cell is given",
    async () => {
      const { row } = await restatedLater();
      const d1 = await deleteSource("S1-WORDS");
      const { table, slot } = await compiledOf("people");
      await cancelDeletion(s.store, {
        slot,
        table,
        row,
        sources: [(await sourceOf("S1-WORDS")).seq],
        id: d1.deletion.id,
        actor: USER,
        now: ctx().now,
      });
      const cancelled = await s.store.read(async (tx) => {
        const r = await tx.query<{ seq: unknown }>(
          "SELECT max(seq) AS seq FROM log_events WHERE type = 'deletion.cancelled'",
        );
        return Number(r.rows[0]?.seq);
      });
      // The cancellation restates the write-back with S1's value again: the cell it records.
      expect(await nameAt(row, cancelled)).toEqual({
        values: { name: "S1-VALUE", tag: "x" },
        partial: false,
      });
      // D2 deletes X: it lists D1's restatement (which carried X's value), not the
      // cancellation's. The name cell the cancellation recorded is given by the cancellation's;
      // the tag X's own insert gave is withheld, as D2 deletes X.
      await deleteSource("X-WORDS");
      expect(await nameAt(row, cancelled)).toEqual({
        values: { name: "S1-VALUE" },
        partial: true,
      });
      // The cell D1 recorded, given by D1's restatement, is withheld now.
      const atD1 = await asOf("people", { row }, d1.seq);
      expect(text(atD1)).not.toContain("X-4000");
    },
    T,
  );
});

// A deletion event's record of its change is not to be trusted where a deletion in the current
// deleted set lists a block of it: the unit counts as changed whole (03-data-model/09-references-
// conflict-sync «Conflict criteria», L's interval). 5000 from 10-01 (A); 3000 for 12-01..12-20 (B); 7000 from
// 12-25 (C). D1 deletes B: its change is over 12-01..12-20 only, and its results carry the 7000
// stretch resting on C's item. D2 deletes C, which lists that block of D1's results; D2 itself
// changes 12-25 on only. A write that saw the version before D1 writes 4000 over 11-01..11-10, far
// from both changes.
describe("a missed deletion whose record a later deletion lists: changed whole", () => {
  const history = async () => {
    const a = await w("A 5000 from October", [
      { intent: "insert", table: "budget", set: { amount: "5000" }, valid_from: "2026-10-01" },
    ]);
    const e = a.ops[0].target.entity as string;
    const b = await w("B 3000 for December", [
      {
        intent: "update",
        table: "budget",
        entity: e,
        ver: a.ops[0].ver,
        set: { amount: "3000" },
        valid_from: "2026-12-01",
        valid_to: "2026-12-20",
      },
    ]);
    const c = await w("C 7000 from Christmas", [
      {
        intent: "update",
        table: "budget",
        entity: e,
        ver: b.ops[0].ver,
        set: { amount: "7000" },
        valid_from: "2026-12-25",
      },
    ]);
    await deleteSource("B 3000 for December");
    const d2 = await deleteSource("C 7000 from Christmas");
    const write = () =>
      w("4000 for early November", [
        {
          intent: "update",
          table: "budget",
          entity: e,
          ver: c.ops[0].ver,
          set: { amount: "4000" },
          valid_from: "2026-11-01",
          valid_to: "2026-11-10",
        },
      ]);
    return { d2, write };
  };

  it(
    "D2 pending: D1's change on the amount counts whole, and the write is a candidate",
    async () => {
      const { write } = await history();
      const r = await write();
      expect(r.ops[0].fields.amount.map((x: Any) => x.result)).toEqual(["candidate"]);
      // What D2 took away (7000, from 12-25) is not in the answer.
      expect(text(r)).not.toContain("7000");
      expect(text(r)).not.toContain("2026-12-25");
    },
    T,
  );

  it(
    "D2 cancelled: D1's record is trusted again, and the write far from its change is applied",
    async () => {
      const { d2, write } = await history();
      const id = d2.deletion.id as string;
      await cancelPending(
        s.store,
        anchor,
        ctx() as never,
        {
          id,
          request: { content: JSON.stringify({ id, decision: "cancel" }) },
        } as never,
      );
      const r = await write();
      expect(r.ops[0].fields.amount.map((x: Any) => x.result)).toEqual(["applied"]);
    },
    T,
  );
});

// Where a deletion leaves the entity with no value, its record of a field rests on no field item
// in effect there (09-event-format §5.9 "Which to list": the gaps of "existence" give it), so a
// later deletion of such an item does not list it, and a write that missed both is judged by the
// intervals they recorded (03-data-model/09-references-conflict-sync «Conflict criteria», L's interval).
// 1 from 10-01 creates the entity (A); note 1 for 11-01..11-03 (B); 9 from 11-07 (D). Delete A:
// no value before 11-07. Delete B. Cancel the first deletion. A write with A's version sets the
// note from 11-11, which no deletion changed.
describe("a deletion that left the entity with no value, and a later deletion of a note there", () => {
  it(
    "the write far from both changes is applied",
    async () => {
      const a = await w("A 1 from October", [
        { intent: "insert", table: "budget", set: { amount: "1" }, valid_from: "2026-10-01" },
      ]);
      const e = a.ops[0].target.entity as string;
      const b = await w("B note for early November", [
        {
          intent: "update",
          table: "budget",
          entity: e,
          ver: a.ops[0].ver,
          set: { note: "1" },
          valid_from: "2026-11-01",
          valid_to: "2026-11-03",
        },
      ]);
      await w("D 9 from 11-07", [
        {
          intent: "update",
          table: "budget",
          entity: e,
          ver: b.ops[0].ver,
          set: { amount: "9" },
          valid_from: "2026-11-07",
        },
      ]);
      const first = await deleteSource("A 1 from October");
      await deleteSource("B note for early November");
      const id = first.deletion.id as string;
      await cancelPending(
        s.store,
        anchor,
        ctx() as never,
        { id, request: { content: JSON.stringify({ id, decision: "cancel" }) } } as never,
      );
      const r = await w("the note from 11-11", [
        {
          intent: "update",
          table: "budget",
          entity: e,
          ver: a.ops[0].ver,
          set: { note: "1" },
          valid_from: "2026-11-11",
        },
      ]);
      expect(r.ops[0].fields.note.map((x: Any) => x.result)).toEqual(["applied"]);
    },
    T,
  );
});

// 1 from 10-01 (A, S1); 1 from 11-01 with its evidence pointed at (B, S2), a corroboration.
// Deleting S1 (pending) leaves B giving 1 from 11-01: the replay judged B again. A's version was
// current until that deletion, so B counts only where the deletion's record has it give the value
// (09-references-conflict-sync «Conflict criteria», the interval of L): 1 there before and after,
// no change the write did not see. A write with A's version sets x over 11-01..11-03: applied
// (history one of the decision record version-current-until-deletion).
describe("a corroboration a deletion made give the value, a write that missed the deletion", () => {
  it(
    "judged on the state after the deletion: the version seen was current until it, applied",
    async () => {
      const a = await w("S1 one from October", [
        { intent: "insert", table: "budget", set: { amount: "1" }, valid_from: "2026-10-01" },
      ]);
      const e = a.ops[0].target.entity as string;
      const b = await w("S2 one from November", [
        {
          intent: "update",
          table: "budget",
          entity: e,
          ver: a.ops[0].ver,
          set: { amount: "1" },
          valid_from: "2026-11-01",
          acknowledge: ["overwrite"],
          evidence_by_field: { amount: [0] },
        },
      ]);
      expect(b.ops[0].fields.amount.map((x: Any) => x.result)).toEqual(["corroborated"]);
      const d = await deleteSource("S1 one from October");
      const r = await w("x early November", [
        {
          intent: "update",
          table: "budget",
          entity: e,
          ver: a.ops[0].ver,
          set: { amount: "x" },
          valid_from: "2026-11-01",
          valid_to: "2026-11-03",
        },
      ]).then(
        (x: Any) => x.ops[0].fields.amount.map((y: Any) => [y.result, y.effective]),
        (x: Any) => ({ code: x.code, detail: x.detail }),
      );
      void d;
      expect(r.map((x: unknown[]) => x[0])).toEqual(["applied"]);
    },
    T,
  );

  // The exemption holds only as a write enters the log; a later deletion's replay judges it again
  // without it. No sample pins this restriction, here or in the reference evaluator: here an
  // operation after D1 on the entity has the row read as the log last gave it, and 07-scope-v1
  // §3.4 case (2) refuses that write before this rule is reached; in the reference the histories
  // that reach it give the same answer either way. In the kernel it holds by construction: a
  // replay builds its input from the records, without `exempt`.

  // History one, the write with a default end (only `valid_from`): the item counts at its own
  // number, so a candidate (09-references-conflict-sync «Conflict criteria»).
  it(
    "history one, the write with a default end: a candidate",
    async () => {
      const a = await w("S1 one from October", [
        { intent: "insert", table: "budget", set: { amount: "1" }, valid_from: "2026-10-01" },
      ]);
      const e = a.ops[0].target.entity as string;
      await w("S2 one from November", [
        {
          intent: "update",
          table: "budget",
          entity: e,
          ver: a.ops[0].ver,
          set: { amount: "1" },
          valid_from: "2026-11-01",
          acknowledge: ["overwrite"],
          evidence_by_field: { amount: [0] },
        },
      ]);
      await deleteSource("S1 one from October");
      const r = await w("x from November", [
        {
          intent: "update",
          table: "budget",
          entity: e,
          ver: a.ops[0].ver,
          set: { amount: "x" },
          valid_from: "2026-11-01",
        },
      ]).then(
        (x: Any) => x.ops[0].fields.amount.map((y: Any) => y.result),
        (x: Any) => ({ code: x.code, detail: x.detail }),
      );
      expect(r).toEqual(["candidate"]);
    },
    T,
  );

  // History one on a field group (amount and note one conflict unit): the corroboration gives both,
  // the write sets amount alone. A field group counts at its own number, so a candidate; one
  // field's exemption takes nothing from the other's change (09-references-conflict-sync
  // «Conflict criteria»).
  it(
    "history one on a field group, the write setting one of its fields: a candidate",
    async () => {
      const a = await w("S1 one from October", [
        {
          intent: "insert",
          table: "plans",
          set: { amount: "1", note: "n" },
          valid_from: "2026-10-01",
        },
      ]);
      const e = a.ops[0].target.entity as string;
      const b = await w("S2 one from November", [
        {
          intent: "update",
          table: "plans",
          entity: e,
          ver: a.ops[0].ver,
          set: { amount: "1", note: "n" },
          valid_from: "2026-11-01",
          acknowledge: ["overwrite"],
          evidence_by_field: { amount: [0], note: [0] },
        },
      ]);
      expect(b.ops[0].fields.amount.map((x: Any) => x.result)).toEqual(["corroborated"]);
      await deleteSource("S1 one from October");
      const r = await w("x early November", [
        {
          intent: "update",
          table: "plans",
          entity: e,
          ver: a.ops[0].ver,
          set: { amount: "x" },
          valid_from: "2026-11-01",
          valid_to: "2026-11-03",
        },
      ]).then(
        (x: Any) => x.ops[0].fields.amount.map((y: Any) => y.result),
        (x: Any) => ({ code: x.code, detail: x.detail }),
      );
      expect(r).toEqual(["candidate"]);
    },
    T,
  );

  // History two: B gave the entity a version between A's and the deletion (2 from 11-01, S3), C
  // corroborates it (S4); deleting S3 makes C give the 2. A's version was old before the deletion:
  // C counts at its own number, and a write with A's version over 11-01..11-03 is a candidate.
  it(
    "the version seen was old before the deletion: a candidate",
    async () => {
      const a = await w("S1 one from October", [
        { intent: "insert", table: "budget", set: { amount: "1" }, valid_from: "2026-10-01" },
      ]);
      const e = a.ops[0].target.entity as string;
      const b = await w("S3 two from November", [
        {
          intent: "update",
          table: "budget",
          entity: e,
          ver: a.ops[0].ver,
          set: { amount: "2" },
          valid_from: "2026-11-01",
        },
      ]);
      const c = await w("S4 two indeed", [
        {
          intent: "update",
          table: "budget",
          entity: e,
          ver: b.ops[0].ver,
          set: { amount: "2" },
          valid_from: "2026-11-01",
          acknowledge: ["overwrite"],
          evidence_by_field: { amount: [0] },
        },
      ]);
      expect(c.ops[0].fields.amount.map((x: Any) => x.result)).toEqual(["corroborated"]);
      await deleteSource("S3 two from November");
      const r = await w("x early November", [
        {
          intent: "update",
          table: "budget",
          entity: e,
          ver: a.ops[0].ver,
          set: { amount: "x" },
          valid_from: "2026-11-01",
          valid_to: "2026-11-03",
        },
      ]).then(
        (x: Any) => x.ops[0].fields.amount.map((y: Any) => y.result),
        (x: Any) => ({ code: x.code, detail: x.detail }),
      );
      expect(r).toEqual(["candidate"]);
    },
    T,
  );
});

// A write that missed a pending deletion whose replay judged again an item at or before the version
// the write saw: judged on the state the deletion leaves, the re-judged item laid over the state
// the write saw; the deletion changed the amount after that version, so a candidate, not a no-op
// (as the reference evaluator has it). #7 1 from 10-01 (S1); #10 2 from 10-01 (S3); #13 5 from 10-01 with #7's version, meeting
// #10: a candidate; #16 a note. Deleting S3 makes #13 give 5. A write with #16's version sets 1
// over 11-01..11-03.
describe("a write that missed a deletion whose replay judged again an item it saw", () => {
  it(
    "judged on the state after the deletion: a candidate, not a no-op",
    async () => {
      const a = await w("S1 one from October", [
        { intent: "insert", table: "budget", set: { amount: "1" }, valid_from: "2026-10-01" },
      ]);
      const e = a.ops[0].target.entity as string;
      const two = await w("S3 two from October", [
        {
          intent: "update",
          table: "budget",
          entity: e,
          ver: a.ops[0].ver,
          set: { amount: "2" },
          valid_from: "2026-10-01",
        },
      ]);
      const five = await w("S4 five from October", [
        {
          intent: "update",
          table: "budget",
          entity: e,
          ver: a.ops[0].ver,
          set: { amount: "5" },
          valid_from: "2026-10-01",
        },
      ]);
      expect(five.ops[0].fields.amount.map((x: Any) => x.result)).toEqual(["candidate"]);
      const note = await w("N a note", [
        {
          intent: "update",
          table: "budget",
          entity: e,
          ver: two.ops[0].ver,
          set: { note: "n" },
          valid_from: "2026-10-01",
        },
      ]);
      const d = await deleteSource("S3 two from October");
      const r = await w("one in early November", [
        {
          intent: "update",
          table: "budget",
          entity: e,
          ver: note.ops[0].ver,
          set: { amount: "1" },
          valid_from: "2026-11-01",
          valid_to: "2026-11-03",
        },
      ]).then(
        (x: Any) => x.ops[0].fields.amount.map((y: Any) => [y.result, y.effective]),
        (x: Any) => x,
      );
      void d;
      expect(r).toEqual([["candidate", "5"]]);
    },
    T,
  );
});

// A write that missed a pending deletion whose replay judged again an operation after the version
// the write saw: judged on the state the pending deletion leaves, its version seen as that state
// shows it. #7 1 from 10-01 (S1); #10 2 from 10-01 (S3), with #7's version; #13 5 from 10-01 (S4),
// with #7's version, meeting #10: a candidate. Deleting S3 (pending) makes #13 give 5. A write of 1
// with #7's or #10's version, over each way of giving its interval: 1 is the value it saw there.
describe("a write that missed a deletion whose replay judged again a later write", () => {
  for (const which of ["first", "second"] as const)
    for (const valid of [
      { valid_from: "2026-11-01" },
      { valid_from: "2026-11-01", valid_to: "2026-11-03" },
      { valid_from: "2026-10-01" },
      { valid_from: "2026-10-01", valid_to: "open" },
    ])
      it(
        `judged on the state after the deletion, a no-op: the ${which} write's version, ${JSON.stringify(valid)}`,
        async () => {
          const a = await w("S1 one from October", [
            { intent: "insert", table: "budget", set: { amount: "1" }, valid_from: "2026-10-01" },
          ]);
          const e = a.ops[0].target.entity as string;
          const two = await w("S3 two from October", [
            {
              intent: "update",
              table: "budget",
              entity: e,
              ver: a.ops[0].ver,
              set: { amount: "2" },
              valid_from: "2026-10-01",
            },
          ]);
          const five = await w("S4 five from October", [
            {
              intent: "update",
              table: "budget",
              entity: e,
              ver: a.ops[0].ver,
              set: { amount: "5" },
              valid_from: "2026-10-01",
            },
          ]);
          expect(five.ops[0].fields.amount.map((x: Any) => x.result)).toEqual(["candidate"]);
          const d = await deleteSource("S3 two from October");
          const r = await w("one", [
            {
              intent: "update",
              table: "budget",
              entity: e,
              ver: (which === "first" ? a : two).ops[0].ver,
              set: { amount: "1" },
              ...valid,
            },
          ]).then(
            (x: Any) => x.ops[0].fields,
            (x: Any) => ({ code: x.code, detail: x.detail }),
          );
          // The version seen as the state after the deletion shows it (09-references «Conflict
          // criteria» ①): 1 from 10-01 there, the second write deleted. Writing 1 is no change of
          // what it saw: a no-op, as the reference evaluator has it.
          void d;
          expect(r).toEqual({ amount: [{ result: "noop" }] });
        },
        T,
      );
});

// A revoke that missed a pending deletion whose record of the entity's existence another pending
// deletion lists: the existence unit counts as changed whole (03-data-model/09-references-conflict-
// sync «Conflict criteria», L's interval), and a revoke meets every unit: it is judged against that change, a
// candidate. 1 from 10-01 (A, S1); revoked from 12-01 (R); 3 from 12-10
// (C, S4), cutting R's gap short; 2 from 11-01 (B, S3). D1 deletes S3: its results give the
// entity's gaps, the one C cuts short among them. D2 deletes S4: it lists D1's existence block. A
// revoke over 10-10..10-20 with B's version missed both.
describe("a revoke that missed a deletion whose existence record a pending deletion lists", () => {
  it(
    "judged: the existence unit changed whole by the event whose record is listed, a candidate",
    async () => {
      const a = await w("S1 one from October", [
        { intent: "insert", table: "budget", set: { amount: "1" }, valid_from: "2026-10-01" },
      ]);
      const e = a.ops[0].target.entity as string;
      const r = await w("gone from December", [
        {
          intent: "revoke",
          table: "budget",
          entity: e,
          ver: a.ops[0].ver,
          valid_from: "2026-12-01",
        },
      ]);
      const c = await w("S4 three from mid December", [
        {
          intent: "update",
          table: "budget",
          entity: e,
          ver: r.ops[0].ver,
          set: { amount: "3" },
          valid_from: "2026-12-10",
        },
      ]);
      const b = await w("S3 two from November", [
        {
          intent: "update",
          table: "budget",
          entity: e,
          ver: c.ops[0].ver,
          set: { amount: "2" },
          valid_from: "2026-11-01",
          valid_to: "2026-11-20",
        },
      ]);
      const d1 = await deleteSource("S3 two from November");
      const d2 = await deleteSource("S4 three from mid December");
      const listed = await s.store.read(async (tx) =>
        (
          await tx.query<{ path: string }>(
            "SELECT path FROM pending_blocks WHERE seq = $1 AND deletion_seq = $2 ORDER BY path",
            [d1.seq, d2.seq],
          )
        ).rows.map((x) => x.path),
      );
      expect(listed).toContain("results/0/existence");
      const out = await w("not for mid October", [
        {
          intent: "revoke",
          table: "budget",
          entity: e,
          ver: b.ops[0].ver,
          valid_from: "2026-10-10",
          valid_to: "2026-10-20",
        },
      ]).then(
        (x: Any) => x.ops[0],
        (x: Any) => ({ code: x.code, detail: x.detail, message: x.message }),
      );
      // D2 lists D1's record of the entity's existence: the existence unit counts as changed whole
      // after the revoke's version (09-references-conflict-sync «Conflict criteria», the interval of
      // L), and a revoke meets every unit: a candidate, of a conflict item.
      expect(out.code).toBeUndefined();
      expect(out.fields["*"].map((x: Any) => x.result)).toEqual(["candidate"]);
      expect(typeof out.fields["*"][0].item).toBe("string");
    },
    T,
  );
});

// The same history, a write instead of a revoke: D2 lists only D1's existence block (C cut R's gap
// short; D1's field segments rest on A and R), which makes no field unit changed whole
// (03-data-model/09-references-conflict-sync «Conflict criteria», L's interval). A write of the amount over
// 10-05..10-08 with B's version is far from D1's change (11-01..11-20) and D2's (from 12-10):
// applied.
describe("a write that missed a deletion only whose existence record a pending deletion lists", () => {
  it(
    "judged by the fields' records: applied far from both changes",
    async () => {
      const a = await w("S1 one from October", [
        { intent: "insert", table: "budget", set: { amount: "1" }, valid_from: "2026-10-01" },
      ]);
      const e = a.ops[0].target.entity as string;
      const r = await w("gone from December", [
        {
          intent: "revoke",
          table: "budget",
          entity: e,
          ver: a.ops[0].ver,
          valid_from: "2026-12-01",
        },
      ]);
      const c = await w("S4 three from mid December", [
        {
          intent: "update",
          table: "budget",
          entity: e,
          ver: r.ops[0].ver,
          set: { amount: "3" },
          valid_from: "2026-12-10",
        },
      ]);
      const b = await w("S3 two from November", [
        {
          intent: "update",
          table: "budget",
          entity: e,
          ver: c.ops[0].ver,
          set: { amount: "2" },
          valid_from: "2026-11-01",
          valid_to: "2026-11-20",
        },
      ]);
      const d1 = await deleteSource("S3 two from November");
      const d2 = await deleteSource("S4 three from mid December");
      const listed = await s.store.read(async (tx) =>
        (
          await tx.query<{ path: string }>(
            "SELECT path FROM pending_blocks WHERE seq = $1 AND deletion_seq = $2 ORDER BY path",
            [d1.seq, d2.seq],
          )
        ).rows.map((x) => x.path),
      );
      expect(listed.filter((p) => p.startsWith("results/"))).toEqual(["results/0/existence"]);
      const out = await w("seven in early October", [
        {
          intent: "update",
          table: "budget",
          entity: e,
          ver: b.ops[0].ver,
          set: { amount: "7" },
          valid_from: "2026-10-05",
          valid_to: "2026-10-08",
        },
      ]);
      expect(out.ops[0].fields.amount.map((x: Any) => x.result)).toEqual(["applied"]);
    },
    T,
  );
});

// As above, every deletion `sources_changed`: each deleted write is corroborated by another with the
// same value, so the deletions only swap givers. 1 from 10-01 (A); revoked from 12-01 (R); 3 from
// 12-10 (C, S4) and the same again (C', its evidence pointed at); 2 over 11-01..11-20 (B, S3) and the
// same again (B'); a note, so that B's version is not current. D1 deletes S3, D2 deletes S4: D2
// lists D1's existence block. A revoke over 10-10..10-20 with B's version is a candidate all the
// same: the listed block makes the existence unit changed whole, whatever the outcome.
describe("a revoke that missed sources_changed deletions, one listing the other's existence record", () => {
  it(
    "judged: the existence unit changed whole by the event whose record is listed, a candidate",
    async () => {
      const a = await w("S1 one from October", [
        { intent: "insert", table: "budget", set: { amount: "1" }, valid_from: "2026-10-01" },
      ]);
      const e = a.ops[0].target.entity as string;
      const r = await w("gone from December", [
        {
          intent: "revoke",
          table: "budget",
          entity: e,
          ver: a.ops[0].ver,
          valid_from: "2026-12-01",
        },
      ]);
      const set = (
        words: string,
        ver: string,
        amount: string,
        from: string,
        to?: string,
        again = false,
      ) =>
        w(words, [
          {
            intent: "update",
            table: "budget",
            entity: e,
            ver,
            set: { amount },
            valid_from: from,
            ...(to !== undefined ? { valid_to: to } : {}),
            ...(again ? { evidence_by_field: { amount: [0] } } : {}),
          },
        ]);
      const c = await set("S4 three from mid December", r.ops[0].ver, "3", "2026-12-10");
      await set("S5 three indeed", c.ops[0].ver, "3", "2026-12-10", undefined, true);
      const b = await set("S3 two in November", c.ops[0].ver, "2", "2026-11-01", "2026-11-20");
      await set("S6 two indeed", b.ops[0].ver, "2", "2026-11-01", "2026-11-20", true);
      await w("a note", [
        {
          intent: "update",
          table: "budget",
          entity: e,
          ver: b.ops[0].ver,
          set: { note: "n" },
          // Away from the revoke's interval, so that only the listed record of existence meets it.
          valid_from: "2027-01-05",
          valid_to: "2027-01-10",
        },
      ]);
      const d1 = await deleteSource("S3 two in November");
      const d2 = await deleteSource("S4 three from mid December");
      const facts = await s.store.read(async (tx) => ({
        outcomes: (
          await tx.query<{ body: string }>(
            "SELECT body FROM log_content WHERE seq = ANY($1) AND path LIKE 'results/%/target' ORDER BY seq",
            [[d1.seq, d2.seq]] as never,
          )
        ).rows.map((x) => JSON.parse(x.body).outcome),
        listed: (
          await tx.query<{ path: string }>(
            "SELECT path FROM pending_blocks WHERE seq = $1 AND deletion_seq = $2 ORDER BY path",
            [d1.seq, d2.seq],
          )
        ).rows.map((x) => x.path),
      }));
      expect(facts.outcomes).toEqual(["sources_changed", "sources_changed"]);
      expect(facts.listed).toContain("results/0/existence");
      const out = await w("not for mid October", [
        {
          intent: "revoke",
          table: "budget",
          entity: e,
          ver: b.ops[0].ver,
          valid_from: "2026-10-10",
          valid_to: "2026-10-20",
        },
      ]).then(
        (x: Any) => x.ops[0].fields,
        (x: Any) => ({ code: x.code, detail: x.detail }),
      );
      // Each event changed no value, but a block of D1's for the existence unit is listed: that unit
      // counts as changed whole (09-references-conflict-sync «Conflict criteria», the interval of L,
      // whatever the event's outcome), and a revoke meets every unit.
      expect(out["*"].map((x: Any) => x.result)).toEqual(["candidate"]);
    },
    T,
  );
});

// A revoke on a row an operation of which a pending deletion's replay judged again: judged on the
// state the deletion leaves, the deletion an operation after the version it saw that changed the
// entity there (a candidate, as the reference evaluator has it). #10 0 from 09-01; #20 1 from 10-01 to the next change (S20); #30 the same, its evidence
// pointed at (a corroboration); #40 5 from 12-01 to the next change. Deleting S20 (pending) only
// swaps the giver (`sources_changed`): #30 now gives the value. A revoke over 10-10..10-20 with
// #20's version.
describe("a revoke on a row an operation of which a pending deletion's replay judged again", () => {
  it(
    "judged on the state after the deletion: a candidate",
    async () => {
      const a = await w("S10 zero from September", [
        { intent: "insert", table: "budget", set: { amount: "0" }, valid_from: "2026-09-01" },
      ]);
      const e = a.ops[0].target.entity as string;
      const set = (words: string, ver: string, amount: string, from: string, again = false) =>
        w(words, [
          {
            intent: "update",
            table: "budget",
            entity: e,
            ver,
            set: { amount },
            valid_from: from,
            ...(again ? { evidence_by_field: { amount: [0] } } : {}),
          },
        ]);
      const b = await set("S20 one from October", a.ops[0].ver, "1", "2026-10-01");
      const c = await set("S30 one indeed", b.ops[0].ver, "1", "2026-10-01", true);
      expect(c.ops[0].fields.amount.map((x: Any) => x.result)).toEqual(["corroborated"]);
      await set("S40 five from December", b.ops[0].ver, "5", "2026-12-01");
      const d = await deleteSource("S20 one from October");
      const outcome = await s.store.read(async (tx) =>
        (
          await tx.query<{ body: string }>(
            "SELECT body FROM log_content WHERE seq = $1 AND path LIKE 'results/%/target'",
            [d.seq],
          )
        ).rows.map((x) => JSON.parse(x.body).outcome),
      );
      expect(outcome).toEqual(["sources_changed"]);
      const out = await w("not for mid October", [
        {
          intent: "revoke",
          table: "budget",
          entity: e,
          ver: b.ops[0].ver,
          valid_from: "2026-10-10",
          valid_to: "2026-10-20",
        },
      ]).then(
        (x: Any) => x.ops[0].fields,
        (x: Any) => ({ code: x.code, detail: x.detail }),
      );
      expect(Object.values(out).flatMap((x: Any) => x.map((y: Any) => y.result))).toEqual([
        "candidate",
      ]);
    },
    T,
  );
});

// The all-`sources_changed` history above, with two notes after the corroborations (the second
// over 2027-01-05..2027-01-10), the revoke sent with the first note's version. Pending, it is a
// candidate. Once either deletion is carried out, in any order, it is refused by 07-scope-v1 §3.4
// case (2), naming both deletions: each made a corroboration (S5, S6) the giver, an operation on the
// entity judged again. That comes before case (3), which D2's execution clearing D1's existence block
// would give: the answer does not get wider across the execution either way.
describe("a revoke that missed a deletion whose existence record a carried-out deletion cleared", () => {
  for (const carried of [[], ["D2"], ["D1"], ["D2", "D1"], ["D1", "D2"]] as const)
    it(
      carried.length === 0
        ? "both pending: a candidate"
        : `refused, ${carried.join(" then ")} carried out`,
      async () => {
        const a = await w("S1 one from October", [
          { intent: "insert", table: "budget", set: { amount: "1" }, valid_from: "2026-10-01" },
        ]);
        const e = a.ops[0].target.entity as string;
        const r = await w("gone from December", [
          {
            intent: "revoke",
            table: "budget",
            entity: e,
            ver: a.ops[0].ver,
            valid_from: "2026-12-01",
          },
        ]);
        const set = (
          words: string,
          ver: string,
          s: Record<string, string>,
          from: string,
          to?: string,
          again = false,
        ) =>
          w(words, [
            {
              intent: "update",
              table: "budget",
              entity: e,
              ver,
              set: s,
              valid_from: from,
              ...(to !== undefined ? { valid_to: to } : {}),
              ...(again ? { evidence_by_field: { amount: [0] } } : {}),
            },
          ]);
        const c = await set(
          "S4 three from mid December",
          r.ops[0].ver,
          { amount: "3" },
          "2026-12-10",
        );
        await set("S5 three indeed", c.ops[0].ver, { amount: "3" }, "2026-12-10", undefined, true);
        const b = await set(
          "S3 two in November",
          c.ops[0].ver,
          { amount: "2" },
          "2026-11-01",
          "2026-11-20",
        );
        await set("S6 two indeed", b.ops[0].ver, { amount: "2" }, "2026-11-01", "2026-11-20", true);
        const n1 = await set("a note", b.ops[0].ver, { note: "n" }, "2026-10-01");
        await set("another note", n1.ops[0].ver, { note: "m" }, "2027-01-05", "2027-01-10");
        const d1 = await deleteSource("S3 two in November");
        const d2 = await deleteSource("S4 three from mid December");
        const ids = { D1: d1.deletion.id as string, D2: d2.deletion.id as string };
        for (const x of carried)
          await executeDeletion(s.store, anchor, {
            tenant: TENANT as never,
            id: ids[x],
            now: ctx().now,
          });
        const out = await w("not for mid October", [
          {
            intent: "revoke",
            table: "budget",
            entity: e,
            ver: n1.ops[0].ver,
            valid_from: "2026-10-10",
            valid_to: "2026-10-20",
          },
        ]).then(
          (x: Any) => x.ops[0].fields,
          (x: Any) => ({
            code: x.code,
            reason: x.detail?.reason,
            kind: x.detail?.kind,
            param: x.detail?.param,
            deletions: ((x.detail?.deletions ?? []) as string[]).map((y) =>
              y === ids.D1 ? "D1" : "D2",
            ),
          }),
        );
        // Pending, judged (a candidate: the listed existence block). Carried out, the block is
        // cleared and where D1 changed existence can no longer be told: refused, which is no wider.
        if (carried.length === 0) expect(out["*"].map((x: Any) => x.result)).toEqual(["candidate"]);
        else
          expect(out).toEqual({
            code: "internal",
            reason: "not_implemented",
            kind: "executed_deletion_on_row",
            param: "ops/0/ver",
            deletions: ["D1", "D2"],
          });
      },
      T,
    );
});

// A deletion within its grace period that removes the whole record of a row on an event or
// timeless table: at its confirmation the row goes from present to absent in the version table.
describe("history changes: a row a pending deletion takes away whole", () => {
  async function lunchDeleted() {
    const kept = await w("lunch was 20 at the park", [
      { intent: "insert", table: "lunches", set: { amount: "20", place: "park" } },
    ]);
    const a = await w("DELETED-WORDS: lunch was 45 at home", [
      { intent: "insert", table: "lunches", set: { amount: "45", place: "HOME-SECRET" } },
    ]);
    const row = a.ops[0].target.row as string;
    const del = await deleteSource("DELETED-WORDS");
    return { kept: kept.ops[0].target.row as string, row, a: a.seq as number, del };
  }

  it(
    "lists the insert and the deletion, the removed values not given",
    async () => {
      const { kept, row, a, del } = await lunchDeleted();
      for (const since of [0, a - 1, a]) {
        const r = await changesSince("lunches", since);
        expect(text(r)).not.toContain("HOME-SECRET");
        expect(text(r)).not.toContain('"45"');
        const gone = r.changes.find((e: Any) => e.seq === del.seq);
        expect(gone).toMatchObject({
          intent: "deletion",
          target: { row },
          fields: { "*": { before: true }, amount: {}, place: {} },
          partially_deleted: true,
        });
        // Exactly that: `before` only, nothing after it.
        expect(gone.fields).toEqual({ "*": { before: true }, amount: {}, place: {} });
      }
      const r = await changesSince("lunches", 0);
      expect(r.changes.map((e: Any) => [e.seq, e.target.row, e.intent])).toEqual([
        [del.seq, row, "deletion"],
        [a, row, "insert"],
        [a - 3, kept, "insert"],
      ]);
      expect(r.changes[1]).toMatchObject({
        fields: { amount: {}, place: {} },
        partially_deleted: true,
      });
      // The row alone, by its ID.
      const one: Any = await history(s.store, ctx(), {
        table: "lunches",
        row,
        mode: "changes",
        since: 0,
      });
      expect(one.changes.map((e: Any) => e.seq)).toEqual([del.seq, a]);
    },
    T,
  );

  it(
    "cancelled: the row is back, its values readable again",
    async () => {
      const { row, a, del } = await lunchDeleted();
      const { table, slot } = await compiledOf("lunches");
      await cancelDeletion(s.store, {
        slot,
        table,
        row,
        sources: [(await sourceOf("DELETED-WORDS")).seq],
        id: del.deletion.id,
        actor: USER,
        now: ctx().now,
      });
      // The version table keeps the confirmation's version: the row is absent there, and the
      // cancellation brings it back, as a row coming to exist (no `*`).
      const r = await changesSince("lunches", a - 1);
      expect(r.changes.map((e: Any) => [e.intent, e.fields, e.partially_deleted])).toEqual([
        [
          "deletion_cancelled",
          { amount: { after: "45" }, place: { after: "HOME-SECRET" } },
          undefined,
        ],
        [
          "deletion",
          { "*": { before: true }, amount: { before: "45" }, place: { before: "HOME-SECRET" } },
          undefined,
        ],
        ["insert", { amount: { after: "45" }, place: { after: "HOME-SECRET" } }, undefined],
      ]);
      expect(r.changes[1].seq).toBe(del.seq);
    },
    T,
  );

  it(
    "carried out: the row's erased stretch, no entry left",
    async () => {
      const { kept, del } = await lunchDeleted();
      await executeDeletion(s.store, anchor, {
        tenant: TENANT as never,
        id: del.deletion.id,
        now: ctx().now,
      });
      // The stretch runs from the insert to the confirmation, and the row has no cell before or
      // after it: neither end gives an entry, and the result is marked.
      const r = await changesSince("lunches", 0);
      expect(r.changes.map((e: Any) => e.target.row)).toEqual([kept]);
      expect(r.partially_deleted).toBe(true);
    },
    T,
  );
});

// A row taken away whole and brought back, or erased whole after a read: a reader that keeps a
// copy of the rows from `changes` never loses track of one.
describe("history changes: a row a deletion takes away whole, then brings back or erases", () => {
  it(
    "a cancellation that brings back a row with every field empty has an entry",
    async () => {
      const a = await w("A-WORDS: memo a", [{ intent: "insert", table: "memos", set: { x: "a" } }]);
      const row = a.ops[0].target.row as string;
      const b = await w("B-WORDS: memo b", [
        { intent: "correct", table: "memos", row, set: { x: "b" } },
      ]);
      await w("undo b", [{ table: "memos", row, ver: b.ops[0].ver, revert: { undo: b.seq } }]);
      await deleteSource("A-WORDS");
      const second = await deleteSource("B-WORDS");
      const gone = (await changesSince("memos", second.seq - 1)).changes;
      expect(gone.map((e: Any) => [e.seq, e.intent, e.fields["*"]])).toEqual([
        [second.seq, "deletion", { before: true }],
      ]);
      const id = second.deletion.id as string;
      await cancelPending(
        s.store,
        anchor,
        ctx() as never,
        { id, request: { content: JSON.stringify({ id, decision: "cancel" }) } } as never,
      );
      const now: Any = await query(s.store, ctx(), { table: "memos" });
      expect(now.rows.map((x: Any) => x.row)).toEqual([row]);
      // The row is back: an entry with no `*`, as a row coming to exist, whatever its fields hold.
      const back = (await changesSince("memos", second.seq)).changes;
      expect(back.map((e: Any) => [e.intent, e.target.row, e.fields["*"]])).toEqual([
        ["deletion_cancelled", row, undefined],
      ]);
    },
    T,
  );

  it(
    "carried out: a read after the insert, before the confirmation, is marked",
    async () => {
      const a = await w("DELETED-WORDS: lunch was 45 at home", [
        { intent: "insert", table: "lunches", set: { amount: "45", place: "HOME-SECRET" } },
      ]);
      const del = await deleteSource("DELETED-WORDS");
      // In the grace period the read since the insert gets the drop.
      const pending = await changesSince("lunches", a.seq);
      expect(pending.changes.map((e: Any) => [e.seq, e.intent, e.fields["*"]])).toEqual([
        [del.seq, "deletion", { before: true }],
      ]);
      await executeDeletion(s.store, anchor, {
        tenant: TENANT as never,
        id: del.deletion.id,
        now: ctx().now,
      });
      // Once carried out the drop is gone with the stretch [insert, confirmation): no entry, and
      // the result is marked, so the reader knows it cannot see what happened there.
      const after = await changesSince("lunches", a.seq);
      expect(after.changes).toEqual([]);
      expect(after.partially_deleted).toBe(true);
    },
    T,
  );
});

// The three states of a row and `"*"` (04-contract «The three states of a row»): each change of
// state, at each operation that can make it. A row of `table`: amount (required) and place.
describe("history changes: a row's state before and after an operation", () => {
  async function rowOf(table: string) {
    const a = await w("A-WORDS: 45 at home", [
      { intent: "insert", table, set: { amount: "45", place: "home" } },
    ]);
    const row = a.ops[0].target.row as string;
    const v = a.ops[0].ver as string;
    const op = (words: string, body: object) => w(words, [{ table, row, ...body }]);
    return { table, row, v, a: a.seq as number, op };
  }
  type Row = Awaited<ReturnType<typeof rowOf>>;
  /** The revoke, then an update at the version before it: a candidate, the row restored by `how`. */
  async function restored(r: Row, how: "take_candidate" | "take_previous") {
    await r.op("no lunch then", { intent: "revoke", ver: r.v });
    await r.op("C-WORDS: at the cafe", { intent: "update", ver: r.v, set: { place: "cafe" } });
    const { items }: Any = await pending(s.store, ctx(), {});
    const { item_ver }: Any = await pending(s.store, ctx(), { id: items[0].id });
    await resolve(s.store, ctx(), { id: items[0].id, decision: how, item_ver } as never);
  }
  const cancel = (del: Any) => {
    const id = del.deletion.id as string;
    return cancelPending(
      s.store,
      anchor,
      ctx() as never,
      {
        id,
        request: { content: JSON.stringify({ id, decision: "cancel" }) },
      } as never,
    );
  };
  const execute = (del: Any) =>
    executeDeletion(s.store, anchor, {
      tenant: TENANT as never,
      id: del.deletion.id,
      now: ctx().now,
    });
  /** The newest entry of the row's changes: its intent and fields. */
  const newest = async (r: Row) => {
    const [e] = (await changesSince(r.table, 0)).changes;
    return [e.intent, e.fields];
  };
  /** The row's state by `as_of` at the operation `at`. */
  const stateAt = async (r: Row, at: number) => {
    const { rows } = await asOf(r.table, { row: r.row }, at);
    if (rows.length === 0) return "absent";
    return rows[0].marks?.revoked === undefined ? "present" : "revoked";
  };
  /** Each entry's states before and after, as its `"*"` says and as `as_of` gives them. */
  async function agreesWithAsOf(r: Row) {
    const { changes } = await changesSince(r.table, 0);
    const name = (x: unknown) => (x === undefined ? "absent" : x ? "present" : "revoked");
    for (const e of changes) {
      const star = e.fields["*"];
      const [before, after] = [await stateAt(r, e.seq - 1), await stateAt(r, e.seq)];
      // Without a `"*"`: absent to present, or no change of state.
      const said = star !== undefined ? [star.before, star.after].map(name) : undefined;
      expect([e.seq, before, after]).toEqual([
        e.seq,
        ...(said ?? [before, before === "absent" ? "present" : before]),
      ]);
    }
  }

  it.each(["take_candidate", "take_previous"] as const)(
    "absent to revoked at a confirmation, revoked to absent at its cancellation (%s)",
    async (how) => {
      const r = await rowOf("lunches");
      await restored(r, how);
      // The required amount came from A only: the row is absent. Without C the resolution does
      // not count, and the revoke is in effect again.
      const first = await deleteSource("A-WORDS");
      expect((await newest(r))[1]["*"]).toEqual({ before: true });
      const second = await deleteSource("C-WORDS");
      expect(await newest(r)).toEqual(["deletion", { "*": { after: false } }]);
      await cancel(second);
      expect(await newest(r)).toEqual(["deletion_cancelled", { "*": { before: false } }]);
      await agreesWithAsOf(r);
      // The first carried out: both later entries stay.
      await execute(first);
      const { changes } = await changesSince("lunches", 0);
      expect(changes.map((e: Any) => [e.intent, e.fields])).toEqual([
        ["deletion_cancelled", { "*": { before: false } }],
        ["deletion", { "*": { after: false } }],
      ]);
    },
    T,
  );

  it(
    "present to revoked at a confirmation, revoked to present at its cancellation",
    async () => {
      const r = await rowOf("lunches");
      await restored(r, "take_candidate");
      const del = await deleteSource("C-WORDS");
      expect(await newest(r)).toMatchObject(["deletion", { "*": { before: true, after: false } }]);
      await cancel(del);
      expect(await newest(r)).toMatchObject([
        "deletion_cancelled",
        { "*": { before: false, after: true } },
      ]);
      await agreesWithAsOf(r);
    },
    T,
  );

  it(
    "absent to present at a confirmation, present to absent at its cancellation",
    async () => {
      // B, at the version before C and in C's field group, is a candidate. Without A no amount is
      // in effect; without C, B's is.
      const r = await rowOf("snacks");
      await r.op("C-WORDS: at the cafe", { intent: "update", ver: r.v, set: { place: "cafe" } });
      await r.op("B-WORDS: it was 35", { intent: "update", ver: r.v, set: { amount: "35" } });
      const first = await deleteSource("A-WORDS");
      expect((await newest(r))[1]["*"]).toEqual({ before: true });
      const second = await deleteSource("C-WORDS");
      expect(await newest(r)).toEqual(["deletion", { amount: { after: "35" } }]);
      await cancel(second);
      const gone = ["deletion_cancelled", { "*": { before: true }, amount: { before: "35" } }];
      expect(await newest(r)).toEqual(gone);
      await agreesWithAsOf(r);
      expect(((await query(s.store, ctx(), { table: "snacks" })) as Any).rows).toEqual([]);
      await execute(first);
      expect(await newest(r)).toEqual(gone);
    },
    T,
  );

  it(
    "revoked to absent at the undo of the revoke, the required field deleted: the write's intent",
    async () => {
      const r = await rowOf("lunches");
      const x = await r.op("no lunch then", { intent: "revoke", ver: r.v });
      const first = await deleteSource("A-WORDS");
      // Still revoked: no change of state.
      expect((await newest(r))[1]).not.toHaveProperty("*");
      const undo = await r.op("it was so after all", {
        ver: x.ops[0].ver,
        revert: { undo: x.seq },
      });
      expect(await newest(r)).toEqual(["revoke", { "*": { before: false } }]);
      expect((await changesSince("lunches", undo.seq - 1)).changes).toHaveLength(1);
      const t: Any = await history(s.store, ctx(), {
        table: "lunches",
        row: r.row,
        mode: "timeline",
      });
      expect(t.entries[0]).toMatchObject({ seq: undo.seq, intent: "revoke" });
      await agreesWithAsOf(r);
      await execute(first);
      expect(await newest(r)).toEqual(["revoke", { "*": { before: false } }]);
    },
    T,
  );

  it(
    "a change of state no operation is to make: given in the same shape, and logged",
    async () => {
      const r = await rowOf("lunches");
      const b = await r.op("35 then", { intent: "correct", ver: r.v, set: { amount: "35" } });
      // The store broken by hand: every cell closed at the correction.
      const names = await s.store.read(async (tx) =>
        tx.query<{ n: string }>(
          `SELECT table_name AS n FROM information_schema.columns
           WHERE column_name = 'rec_from' AND table_name LIKE '%__ver'`,
        ),
      );
      expect(names.rows.length).toBeGreaterThan(0);
      await s.store.write(async (tx) => {
        for (const { n: name } of names.rows) {
          await tx.query(`DELETE FROM "${name}" WHERE row_id = $1 AND rec_from = $2`, [
            r.row,
            b.seq,
          ]);
          await tx.query(`UPDATE "${name}" SET rec_to = $2 WHERE row_id = $1 AND rec_to IS NULL`, [
            r.row,
            b.seq,
          ]);
        }
      });
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const got = await changesSince("lunches", 0);
        expect(got.changes.map((e: Any) => [e.seq, e.intent, e.fields["*"]])).toEqual([
          [b.seq, "correct", { before: true }],
          [r.a, "insert", undefined],
        ]);
        expect(log.mock.calls).toEqual([
          [`history changes: a row went from present to absent at a correct (op ${b.seq})`],
        ]);
      } finally {
        log.mockRestore();
      }
    },
    T,
  );
});
