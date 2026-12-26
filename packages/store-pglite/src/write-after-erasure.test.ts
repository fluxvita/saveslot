// The write side after a deletion is carried out (03-deletion «The version table when a deletion is executed»; the decision
// record version-table-after-erasure.md §7): a `ver` that was the row's before the deletion ran gets
// the same answer after it, though the row's cells over [o, c) are gone; where the answer may
// differ (exception one, the fallback, a premise) it is written in each case. Each case is run
// twice from an empty storage, once without carrying out the deletion and once carrying it out,
// and the two answers compared. Fictional names.

import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  cancelDeletion,
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  history,
  previewDeletion,
  query,
  type ReadTx,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { registerActors } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 240_000;
const TENANT = `tn_${"7".repeat(26)}`;
const U = `u_${"1".repeat(26)}`;
const O = `ci_${"2".repeat(26)}`;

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
  name: "budgets",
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
const now = () => `2026-11-10T08:${String(++minute % 60).padStart(2, "0")}:00.000Z`;
const ctx = (actor = U) =>
  createOpsContext({
    tenant: TENANT,
    actor,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: now(),
    confirmation: null,
  });
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const opOfVer = (ver: string) => Number(ver.slice(1).split(".")[0]);
const w = (ops: unknown[], evidence: string, actor = U): Promise<Any> =>
  write(s.store, ctx(actor), { sv: 1, evidence: [{ kind: "user_message", text: evidence }], ops });
const rows = async (q: string, params: unknown[] = []) =>
  (await s.store.read((tx: ReadTx) => tx.query(q, params as never))).rows as Record<
    string,
    unknown
  >[];
const sourceId = async (text: string) =>
  (
    await rows(
      `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
       WHERE c.path = 'text' AND c.body LIKE $1`,
      [`%${JSON.stringify(text)}%`],
    )
  )[0]?.["source_id"] as string;
let handles = 0;
const deleteSaid = async (text: string, by = U): Promise<Any> => {
  const { binding } = await previewDeletion(s.store, { sources: [await sourceId(text)] });
  return confirmDeletion(s.store, anchor, ctx(by), { binding, handle: `dc_${++handles}` });
};
const cancel = (id: string) =>
  cancelDeletion(s.store, anchor, ctx(), {
    id,
    request: { content: JSON.stringify({ id, decision: "cancel" }) },
  });
const execute = (id: string) =>
  executeDeletion(s.store, anchor, { tenant: TENANT as never, id, now: now() });

/**
 * An empty storage with the slot. The numbers the cases give their writes (#7, #10, …; `r7`, `r10`)
 * leave out the two events that register the connections.
 */
async function fresh() {
  await s.reset();
  minute = 0;
  handles = 0;
  rmSync(dir, { recursive: true, force: true });
  dir = mkdtempSync(join(tmpdir(), "saveslot-write-after-erasure-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await registerActors(s.store, [O, `ci_${"3".repeat(26)}`]);
  await schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version: null, timezone: "UTC", tables: [LUNCH, BUDGET] },
  });
}

/** What a write answered, for comparing: its fields' results (with `merged`), or its error. */
async function answer(p: () => Promise<Any>): Promise<unknown> {
  try {
    const r = await p();
    return {
      ops: (r.ops as Any[]).map((o) => ({
        // A field merged from an older version (04-contract §5.4) as "applied+merged"; on a state
        // table a field's results by stretch, joined.
        fields: Object.fromEntries(
          Object.entries(o.fields ?? {}).map(([k, v]) => [
            k,
            (Array.isArray(v) ? v : [v])
              .map((x: Any) => `${x.result}${x.merged === true ? "+merged" : ""}`)
              .join(","),
          ]),
        ),
      })),
    };
  } catch (e) {
    const x = e as Any;
    return { error: x.code, reason: x.detail?.reason };
  }
}

/**
 * The answers to `probe` after `build`, without carrying out the deletion `build` confirms and
 * carrying it out: `[before, after]`, each from an empty storage. `build` returns the deletion's
 * receipt (and those of others to carry out first, `also`) and whatever `probe` needs.
 */
async function twice<X>(
  build: () => Promise<{ deletion: Any; also?: readonly Any[]; x: X }>,
  probe: (x: X) => Promise<unknown>,
): Promise<[unknown, unknown, { after: X; erased: Record<string, unknown>[] }]> {
  await fresh();
  const one = await build();
  const before = await probe(one.x);
  await fresh();
  const two = await build();
  for (const d of [...(two.also ?? []), two.deletion]) await execute(d.deletion.id);
  const erased = await rows(
    "SELECT row_id, rec_from::int AS o, rec_to::int AS c FROM erased_stretches",
  );
  const after = await probe(two.x);
  return [before, after, { after: two.x, erased }];
}

beforeAll(async () => {
  s = await openReusable("saveslot-write-after-erasure-");
  dir = mkdtempSync(join(tmpdir(), "saveslot-write-after-erasure-anchor-"));
}, T);
afterAll(async () => {
  await s?.close();
  rmSync(dir, { recursive: true, force: true });
}, T);

/**
 * #7 a lunch at home; #10 the place changed to the cafe (evidence S); #13 another writer, having seen
 * #10, changes it to the park; then S deleted (the value as it was: the park). The row's stretch is
 * [10, c).
 */
async function cafeThenPark() {
  const r7 = await w(
    [{ intent: "insert", table: "lunches", set: { amount: "12", place: "home" } }],
    "lunch at home",
  );
  const row = r7.ops[0].target.row as string;
  const r10 = await w(
    [{ intent: "update", table: "lunches", row, ver: r7.ops[0].ver, set: { place: "cafe" } }],
    "it was the cafe, said by S",
  );
  const r13 = await w(
    [{ intent: "update", table: "lunches", row, ver: r10.ops[0].ver, set: { place: "park" } }],
    "no, the park",
    O,
  );
  const deletion = await deleteSaid("it was the cafe, said by S");
  return { deletion, x: { row, r7, r10, r13 } };
}

describe("a ver in a row's erased stretch: the same answer before and after the deletion runs", () => {
  it(
    "a ver before a later change missed it; the ver of the last change is current",
    async () => {
      type X = Awaited<ReturnType<typeof cafeThenPark>>["x"];
      const missed = (x: X) =>
        answer(() =>
          w(
            [
              {
                intent: "update",
                table: "lunches",
                row: x.row,
                ver: x.r10.ops[0].ver,
                set: { place: "zoo" },
              },
            ],
            "the zoo",
          ),
        );
      const [b1, a1, { erased }] = await twice(cafeThenPark, missed);
      expect(erased.length).toBe(1);
      expect(a1).toEqual(b1);
      expect(b1).toEqual({ ops: [{ fields: { place: "candidate" } }] });
      const current = (x: X) =>
        answer(() =>
          w(
            [
              {
                intent: "update",
                table: "lunches",
                row: x.row,
                ver: x.r13.ops[0].ver,
                set: { amount: "15" },
              },
            ],
            "it cost 15",
          ),
        );
      const [b2, a2] = await twice(cafeThenPark, current);
      expect(a2).toEqual(b2);
      expect(b2).toEqual({ ops: [{ fields: { amount: "applied" } }] });
      // After it runs, the ver a read gives (c) is current as well.
      const read = (x: X) =>
        answer(async () => {
          const r = await query(s.store, ctx(), { table: "lunches" });
          const ver = (r.rows as Any[]).find((y) => y.row === x.row).ver;
          return w(
            [{ intent: "update", table: "lunches", row: x.row, ver, set: { amount: "16" } }],
            "it cost 16",
          );
        });
      const [, a3] = await twice(cafeThenPark, read);
      expect(a3).toEqual({ ops: [{ fields: { amount: "applied" } }] });
    },
    T,
  );

  it(
    "exception one: a candidate's operation in the stretch is not the row's version before, is after",
    async () => {
      // #13 another writer from #7's ver: a candidate, no cell.
      const build = async () => {
        const r7 = await w(
          [{ intent: "insert", table: "lunches", set: { amount: "12", place: "home" } }],
          "lunch at home",
        );
        const row = r7.ops[0].target.row as string;
        await w(
          [{ intent: "update", table: "lunches", row, ver: r7.ops[0].ver, set: { place: "cafe" } }],
          "it was the cafe, said by S",
        );
        const r13 = await w(
          [{ intent: "update", table: "lunches", row, ver: r7.ops[0].ver, set: { place: "park" } }],
          "no, the park",
          O,
        );
        expect(r13.ops[0].fields.place.result).toBe("candidate");
        const deletion = await deleteSaid("it was the cafe, said by S");
        return { deletion, x: { row, r13 } };
      };
      const probe = (x: { row: string; r13: Any }) =>
        answer(() =>
          w(
            [
              {
                intent: "update",
                table: "lunches",
                row: x.row,
                ver: `v${x.r13.seq}.0`,
                set: { amount: "15" },
              },
            ],
            "it cost 15",
          ),
        );
      const [before, after] = await twice(build, probe);
      expect(before).toEqual({ error: "invalid_argument", reason: "not_this_target" });
      // After: the row's version. The deletion after it changed the row (the cafe taken away, home
      // again), so it is missed, and a write missing a deletion is refused in this version.
      expect(after).toEqual({ error: "internal", reason: "not_implemented" });
    },
    T,
  );
});

describe("exception one, with nothing after it in the stretch", () => {
  it(
    "a candidate whose own evidence is deleted: its ver not the row's before, current after",
    async () => {
      const build = async () => {
        const r7 = await w(
          [{ intent: "insert", table: "lunches", set: { amount: "12", place: "home" } }],
          "lunch at home",
        );
        const row = r7.ops[0].target.row as string;
        await w(
          [{ intent: "update", table: "lunches", row, ver: r7.ops[0].ver, set: { place: "cafe" } }],
          "it was the cafe",
        );
        const r13 = await w(
          [{ intent: "update", table: "lunches", row, ver: r7.ops[0].ver, set: { place: "park" } }],
          "the park, said by S",
          O,
        );
        expect(r13.ops[0].fields.place.result).toBe("candidate");
        const deletion = await deleteSaid("the park, said by S");
        return { deletion, x: { row, r13 } };
      };
      const probe = (x: { row: string; r13: Any }) =>
        answer(() =>
          w(
            [
              {
                intent: "update",
                table: "lunches",
                row: x.row,
                ver: `v${x.r13.seq}.0`,
                set: { amount: "15" },
              },
            ],
            "it cost 15",
          ),
        );
      const [before, after, { erased }] = await twice(build, probe);
      expect(erased.length).toBe(1);
      expect(before).toEqual({ error: "invalid_argument", reason: "not_this_target" });
      // After: its blocks all removed, the write is no change; the deletion took only a
      // candidate, no change either: nothing after it, current.
      expect(after).toEqual({ ops: [{ fields: { amount: "applied" } }] });
    },
    T,
  );
});

describe("the fallback after a deletion runs (§7, fourth point)", () => {
  it(
    "the caller's own write in the stretch, later than what it read: read_first, nothing written",
    async () => {
      // #7 U adds; #10 U changes the place to the cafe (S); #13 O, having seen #10, the park; #16 U
      // from #10's ver: the zoo, a candidate; S deleted (the row not changed by it).
      const build = async () => {
        const r7 = await w(
          [{ intent: "insert", table: "lunches", set: { amount: "12", place: "home" } }],
          "lunch at home",
        );
        const row = r7.ops[0].target.row as string;
        const r10 = await w(
          [{ intent: "update", table: "lunches", row, ver: r7.ops[0].ver, set: { place: "cafe" } }],
          "it was the cafe, said by S",
        );
        await w(
          [
            {
              intent: "update",
              table: "lunches",
              row,
              ver: r10.ops[0].ver,
              set: { place: "park" },
            },
          ],
          "no, the park",
          O,
        );
        const r16 = await w(
          [{ intent: "update", table: "lunches", row, ver: r10.ops[0].ver, set: { place: "zoo" } }],
          "the zoo",
        );
        expect(r16.ops[0].fields.place.result).toBe("candidate");
        const deletion = await deleteSaid("it was the cafe, said by S");
        return { deletion, x: { row } };
      };
      const probe = async (x: { row: string }) => {
        const a = await answer(() =>
          w([{ intent: "update", table: "lunches", row: x.row, set: { place: "sea" } }], "the sea"),
        );
        const r = await query(s.store, ctx(), { table: "lunches" });
        return { a, place: (r.rows as Any[]).find((y) => y.row === x.row).values.place };
      };
      const [before, after] = await twice(build, probe);
      expect(before).toEqual({ a: { ops: [{ fields: { place: "candidate" } }] }, place: "park" });
      expect(after).toEqual({ a: { error: "read_first", reason: "no_read" }, place: "park" });
    },
    T,
  );
});

describe("exception two, and a deletion in the stretch as a change (§7, second and third points)", () => {
  it(
    "a candidate between the last change and the deletion: current before, an older version after",
    async () => {
      // As above, with #14: a third writer from #10's ver, the zoo, a candidate.
      const build = async () => {
        const r7 = await w(
          [{ intent: "insert", table: "lunches", set: { amount: "12", place: "home" } }],
          "lunch at home",
        );
        const row = r7.ops[0].target.row as string;
        const r10 = await w(
          [{ intent: "update", table: "lunches", row, ver: r7.ops[0].ver, set: { place: "cafe" } }],
          "it was the cafe, said by S",
        );
        const r13 = await w(
          [
            {
              intent: "update",
              table: "lunches",
              row,
              ver: r10.ops[0].ver,
              set: { place: "park" },
            },
          ],
          "no, the park",
          O,
        );
        const r14 = await w(
          [{ intent: "update", table: "lunches", row, ver: r10.ops[0].ver, set: { place: "zoo" } }],
          "the zoo",
        );
        expect(r14.ops[0].fields.place.result).toBe("candidate");
        const deletion = await deleteSaid("it was the cafe, said by S");
        return { deletion, x: { row, r13, r14 } };
      };
      type X = { row: string; r13: Any; r14: Any };
      const withB = (x: X) =>
        answer(() =>
          w(
            [
              {
                intent: "update",
                table: "lunches",
                row: x.row,
                ver: x.r13.ops[0].ver,
                set: { amount: "15" },
              },
            ],
            "it cost 15",
          ),
        );
      const [b1, a1] = await twice(build, withB);
      expect(b1).toEqual({ ops: [{ fields: { amount: "applied" } }] });
      expect(a1).toEqual({ ops: [{ fields: { amount: "applied+merged" } }] });
      const with14 = (x: X) =>
        answer(() =>
          w(
            [
              {
                intent: "update",
                table: "lunches",
                row: x.row,
                ver: `v${x.r14.seq}.0`,
                set: { amount: "15" },
              },
            ],
            "it cost 15",
          ),
        );
      const [b2, a2] = await twice(build, with14);
      expect(b2).toEqual({ error: "invalid_argument", reason: "not_this_target" });
      expect(a2).toEqual({ ops: [{ fields: { amount: "applied" } }] });
    },
    T,
  );

  it(
    "another deletion E in the stretch, a change of the row: missed before it (judged pending, refused carried out), current at it, both runs",
    async () => {
      // #7 adds; #10 the cafe (S1); #11 another writer, the park; #13 the amount 15 (S2); E deletes
      // S2 (the amount back to 12: a change); D deletes S1 (the place still the park: no change). D's
      // stretch starts at #10, so E is in it.
      const build = async () => {
        const r7 = await w(
          [{ intent: "insert", table: "lunches", set: { amount: "12", place: "home" } }],
          "lunch at home",
        );
        const row = r7.ops[0].target.row as string;
        const r10 = await w(
          [{ intent: "update", table: "lunches", row, ver: r7.ops[0].ver, set: { place: "cafe" } }],
          "it was the cafe, said by S1",
        );
        const r11 = await w(
          [
            {
              intent: "update",
              table: "lunches",
              row,
              ver: r10.ops[0].ver,
              set: { place: "park" },
            },
          ],
          "no, the park",
          O,
        );
        await w(
          [{ intent: "update", table: "lunches", row, ver: r11.ops[0].ver, set: { amount: "15" } }],
          "it cost 15, said by S2",
        );
        const e = await deleteSaid("it cost 15, said by S2");
        const deletion = await deleteSaid("it was the cafe, said by S1");
        return { deletion, also: [e], x: { row, r11, e } };
      };
      type X = { row: string; r11: Any; e: Any };
      const beforeE = (x: X) =>
        answer(() =>
          w(
            [
              {
                intent: "update",
                table: "lunches",
                row: x.row,
                ver: x.r11.ops[0].ver,
                set: { place: "zoo" },
              },
            ],
            "the zoo",
          ),
        );
      const [b1, a1, { erased }] = await twice(build, beforeE);
      expect(erased.length).toBeGreaterThan(0);
      // Pending, E and the deletion are L of the write and it is judged; carried out, the write
      // that missed them is refused (07-scope-v1 §3.4): one way, more conservative.
      expect(b1).toEqual({ ops: [{ fields: { place: "applied+merged" } }] });
      expect(a1).toEqual({ error: "internal", reason: "not_implemented" });
      const atE = (x: X) =>
        answer(() =>
          w(
            [
              {
                intent: "update",
                table: "lunches",
                row: x.row,
                ver: `v${x.e.seq}.0`,
                set: { place: "zoo" },
              },
            ],
            "the zoo",
          ),
        );
      const [b2, a2] = await twice(build, atE);
      expect(a2).toEqual(b2);
      expect(b2).toEqual({ ops: [{ fields: { place: "applied" } }] });
    },
    T,
  );
});

describe("a row revoked before and after the deletion, once it runs", () => {
  it(
    "the undo of the revoke with the revoke's ver: the row's version, not not_this_target",
    async () => {
      await fresh();
      const r7 = await w(
        [{ intent: "insert", table: "lunches", set: { amount: "12", place: "home" } }],
        "lunch at home",
      );
      const row = r7.ops[0].target.row as string;
      const r10 = await w(
        [{ intent: "update", table: "lunches", row, ver: r7.ops[0].ver, set: { place: "cafe" } }],
        "it was the cafe, said by S",
      );
      const revoke = await w(
        [{ intent: "revoke", table: "lunches", row, ver: r10.ops[0].ver }],
        "no lunch after all",
      );
      const d = await deleteSaid("it was the cafe, said by S");
      await execute(d.deletion.id);
      const undo = await answer(() =>
        w(
          [{ table: "lunches", row, ver: revoke.ops[0].ver, revert: { undo: revoke.seq } }],
          "lunch after all",
        ),
      );
      expect((undo as Any).reason).not.toBe("not_this_target");
      expect((undo as Any).error).toBeUndefined();
    },
    T,
  );
});

describe("a premise seen in the stretch (§7, fifth point)", () => {
  it(
    "the current version: current before and after",
    async () => {
      const [before, after] = await twice(cafeThenPark, (x) => premiseOf(x, x.r13.ops[0].ver));
      expect(before).toEqual({ state: "current", since: undefined, reason: undefined });
      expect(after).toEqual(before);
    },
    T,
  );

  it(
    "an older version, changed since: changed before and after, from c after it runs",
    async () => {
      let w13 = 0;
      const [before, after] = await twice(
        async () => {
          const b = await cafeThenPark();
          w13 = b.x.r13.seq;
          return { ...b, x: { ...b.x, c: b.deletion.seq as number } };
        },
        (x) => premiseOf(x, x.r10.ops[0].ver),
      );
      expect(before).toEqual({ state: "changed", since: w13, reason: "update" });
      // A ver at o (the deleted write's own operation) is inside the stretch: changed from c.
      expect(after).toEqual({ state: "changed", since: (after as Any).since, reason: "deleted" });
      expect((after as Any).since).toBe(
        (
          await rows("SELECT max(seq)::int AS c FROM log_events WHERE type = 'deletion.confirmed'")
        )[0]?.["c"],
      );
    },
    T,
  );

  it(
    "c itself, with a later change of the row after the execution: changed from that change, not from c",
    async () => {
      const [, after] = await twice(
        async () => {
          const b = await cafeThenPark();
          return { ...b, x: { ...b.x, c: b.deletion.seq as number } };
        },
        async (x) => {
          const read = (await query(s.store, ctx(), { table: "lunches" })) as Any;
          const ver = read.rows.find((r: Any) => r.row === x.row)?.ver as string;
          const later = await w(
            [{ intent: "update", table: "lunches", row: x.row, ver, set: { place: "zoo" } }],
            "the zoo",
            O,
          );
          return { premise: await premiseOf(x, `v${x.c}.0`), later: later.seq as number };
        },
      );
      // After the execution c is the row's version (a read gives at least c); it is the stretch's
      // end, not inside it: the change after it is read off the cells.
      const a = after as Any;
      expect(a.premise).toEqual({ state: "changed", since: a.later, reason: "update" });
    },
    T,
  );
  it(
    "a historical version (h…): premise_historical_ver before and after",
    async () => {
      const [before, after] = await twice(cafeThenPark, (x) => premiseOf(x, "h10.0"));
      expect(before).toEqual({ error: "invalid_argument", reason: "premise_historical_ver" });
      expect(after).toEqual(before);
    },
    T,
  );
});

describe("the confirmer's fallback (§7, fourth point)", () => {
  const C = `ci_${"3".repeat(26)}`;
  const sea = (x: { row: string }) =>
    answer(() =>
      w([{ intent: "update", table: "lunches", row: x.row, set: { place: "sea" } }], "the sea", C),
    );
  it(
    "a deletion that changed the row: the fallback takes c, before and after it runs",
    async () => {
      const build = async () => {
        const r7 = await w(
          [{ intent: "insert", table: "lunches", set: { amount: "12", place: "home" } }],
          "lunch at home",
        );
        const row = r7.ops[0].target.row as string;
        await w(
          [{ intent: "update", table: "lunches", row, ver: r7.ops[0].ver, set: { place: "cafe" } }],
          "it was the cafe, said by S",
        );
        const deletion = await deleteSaid("it was the cafe, said by S", C);
        return { deletion, x: { row } };
      };
      const [before, after] = await twice(build, sea);
      expect(before).toEqual({ ops: [{ fields: { place: "applied" } }] });
      expect(after).toEqual(before);
    },
    T,
  );
  it(
    "a deletion that only swapped the giver (sources_changed): not c, though it opened a cell there",
    async () => {
      // S gives both fields; the amount is then changed by another write, and the place
      // corroborated from T: deleting S leaves the amount as it was and swaps the place's giver
      // to T, the same value.
      const build = async () => {
        const r7 = await w(
          [{ intent: "insert", table: "lunches", set: { amount: "12", place: "home" } }],
          "lunch at home for 12, said by S",
        );
        const row = r7.ops[0].target.row as string;
        const r10 = await w(
          [{ intent: "update", table: "lunches", row, ver: r7.ops[0].ver, set: { amount: "13" } }],
          "it was 13",
        );
        await write(s.store, ctx(), {
          sv: 1,
          evidence: [{ kind: "user_message", text: "at home indeed, said by T" }],
          ops: [
            {
              intent: "update",
              table: "lunches",
              row,
              ver: r10.ops[0].ver,
              set: { place: "home" },
              evidence_by_field: { place: [0] },
            },
          ],
        } as never);
        const deletion = await deleteSaid("lunch at home for 12, said by S", C);
        const outcome = (
          await rows(
            `SELECT body FROM log_content WHERE seq = $1 AND path LIKE 'results/%/target'`,
            [deletion.seq],
          )
        ).map((x) => JSON.parse(x["body"] as string).outcome);
        expect(outcome).toEqual(["sources_changed"]);
        return { deletion, x: { row } };
      };
      const [before, after, { erased }] = await twice(build, sea);
      expect(erased.length).toBeGreaterThan(0);
      expect(before).toEqual({ error: "read_first", reason: "no_read" });
      expect(after).toEqual(before);
    },
    T,
  );
  it(
    "a deletion that did not change the row: not c, before and after it runs, a cell there or not",
    async () => {
      const confirmedBy = async () => {
        const r7 = await w(
          [{ intent: "insert", table: "lunches", set: { amount: "12", place: "home" } }],
          "lunch at home",
        );
        const row = r7.ops[0].target.row as string;
        const r10 = await w(
          [{ intent: "update", table: "lunches", row, ver: r7.ops[0].ver, set: { place: "cafe" } }],
          "it was the cafe, said by S",
        );
        await w(
          [
            {
              intent: "update",
              table: "lunches",
              row,
              ver: r10.ops[0].ver,
              set: { place: "park" },
            },
          ],
          "no, the park",
          O,
        );
        const deletion = await deleteSaid("it was the cafe, said by S", C);
        return { deletion, x: { row } };
      };
      const [before, after] = await twice(confirmedBy, sea);
      expect(before).toEqual({ error: "read_first", reason: "no_read" });
      expect(after).toEqual(before);
    },
    T,
  );
});

/** The state of a premise on `x.row` at `ver`, declared by a write to another lunch. */
const premiseOf = async (x: { row: string }, ver: string) => {
  let premise: Any;
  let error: Any;
  try {
    const other = await w(
      [{ intent: "insert", table: "lunches", set: { amount: "9" } }],
      "a snack of 9",
    );
    const r = await w(
      [
        {
          intent: "update",
          table: "lunches",
          row: other.ops[0].target.row,
          ver: other.ops[0].ver,
          set: { amount: "10" },
          premises: [{ table: "lunches", row: x.row, ver }],
        },
      ],
      "10, as the lunch still stands",
    );
    premise = r.ops[0].premises?.[0];
  } catch (e) {
    error = { error: (e as Any).code, reason: (e as Any).detail?.reason };
  }
  return error ?? { state: premise?.state, since: premise?.since, reason: premise?.reason };
};

/**
 * `cafeThenPark`, then #16 the whole lunch revoked by another writer (from #13's ver), and with
 * `undo` #19 that revoke undone; then S deleted. A whole revoke and its undo have no `span`: their
 * existence item is `existence/<k>` only (event format §5.7).
 */
async function revokedInStretch(undo: boolean) {
  const r7 = await w(
    [{ intent: "insert", table: "lunches", set: { amount: "12", place: "home" } }],
    "lunch at home",
  );
  const row = r7.ops[0].target.row as string;
  const r10 = await w(
    [{ intent: "update", table: "lunches", row, ver: r7.ops[0].ver, set: { place: "cafe" } }],
    "it was the cafe, said by S",
  );
  const r13 = await w(
    [{ intent: "update", table: "lunches", row, ver: r10.ops[0].ver, set: { place: "park" } }],
    "no, the park",
    O,
  );
  const gone = await w(
    [{ intent: "revoke", table: "lunches", row, ver: r13.ops[0].ver }],
    "no lunch after all",
    O,
  );
  if (undo)
    await w(
      [{ table: "lunches", row, ver: gone.ops[0].ver, revert: { undo: gone.seq } }],
      "lunch after all",
      O,
    );
  const deletion = await deleteSaid("it was the cafe, said by S");
  return { deletion, x: { row, r7, r10, r13, c: deletion.seq as number } };
}

describe("a whole revoke, or its undo, in the stretch is a change", () => {
  const amountFrom13 = (x: { row: string; r13: Any }) =>
    answer(() =>
      w(
        [
          {
            intent: "update",
            table: "lunches",
            row: x.row,
            ver: x.r13.ops[0].ver,
            set: { amount: "15" },
          },
        ],
        "15",
      ),
    );
  it(
    "revoked and undone in the stretch: a write with the older ver is a candidate before and after",
    async () => {
      const [before, after] = await twice(() => revokedInStretch(true), amountFrom13);
      expect(before).toEqual({ ops: [{ fields: { amount: "candidate" } }] });
      expect(after).toEqual(before);
    },
    T,
  );
  it(
    "revoked in the stretch: a write with the older ver gets the same answer before and after",
    async () => {
      const [before, after] = await twice(() => revokedInStretch(false), amountFrom13);
      expect(after).toEqual(before);
    },
    T,
  );
  for (const undo of [true, false])
    it(
      `a whole entity revoked${undo ? " and undone" : ""} in the stretch, on a state table: the same answer before and after`,
      async () => {
        const build = async () => {
          const a = await w(
            [
              {
                intent: "insert",
                table: "budgets",
                valid_from: "2026-10-01",
                set: { amount: "5" },
              },
            ],
            "5 from october",
          );
          const entity = a.ops[0].target.entity as string;
          const b = await w(
            [
              {
                intent: "update",
                table: "budgets",
                entity,
                ver: a.ops[0].ver,
                valid_from: "2026-11-01",
                set: { amount: "6" },
              },
            ],
            "6 from november, said by S",
          );
          // Another writer's amount over S's, from the same day: S's value is no longer what the
          // entity shows, so deleting S does not change it.
          const c = await w(
            [
              {
                intent: "update",
                table: "budgets",
                entity,
                ver: b.ops[0].ver,
                valid_from: "2026-11-01",
                set: { amount: "8" },
              },
            ],
            "8 from november",
            O,
          );
          const gone = await w(
            [{ intent: "revoke", table: "budgets", entity, ver: c.ops[0].ver }],
            "no budget",
            O,
          );
          if (undo)
            await w(
              [{ table: "budgets", entity, ver: gone.ops[0].ver, revert: { undo: gone.seq } }],
              "a budget after all",
              O,
            );
          const deletion = await deleteSaid("6 from november, said by S");
          return { deletion, x: { entity, ver: c.ops[0].ver as string } };
        };
        const probe = (x: { entity: string; ver: string }) =>
          answer(() =>
            w(
              [
                {
                  intent: "update",
                  table: "budgets",
                  entity: x.entity,
                  ver: x.ver,
                  valid_from: "2026-11-01",
                  set: { amount: "7" },
                },
              ],
              "7",
            ),
          );
        const [before, after] = await twice(build, probe);
        expect(before).toEqual({ ops: [{ fields: { amount: "candidate" } }] });
        expect(after).toEqual(before);
      },
      T,
    );
  // Premises: an answer may become more conservative after the execution, never less (the spec,
  // "The premises of a write"): changed stays changed; current may become changed, from c,
  // `deleted`, the history inside the stretch being gone.
  it(
    "a premise on the older ver, the row revoked in the stretch: changed before and after",
    async () => {
      const [before, after] = await twice(
        () => revokedInStretch(false),
        (x) => premiseOf(x, x.r13.ops[0].ver),
      );
      expect((before as Any).state).toBe("changed");
      expect((after as Any).state).toBe("changed");
    },
    T,
  );
  it(
    "a premise on the older ver, revoked and undone in the stretch: current before, changed from c after",
    async () => {
      const [before, after, { after: x }] = await twice(
        () => revokedInStretch(true),
        (x) => premiseOf(x, x.r13.ops[0].ver),
      );
      expect(before).toEqual({ state: "current", since: undefined, reason: undefined });
      expect(after).toEqual({ state: "changed", since: x.c, reason: "deleted" });
    },
    T,
  );
});

describe("a changed premise seen in the stretch is not taken back", () => {
  it(
    "declared on a ver in the stretch, the place then cleared: the premise stays changed (the value seen cannot be compared)",
    async () => {
      // A deletion on a row a declaration names is refused in this version: the declaration comes
      // after the deletion is confirmed (and, the second time, carried out).
      const probe = async (x: { row: string; r10: Any; r13: Any }) => {
        const other = await w(
          [{ intent: "insert", table: "lunches", set: { amount: "9" } }],
          "a snack of 9",
        );
        const decl = await w(
          [
            {
              intent: "update",
              table: "lunches",
              row: other.ops[0].target.row,
              ver: other.ops[0].ver,
              set: { amount: "10" },
              premises: [
                { table: "lunches", row: x.row, fields: ["place"], ver: x.r10.ops[0].ver },
              ],
            },
          ],
          "10, as the lunch is at the cafe",
        );
        const declared = decl.ops[0].premises?.[0]?.state;
        const read = (await query(s.store, ctx(), { table: "lunches" })) as Any;
        const ver = read.rows.find((r: Any) => r.row === x.row)?.ver as string;
        await w(
          [{ intent: "update", table: "lunches", row: x.row, ver, set: { place: null } }],
          "no place given",
          O,
        );
        const [d] = await rows("SELECT state FROM premise_decls WHERE op = $1", [decl.seq]);
        return { declared, state: d?.["state"] };
      };
      const [before, after] = await twice(cafeThenPark, probe);
      // Changed as declared (#13 changed the place; after the execution, from c); the place
      // cleared afterwards does not take it back: it is empty where the erased stretch reads empty
      // too, which is no match, the value seen not being readable.
      expect(before).toEqual({ declared: "changed", state: "changed" });
      expect(after).toEqual({ declared: "changed", state: "changed" });
    },
    T,
  );
});

describe("a write in the stretch whose blocks on the row were all removed is no change", () => {
  it(
    "a same-value corroboration by the deleted statement: the ver before it is current before and after",
    async () => {
      const build = async () => {
        const r7 = await w(
          [{ intent: "insert", table: "lunches", set: { amount: "12", place: "home" } }],
          "lunch at home",
        );
        const row = r7.ops[0].target.row as string;
        // Another writer corroborates the place with S: the same value, the ver as it was.
        await write(s.store, ctx(O), {
          sv: 1,
          evidence: [{ kind: "user_message", text: "home indeed, said by S" }],
          ops: [
            {
              intent: "update",
              table: "lunches",
              row,
              ver: r7.ops[0].ver,
              set: { place: "home" },
              evidence_by_field: { place: [0] },
            },
          ],
        } as never);
        const deletion = await deleteSaid("home indeed, said by S");
        return { deletion, x: { row, ver: r7.ops[0].ver as string } };
      };
      const probe = (x: { row: string; ver: string }) =>
        answer(() =>
          w(
            [{ intent: "update", table: "lunches", row: x.row, ver: x.ver, set: { amount: "15" } }],
            "15",
          ),
        );
      const [before, after] = await twice(build, probe);
      // 01-objects «The version mark ver»: "When the deleted statement only corroborated a row with the
      // same value, that write's blocks on the row are all removed and it is not a change".
      expect(before).toEqual({ ops: [{ fields: { amount: "applied" } }] });
      expect(after).toEqual(before);
    },
    T,
  );
});

describe("a candidate made effective by one deletion, its source deleted by another", () => {
  it(
    "a ver before both: judged with the deletions pending, refused once they are carried out (the second stretch starts at the candidate's own write)",
    async () => {
      const build = async () => {
        const a = await w(
          [{ intent: "insert", table: "lunches", set: { amount: "12", place: "home" } }],
          "lunch at home",
        );
        const row = a.ops[0].target.row as string;
        await w(
          [{ intent: "update", table: "lunches", row, ver: a.ops[0].ver, set: { place: "cafe" } }],
          "the cafe, said by B",
        );
        // From A's ver after B: a candidate.
        const cand = await w(
          [{ intent: "update", table: "lunches", row, ver: a.ops[0].ver, set: { place: "park" } }],
          "the park, said by W",
          O,
        );
        expect(cand.ops[0].fields.place.result).toBe("candidate");
        // D1 deletes B: W takes effect at D1 (its cells recorded by D1's restatement).
        const d1 = await deleteSaid("the cafe, said by B");
        // D2 deletes W: its stretch starts at W's own write (a candidate, no cell of its own).
        const d2 = await deleteSaid("the park, said by W");
        return {
          deletion: d2,
          also: [d1],
          x: { row, ver: a.ops[0].ver as string, d1: d1.seq as number },
        };
      };
      const probe = (x: { row: string; ver: string }) =>
        answer(() =>
          w(
            [{ intent: "update", table: "lunches", row: x.row, ver: x.ver, set: { amount: "15" } }],
            "15",
          ),
        );
      const [before, after, { erased, after: x }] = await twice(build, probe);
      expect(erased.map((e) => Number(e["c"]))).toContain((x as Any).d1);
      // Pending, D1 and D2 are L of the write and it is judged; carried out, the write that missed
      // them is refused (07-scope-v1 §3.4).
      expect(before).toEqual({ ops: [{ fields: { amount: "applied+merged" } }] });
      expect(after).toEqual({ error: "internal", reason: "not_implemented" });
    },
    T,
  );
});

describe("two deletions' stretches overlap", () => {
  /**
   * `cafeThenPark`'s writes, then #16 the amount 15; S1 (the cafe) and S2 (the park) deleted, both
   * confirmed, then both carried out: stretches [10, c1) and [13, c2), c1 inside the second.
   */
  async function overlapping() {
    const r7 = await w(
      [{ intent: "insert", table: "lunches", set: { amount: "12", place: "home" } }],
      "lunch at home",
    );
    const row = r7.ops[0].target.row as string;
    const r10 = await w(
      [{ intent: "update", table: "lunches", row, ver: r7.ops[0].ver, set: { place: "cafe" } }],
      "it was the cafe, said by S1",
    );
    const r13 = await w(
      [{ intent: "update", table: "lunches", row, ver: r10.ops[0].ver, set: { place: "park" } }],
      "no, the park, said by S2",
      O,
    );
    const r16 = await w(
      [{ intent: "update", table: "lunches", row, ver: r13.ops[0].ver, set: { amount: "15" } }],
      "15 in all",
    );
    const d1 = await deleteSaid("it was the cafe, said by S1");
    const d2 = await deleteSaid("no, the park, said by S2");
    return {
      deletion: d2,
      also: [d1],
      x: { row, r7, r10, r16, c1: d1.seq as number, c2: d2.seq as number },
    };
  }

  it(
    "a premise on a ver before both, and one inside both: an answer, the change taken from the later c",
    async () => {
      type X = { row: string; r7: Any; r10: Any; r16: Any; c1: number; c2: number };
      const probe = async (x: X) => ({
        before: await premiseOf(x, x.r7.ops[0].ver),
        inside: await premiseOf(x, x.r16.ops[0].ver),
      });
      const [before, after, { erased, after: x }] = await twice(overlapping, probe);
      // The stretches overlap: c1 lies in the second.
      const [a, b] = erased.map((e) => [Number(e["o"]), Number(e["c"])]) as [number, number][];
      expect(erased).toHaveLength(2);
      expect(a?.[1]).toBe(x.c1);
      expect((b?.[0] as number) < x.c1 && x.c1 < (b?.[1] as number)).toBe(true);
      expect(before).toEqual({
        before: { state: "changed", since: x.r10.seq, reason: "update" },
        inside: { state: "changed", since: x.c2, reason: "deleted" },
      });
      // 02-integrity «A version seen inside a stretch an executed deletion erased»: changed from c, here the end of both
      // stretches (c2): c1 lies in the second, where the row has no cell.
      expect(after).toEqual({
        before: { state: "changed", since: x.c2, reason: "deleted" },
        inside: { state: "changed", since: x.c2, reason: "deleted" },
      });
    },
    T,
  );
});

describe("a deletion that changed an entity without a cell: its confirmation is a version, read and written alike", () => {
  /**
   * A state entity: #a from the first, 12, noted home (S); #b revoked whole; #r refilled, 20 from the
   * first, from #b's ver; #u the undo of #b, which changes nothing (its receipt's ver stays #r's). S
   * deleted. The deletion leaves amount 20 and the note with no value from the first, as before it:
   * its outcome is `sources_changed` (09 §5.9). An earlier version recorded it as
   * `resegmented`, telling an item of no value apart from nothing, and no history the operations
   * reach gives `resegmented` with no cell opened or closed (in this version a row's deletion version
   * coincides with a cell moved). So the log an earlier version wrote for this
   * history is put in the stored state: its result target says `resegmented`, and the entity has the
   * deletion version apply records for it. No
   * cell is opened or closed before the execution. 01-objects «The version mark ver»: the confirmation c is
   * one of its versions all the same.
   */
  async function resegmented() {
    const a = await w(
      [
        {
          intent: "insert",
          table: "budgets",
          valid_from: "2026-11-01",
          set: { amount: "12", note: "home" },
        },
      ],
      "12 from the first, said by S",
    );
    const entity = a.ops[0].target.entity as string;
    const b = await w(
      [{ intent: "revoke", table: "budgets", entity, ver: a.ops[0].ver }],
      "no budget",
    );
    const r = await w(
      [
        {
          intent: "update",
          table: "budgets",
          entity,
          ver: b.ops[0].ver,
          valid_from: "2026-11-01",
          set: { amount: "20" },
        },
      ],
      "20 from the first",
    );
    const u = await w(
      [{ table: "budgets", entity, ver: r.ops[0].ver, revert: { undo: b.seq } }],
      "the revoke undone",
    );
    expect(u.ops[0].ver).toBe(r.ops[0].ver);
    const deletion = await deleteSaid("12 from the first, said by S");
    const outcomes = await rows(
      `SELECT body FROM log_content WHERE seq = $1 AND path LIKE 'results/%/target'`,
      [deletion.seq],
    );
    expect(outcomes.map((x) => JSON.parse(x["body"] as string).outcome)).toEqual([
      "sources_changed",
    ]);
    const target = outcomes[0]?.["body"] as string;
    const changed = target.replace('"outcome":"sources_changed"', '"outcome":"resegmented"');
    expect(changed).not.toBe(target);
    await s.store.write(async (tx) => {
      await tx.query(
        "UPDATE log_content SET body = $3, checksum = decode($4, 'hex'), checksum_text = NULL WHERE seq = $1 AND path = $2",
        [
          deletion.seq,
          "results/0/target",
          changed,
          createHash("sha256").update(changed).digest("hex"),
        ],
      );
      await tx.query("INSERT INTO deletion_versions (table_id, row_id, op) VALUES ($1, $2, $3)", [
        (JSON.parse(changed) as { table: string }).table,
        entity,
        deletion.seq,
      ]);
    });
    return { deletion, x: { entity, r, c: deletion.seq as number } };
  }
  type X = { entity: string; r: Any; c: number };
  const amount = (x: X, ver: string | undefined, by = U) =>
    answer(() =>
      w(
        [
          {
            intent: "update",
            table: "budgets",
            entity: x.entity,
            ...(ver !== undefined ? { ver } : {}),
            valid_from: "2026-11-05",
            set: { amount: "30" },
          },
        ],
        "30 from the fifth",
        by,
      ),
    );
  // The table holds this entity only: its rows (its segments now) all carry its ver.
  const readVer = async (_x: X, by = U) => {
    const vers = new Set(
      ((await query(s.store, ctx(by), { table: "budgets" } as never)) as Any).rows.map(
        (y: Any) => y.ver as string,
      ),
    );
    expect(vers.size).toBe(1);
    return [...vers][0] as string;
  };

  it(
    "every read gives c: query, history as_of at c (and the one before), timeline",
    async () => {
      const probe = async (x: X) => {
        const at = (asOf: number) =>
          history(s.store, ctx(), {
            table: "budgets",
            entity: x.entity,
            mode: "as_of",
            as_of: asOf,
          }) as Promise<Any>;
        const tl = (await history(s.store, ctx(), {
          table: "budgets",
          entity: x.entity,
          mode: "timeline",
        })) as Any;
        return {
          query: await readVer(x),
          asOfC: (await at(x.c)).rows.map((y: Any) => y.ver),
          asOfBefore: (await at(x.c - 1)).rows.map((y: Any) => y.ver),
          timeline: tl.ver,
        };
      };
      const [before, after, { after: x }] = await twice(resegmented, probe);
      expect(before).toEqual({
        query: `v${x.c}.0`,
        asOfC: [`h${x.c}.0`],
        asOfBefore: [`h${opOfVer(x.r.ops[0].ver)}.0`],
        timeline: `v${x.c}.0`,
      });
      // After the execution: c as before; as of the operation before c, inside the stretch,
      // nothing (03-deletion «The version table when a deletion is executed»).
      expect(after).toMatchObject({
        query: `v${x.c}.0`,
        asOfC: [`h${x.c}.0`],
        timeline: `v${x.c}.0`,
      });
    },
    T,
  );

  it(
    "a write: with the ver read, applied; with the older ver, the deletion missed: judged while pending, refused after the execution",
    async () => {
      const probe = async (x: X) => ({
        read: await amount(x, await readVer(x)),
        older: await amount(x, x.r.ops[0].ver),
      });
      const [before, after] = await twice(resegmented, probe);
      // With the older ver the deletion is L: judged while it is pending, refused once it is
      // carried out (07-scope-v1 §3.4).
      expect(before).toEqual({
        read: { ops: [{ fields: { amount: "applied" } }] },
        older: { ops: [{ fields: { amount: "applied+merged" } }] },
      });
      expect(after).toEqual({
        read: (before as { read: unknown }).read,
        older: { error: "internal", reason: "not_implemented" },
      });
    },
    T,
  );

  it(
    "a write with no ver: from another caller's read, and from the confirmer's own deletion, applied at c; the same after the execution",
    async () => {
      const probe = async (x: X) => {
        await readVer(x, O);
        const fromRead = await amount(x, undefined, O);
        return { fromRead };
      };
      const own = async (x: X) => ({ fromOwn: await amount(x, undefined, U) });
      const [b1, a1] = await twice(resegmented, probe);
      expect(b1).toEqual({ fromRead: { ops: [{ fields: { amount: "applied" } }] } });
      expect(a1).toEqual(b1);
      const [b2, a2] = await twice(resegmented, own);
      expect(b2).toEqual({ fromOwn: { ops: [{ fields: { amount: "applied" } }] } });
      expect(a2).toEqual(b2);
    },
    T,
  );
});

describe("same value and conflicts read the log, not the cells", () => {
  it(
    "an older ver in the stretch: the value seen again is no change, an untouched field merges",
    async () => {
      const probe = (x: { row: string; r10: Any }) =>
        answer(() =>
          w(
            [
              {
                intent: "update",
                table: "lunches",
                row: x.row,
                ver: x.r10.ops[0].ver,
                set: { place: "cafe", amount: "15" },
              },
            ],
            "the cafe, 15",
          ),
        );
      const [before, after] = await twice(cafeThenPark, probe);
      expect(after).toEqual(before);
      expect((before as Any).ops[0].fields.amount).toBe("applied+merged");
    },
    T,
  );
});

describe("a write that missed a deletion carried out: what the refusal names, and what it is not", () => {
  it(
    "a deletion that only swapped a value's giver and made a corroboration give it: a candidate while pending, refused once carried out",
    async () => {
      // #7 a lunch, 12 (S0); #10 the amount 15 (S1); #13 the amount 15 again, its evidence pointed
      // at (S2): a corroboration; #16 the place, the park. Deleting S1 leaves the amount 15, given by
      // #13: the row's outcome is `sources_changed`, no value changed (09-event-format §5.9). A
      // write with #10's version (not current: #16 follows) sets the amount to 20: with S1 deleted
      // it saw 12, and #13 was judged again into giving 15. While the deletion is pending the write
      // is judged on the state it leaves: the deletion is L, and the write meets it (a candidate,
      // as the reference evaluator has it). Once it is carried out, this version reads the row as
      // written and refuses a write that missed it (07-scope-v1 §3.4): more conservative, never
      // less.
      const build = async () => {
        const r7 = await w(
          [{ intent: "insert", table: "lunches", set: { amount: "12" } }],
          "a lunch, said by S0",
        );
        const row = r7.ops[0].target.row as string;
        const r10 = await w(
          [{ intent: "update", table: "lunches", row, ver: r7.ops[0].ver, set: { amount: "15" } }],
          "it cost 15, said by S1",
        );
        const r13 = await w(
          [
            {
              intent: "update",
              table: "lunches",
              row,
              ver: r10.ops[0].ver,
              set: { amount: "15" },
              evidence_by_field: { amount: [0] },
            },
          ],
          "15 indeed, said by S2",
        );
        expect(r13.ops[0].fields.amount.result).toBe("corroborated");
        await w(
          [
            {
              intent: "update",
              table: "lunches",
              row,
              ver: r10.ops[0].ver,
              set: { place: "park" },
            },
          ],
          "at the park, said by S3",
        );
        const deletion = await deleteSaid("it cost 15, said by S1");
        const outcome = await rows(
          `SELECT body FROM log_content WHERE seq = $1 AND path LIKE 'results/%/target'`,
          [deletion.seq],
        );
        expect(outcome.map((x) => JSON.parse(String(x["body"])).outcome)).toEqual([
          "sources_changed",
        ]);
        return { deletion, x: { row, ver: r10.ops[0].ver as string } };
      };
      const probe = (x: { row: string; ver: string }) =>
        answer(() =>
          w(
            [{ intent: "update", table: "lunches", row: x.row, ver: x.ver, set: { amount: "20" } }],
            "20",
          ),
        );
      const [before, after] = await twice(build, probe);
      expect(before).toEqual({ ops: [{ fields: { amount: "candidate" } }] });
      expect(after).toEqual({ error: "internal", reason: "not_implemented" });
    },
    T,
  );

  it(
    "refused: the deletions named are every one listing the row after the version seen, one that changed nothing included",
    async () => {
      // #7 a lunch, 12 (S0); #10 the amount 15 (S1); #13 the amount 15 again, its evidence pointed
      // at (S2): a corroboration; #16 the place, the park (S3). D1 deletes S1: #13 gives the 15
      // now, the row's outcome `sources_changed` (the case above). D2 deletes S3, the place gone,
      // and is carried out. A
      // write with #7's version missed both: refused (07-scope-v1 §3.4), naming D1 and D2 by their
      // operation numbers (04-contract-types `deletions`: one list for every case of the refusal),
      // not only the deletion that changed the row.
      await fresh();
      const r7 = await w(
        [{ intent: "insert", table: "lunches", set: { amount: "12" } }],
        "a lunch, said by S0",
      );
      const row = r7.ops[0].target.row as string;
      const r10 = await w(
        [{ intent: "update", table: "lunches", row, ver: r7.ops[0].ver, set: { amount: "15" } }],
        "it cost 15, said by S1",
      );
      await w(
        [
          {
            intent: "update",
            table: "lunches",
            row,
            ver: r10.ops[0].ver,
            set: { amount: "15" },
            evidence_by_field: { amount: [0] },
          },
        ],
        "15 indeed, said by S2",
      );
      await w(
        [{ intent: "update", table: "lunches", row, ver: r10.ops[0].ver, set: { place: "park" } }],
        "at the park, said by S3",
      );
      const d1 = await deleteSaid("it cost 15, said by S1");
      const outcome = await rows(
        `SELECT body FROM log_content WHERE seq = $1 AND path LIKE 'results/%/target'`,
        [d1.seq],
      );
      expect(outcome.map((x) => JSON.parse(String(x["body"])).outcome)).toEqual([
        "sources_changed",
      ]);
      const d2 = await deleteSaid("at the park, said by S3");
      await execute(d2.deletion.id);
      const e = await w(
        [{ intent: "update", table: "lunches", row, ver: r7.ops[0].ver, set: { amount: "20" } }],
        "20",
      ).then(
        () => undefined,
        (x: Any) => x,
      );
      expect({ code: e?.code, detail: e?.detail }).toEqual({
        code: "internal",
        detail: {
          reason: "not_implemented",
          kind: "executed_deletion_on_row",
          param: "ops/0/ver",
          deletions: [d1.deletion.id, d2.deletion.id],
        },
      });
    },
    T,
  );

  it(
    "refused: a deletion cancelled after the version seen is named too, by its first event",
    async () => {
      // #7 a lunch, 12 (S0); #10 the amount 15 (S1); #13 the place, the park (S2). D1 deletes S1
      // and is cancelled; D2 deletes S2 and is carried out. A write with #7's version missed D1's
      // confirmation and cancellation, both listing the row, and D2: refused, naming D1 then D2
      // (04-contract-types `deletions`: a confirmation or a cancellation after the version seen).
      await fresh();
      const r7 = await w(
        [{ intent: "insert", table: "lunches", set: { amount: "12" } }],
        "a lunch, said by S0",
      );
      const row = r7.ops[0].target.row as string;
      await w(
        [{ intent: "update", table: "lunches", row, ver: r7.ops[0].ver, set: { amount: "15" } }],
        "it cost 15, said by S1",
      );
      await w(
        [{ intent: "update", table: "lunches", row, set: { place: "park" } }],
        "at the park, said by S2",
      );
      const d1 = await deleteSaid("it cost 15, said by S1");
      await cancel(d1.deletion.id);
      const d2 = await deleteSaid("at the park, said by S2");
      await execute(d2.deletion.id);
      const e = await w(
        [{ intent: "update", table: "lunches", row, ver: r7.ops[0].ver, set: { amount: "20" } }],
        "20",
      ).then(
        () => undefined,
        (x: Any) => x,
      );
      expect({ code: e?.code, detail: e?.detail }).toEqual({
        code: "internal",
        detail: {
          reason: "not_implemented",
          kind: "executed_deletion_on_row",
          param: "ops/0/ver",
          deletions: [d1.deletion.id, d2.deletion.id],
        },
      });
    },
    T,
  );

  it(
    "two deletions missed, one carried out: refused, the op's ver named, both deletions in order",
    async () => {
      // #7 a lunch, 12 (S0); #10 the amount 15 (S1); #13 the place, the park (S2). D1 deletes S1
      // (the amount back to 12), D2 deletes S2 (the place gone): both change the row. D1 is carried
      // out, D2 pending. A request whose second op writes the row with #7's version missed both:
      // refused as main refuses it (07-scope-v1 §3.4), `param` the second op's `ver`, `deletions`
      // D1 then D2, each once.
      await fresh();
      const r7 = await w(
        [{ intent: "insert", table: "lunches", set: { amount: "12" } }],
        "a lunch, said by S0",
      );
      const row = r7.ops[0].target.row as string;
      const r10 = await w(
        [{ intent: "update", table: "lunches", row, ver: r7.ops[0].ver, set: { amount: "15" } }],
        "it cost 15, said by S1",
      );
      await w(
        [{ intent: "update", table: "lunches", row, ver: r10.ops[0].ver, set: { place: "park" } }],
        "at the park, said by S2",
      );
      const d1 = await deleteSaid("it cost 15, said by S1");
      const d2 = await deleteSaid("at the park, said by S2");
      await execute(d1.deletion.id);
      const e = await w(
        [
          { intent: "insert", table: "lunches", set: { amount: "9" } },
          { intent: "update", table: "lunches", row, ver: r7.ops[0].ver, set: { amount: "20" } },
        ],
        "another lunch, and 20",
      ).then(
        () => undefined,
        (x: Any) => x,
      );
      expect({
        code: e?.code,
        detail: e?.detail,
        message: e?.message,
      }).toEqual({
        code: "internal",
        detail: {
          reason: "not_implemented",
          kind: "executed_deletion_on_row",
          param: "ops/1/ver",
          deletions: [d1.deletion.id, d2.deletion.id],
        },
        message:
          "the row or entity was changed by a deletion after the version this write saw: read it again and write with the ver read",
      });
    },
    T,
  );
});
