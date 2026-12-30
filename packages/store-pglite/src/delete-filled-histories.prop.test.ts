// Deletions on an entity that schema switches filled constants into, over whole histories
// (03-data-model/03-deletion.md «Other», the row for the constant `backfill`; 09-event-format §3.5):
// writes that wait, are acknowledged, undone and confirmed, by two people; earlier deletions carried
// out, cancelled or still pending; one switch that fills a constant or two, and one that makes the
// required field optional, with a rebuild at once, later or not; one that changes a unit; one that
// adds a field, filled or not; the log in the shape of this version or of one before 0.7.0. After
// every deletion, confirmed and then carried out or cancelled: the log replays from empty and
// imports from its export to the same tables, and nothing a request deleted said, its days
// included, is in any table. A replay goes wrong as the live tables do, so a read of now is also
// held against one as of the last operation, and the tables and the version cells after a
// cancellation against those before the deletion; and the history goes on after a cancellation.
// Every request states days of its own, so each day tells whose it is. Two more rows the first
// switch fills, one in a second table, are written by requests no deletion takes: none of their
// blocks is ever listed. Which stretches go is delete-filled-constants.prop.test.ts's.
// Fictional data.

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
  JudgeError,
  pending,
  previewDeletion,
  query,
  resolve,
  schemaDraft,
  WriteError,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { constantsNamedForTests, registerActors } from "@fluxvita/saveslot-kernel/testing";
import { propRuns } from "@fluxvita/saveslot-reference/testing";
import fc from "fast-check";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import {
  checkEndsNow,
  endsMayBeUnnamed,
} from "../../test-backend/src/interval-ends-off.fixture.ts";
import { takeFilledRows } from "./testing/filled-rows-taken.fixture.ts";
import { listedOfOtherRows } from "./testing/listed-rows.fixture.ts";
import { replaysAsLive } from "./testing/replays-as-live.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

vi.setConfig({ testTimeout: 1_200_000 });
const SEED = process.env["PROP_SEED"] === undefined ? undefined : Number(process.env["PROP_SEED"]);
fc.configureGlobal({
  interruptAfterTimeLimit: 1_100_000,
  markInterruptAsFailure: true,
  ...(SEED !== undefined ? { seed: SEED } : {}),
  ...(process.env["PROP_PATH"] ? { path: process.env["PROP_PATH"], endOnFailure: true } : {}),
});

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
type Op = Record<string, unknown>;
const TENANT = `tn_${"7".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const B = `ci_${"3".repeat(26)}`;
const tally: Record<string, number> = {};
/** What the steps after a cancellation reach is counted apart: the guards below are about the others. */
const AFTERWARDS = "after a cancellation: ";
let afterwards = false;
const count = (k: string, by = 1) => {
  const at = afterwards ? AFTERWARDS + k : k;
  tally[at] = (tally[at] ?? 0) + by;
};
takeFilledRows();
let s: ReusableStore;
let ra: ReusableStore;
let rb: ReusableStore;
let root: string;
let anchor: AnchorStore;
let minute = 0;
let n = 0;
const now = () =>
  new Date(Date.parse("2026-11-14T09:00:00.000Z") + ++minute * 60_000).toISOString();
/** The task of the reads this file makes to compare: the days they ask for are theirs. */
const COMPARING = "comparing";
const ctx = (actor = USER, task = "w") =>
  createOpsContext({
    tenant: TENANT,
    actor,
    trigger: null,
    task,
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: now(),
    confirmation: null,
  });
const rows = <R = Any>(sql: string, p: readonly unknown[] = []) =>
  s.store.read(async (tx) => (await tx.query<R>(sql, p as never)).rows);
beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "saveslot-filled-histories-"));
  s = await openReusable("saveslot-filled-histories-");
  ra = await openReusable("saveslot-filled-histories-a-");
  rb = await openReusable("saveslot-filled-histories-b-");
}, 240_000);
afterAll(async () => {
  for (const x of [s, ra, rb]) await x?.close();
  rmSync(root, { recursive: true, force: true });
}, 240_000);

const text = (name: string, more: Op = {}) => ({ name, type: "text", description: name, ...more });
const load = (unit: "kg" | "g") => ({
  name: "load",
  type: "quantity",
  unit,
  scale: 2,
  description: "a load",
});
async function draft(
  base_version: number | null,
  owner: Op,
  note: Op = {},
  amount: Op = { required: true },
  more: readonly Op[] = [],
  unit: "kg" | "g" = "kg",
) {
  const d: Any = await schemaDraft(s.store, ctx(), {
    document: {
      slot: "home",
      timezone: "UTC",
      base_version,
      tables: ["budget", "travel"].map((name) => ({
        name,
        kind: "base",
        description: `a ${name}`,
        time: { type: "state", granularity: "date" },
        fields: structuredClone([
          text("amount", amount),
          text("owner", owner),
          text("note", note),
          load(unit),
          ...more,
        ]),
      })),
    },
  } as never);
  if (d.outcome === "pending")
    await resolve(s.store, ctx(), {
      id: d.item.id,
      decision: "confirm",
      item_ver: d.item.item_ver,
    } as never);
}

const step = fc.record({
  how: fc.constantFrom(
    "write",
    "stale",
    "take",
    "undo",
    "wait",
    "ack",
    "ackundo",
    "confirm",
    "reject",
    "revoke",
    "same",
    "premise",
    "drop",
    // Over the whole gap: waiting, or acknowledged; the write whose undo leaves the gap undone, by one
    // who has read it, by another, left waiting; and that undone again.
    "across",
    "across",
    "ackacross",
    "ackacross",
    "gap",
    "gap",
    "gap",
    "gapwait",
    "ungap",
    "ungap",
    // Over a constant in the gap, on days of its own; and a second switch, filling another field.
    "over",
    "ackover",
    "switch",
    "switch",
    // The required field made optional: alone, or with a field added, which rebuilds the table; and
    // a field added later.
    "loosen",
    "loosen",
    "rebuild",
    // The load's unit changed.
    "unit",
  ),
  at: fc.nat({ max: 11 }),
  days: fc.option(fc.integer({ min: 1, max: 6 }), { nil: undefined }),
  set: fc.uniqueArray(fc.constantFrom("amount", "owner", "note"), { minLength: 1, maxLength: 2 }),
  clear: fc.boolean(),
});
type Step = typeof step extends fc.Arbitrary<infer S> ? S : never;
/** What comes after a cancellation: the table changed, another request deleted, a write. */
const later: fc.Arbitrary<Step> = fc.record({
  how: fc.constantFrom("rebuild", "rebuild", "unit", "loosen", "drop", "drop", "write"),
  at: fc.nat({ max: 11 }),
  days: fc.constant(undefined),
  set: fc.uniqueArray(fc.constantFrom("amount", "owner", "note"), { minLength: 1, maxLength: 2 }),
  clear: fc.boolean(),
});
/** A request that gives a load too, and a field added filled: told by `at`. */
const gives = (at: number) => at % 3 === 1;
const filled = (at: number) => at % 2 === 1;
/** The days of request `j`: no other request has one of them, nor the clock (a deletion's due day). */
const dayOf = (slot: number, j: number, end: 0 | 1) =>
  new Date(Date.UTC(2020, 0, 1 + slot * 40 + j * 2 + end)).toISOString().slice(0, 10);
const lead = (how: Step["how"], clear = false, days?: number): Step => ({
  how,
  at: 0,
  days,
  set: ["amount"],
  clear,
});
/** What reaches an entry or an `ack` over the gap at once, before the random steps. */
const LEADS: readonly (readonly Step[])[] = [
  [],
  [lead("across"), lead("gap", true)],
  [lead("across"), lead("gap", true)],
  [lead("across"), lead("gapwait", true)],
  [lead("gap"), lead("ackacross")],
  [lead("gap"), lead("ungap")],
  [lead("gap"), lead("stale", true)],
  [lead("gapwait", true), lead("across")],
  // A request over the constant in the gap, then what keeps the gap's stretches: acknowledged, waiting.
  [lead("gap"), lead("over"), lead("ackacross")],
  [lead("gap"), lead("over"), lead("stale", true)],
  [lead("over"), lead("across"), lead("gap", true)],
  // A second switch over the gap, its constant beside a value given there.
  [lead("gap"), lead("ackover"), lead("switch")],
  [lead("gap"), lead("over"), lead("switch")],
  // The required field made optional over the gap, and the table rebuilt.
  [lead("gap"), lead("loosen", true)],
  [lead("ackover"), lead("loosen"), lead("rebuild")],
];
/** Refused by the rules: the request leaves nothing. */
const refused = (e: unknown) => {
  const { code, name } = e as Any;
  if (name === "AssertionError") throw e;
  if (
    !(e instanceof WriteError || e instanceof JudgeError) &&
    (code === undefined || code === "internal")
  )
    throw e;
  count("steps refused");
};

const only: Step[] = [{ how: "write", at: 0, days: undefined, set: ["amount"], clear: false }];
/** As the first pick, of a fixed history only: every request that gave the entity an amount. */
const ALL_AMOUNTS = -1;
const REBUILT: Step[] = [lead("loosen"), lead("rebuild"), lead("switch"), lead("write")];
/** Histories this search found, run every time, before the random ones. */
const FOUND = [
  // A field added with a constant, and the deletion of the request it begins with cancelled: the
  // constant's cell was gone from the version table, so the next field could not be added and
  // nothing else deleted. A replay lacked it too, and nothing came after the cancellation then.
  [
    { owner: false, at: 0, split: "any" },
    [],
    [{ ...lead("rebuild"), at: 1 }],
    [1],
    "cancelled",
    false,
    0,
    false,
    [lead("rebuild"), lead("drop", true), lead("write")],
  ],
  // An undo of the owner, `amount` made optional and the table rebuilt, every request that gave an
  // amount deleted: the undo's cell without a value is on the owner only by the new definition, and
  // the import stopped at the rebuild (found with the search steered to such histories).
  [
    { owner: false, at: 0, split: "first" },
    [{ ...lead("ackundo"), at: 11 }],
    REBUILT,
    [ALL_AMOUNTS],
    "executed",
    false,
    0,
    false,
  ],
  [
    { owner: false, at: 0, split: "first" },
    [lead("write"), { ...lead("ackundo"), at: 6 }],
    REBUILT,
    [ALL_AMOUNTS],
    "executed",
    false,
    0,
    false,
  ],
  [
    { owner: false, at: 0, split: "any" },
    [{ ...lead("undo"), at: 2 }],
    REBUILT,
    [ALL_AMOUNTS],
    "executed",
    false,
    0,
    false,
  ],
  [
    { owner: false, at: 0, split: "any" },
    [lead("write"), { ...lead("undo"), at: 10 }],
    REBUILT,
    [ALL_AMOUNTS],
    "executed",
    false,
    0,
    false,
  ],
  // `amount` made optional and the table rebuilt, then a constant filled in; the writes that gave
  // `amount` deleted. The entity had no cell in the import, the rebuild left it out, and the next
  // switch stopped (seed 59, 98:0:1:2:3:3:3:3:3:3:3:3:3:3:3).
  [
    { owner: false, at: 0, split: "first" },
    [],
    [lead("switch"), lead("write")],
    [0],
    "executed",
    false,
    14,
    true,
  ],
  [
    { owner: false, at: 0, split: "first" },
    [],
    [lead("switch"), lead("write")],
    [0],
    "cancelled",
    false,
    14,
    true,
  ],
  // `amount` made optional and no rebuild since, an entity without one on some days: a deletion that
  // touches it and does not list it left it as it was, a replay settled it (seeds 52 and 53,
  // 20:0:0:1:2:2:2:6:3:7:3:3:6:3:2:3:2:2:2:2:3 and
  // 126:0:2:2:3:3:3:3:6:5:4:5:5:4:4:5:5:4:4:4:4:4:4:5:4:7:6:3:4:3:3:3:4:5:4:5:4:6:3:4:4:3:4:5:1).
  [
    { owner: false, at: 0, split: "any" },
    [],
    [lead("loosen")],
    [1666645564],
    "executed",
    false,
    9,
    false,
  ],
  [
    { owner: false, at: 0, split: "any" },
    [],
    [lead("loosen")],
    [544672969],
    "executed",
    false,
    6,
    false,
  ],
  // The same, the deletion putting a candidate in effect there: refused at its confirmation (seed 54,
  // 41:0:1:3:3:4:0:0:0:2:2:2:2:4:4:4:4:4:6:7:6:6:6:8:1:12:16:9).
  [
    { owner: false, at: 0, split: "first" },
    [],
    [lead("loosen"), { ...lead("write", true), set: ["owner"] }] as Step[],
    [114598611],
    "executed",
    false,
    9,
    true,
  ],
  // An undo that waited, put in effect by a cancellation once `amount` was optional: a value was gone
  // that nobody had taken back (seed 51, 47:0:0:1:4:3:6:6:6:6:6:4:4:4:4:4:4:7:1).
  [
    { owner: false, at: 0, split: "first" },
    [],
    [lead("loosen"), lead("write")],
    [0],
    "cancelled",
    false,
    7,
    false,
  ],
  // A second switch filling between stretches settled while `amount` was required: its blocks named
  // nobody for the days they end at (seed 53, 92:0:1:2:1:3:3:4:4:4:4:4:5).
  [
    { owner: false, at: 0, split: "first" },
    [],
    [lead("loosen"), lead("switch")],
    [0],
    "executed",
    false,
    1,
    false,
  ],
  // A write and a deletion after the switch that made `amount` optional had rebuilt the table: the
  // confirmation stopped at a row it did not list (seed 1067787179, 20:0:4:3:3:3:6:6:6:5:5:5:5:4:4:4:4:4).
  [
    { owner: false, at: 0, split: "any" },
    [
      { how: "gap", at: 0, days: undefined, set: ["amount"], clear: false },
      { how: "write", at: 0, days: undefined, set: ["amount"], clear: false },
    ] as Step[],
    only,
    [923938744],
    "cancelled",
    true,
    13,
    false,
  ],
  // The second switch's constant where the undo left no value and the first one's goes: the log did
  // not replay (seed 36, 15:0:1:1:2:2:2:1:1:1:2:3:1:2:1:1:1:1:1:4:1:1:1:1:1:1:1:1:1:1:1:2:1:2:6:1:1:1).
  [{ owner: false, at: 0, split: "first" }, [], only, [0], "executed", false, 11, false],
  // A request over the constant, then an acknowledged write, as before 0.7.0: its day was left in the
  // `ack` block (seed 32, 32:0:1:3:3:4:4:5:4:4:5:5:5:5:5:5:5:5:5:5:5:11:5:5:5:5:5:10:3:6:3:5:3).
  [{ owner: false, at: 4, split: "any" }, [], only, [1197057826], "executed", true, 8, false],
  // A second switch refused beside a pending deletion (seed 34, 29:0:0:0:3:4:4:4:4:4:4:4:4:4).
  [
    { owner: false, at: 0, split: "none" },
    [],
    [
      { how: "drop", at: 0, days: 1, set: ["amount"], clear: false },
      { how: "switch", at: 0, days: undefined, set: ["amount"], clear: false },
    ] as Step[],
    [0],
    "executed",
    false,
    0,
    false,
  ],
  // A stretch the entity has only since `amount` is optional, shown once a deletion and its
  // cancellation settle the row (seed 43,
  // 82:0:2:2:2:2:9:4:4:3:7:7:5:5:5:2:4:2:2:2:2:9:3:3:3:2:2:2:3:3:2:3).
  [
    { owner: false, at: 0, split: "any" },
    [],
    [{ how: "loosen", at: 0, days: undefined, set: ["amount"], clear: false }] as Step[],
    [1065229046],
    "cancelled",
    false,
    1,
    false,
  ],
] as const;

/** What the fixed histories reach, every run: a random run may miss any one of these. */
const REACHED = ["second switch", "over", "gap", "loosened", "histories old", "histories new"];
/** Histories made to reach a situation the random ones reach seldom, run every time as well. */
const MADE = [
  // A request over the constant: before the gap is made, the deletion carried out and cancelled;
  // and beside a second switch, in the shape of a release before 0.7.0.
  [{ owner: false, at: 1, split: "first" }, [], only, [0], "executed", false, 10, false],
  [{ owner: false, at: 2, split: "any" }, [], only, [3], "cancelled", false, 10, false],
  [
    { owner: false, at: 0, split: "none" },
    [],
    [lead("over"), lead("switch"), lead("loosen")],
    [1],
    "executed",
    true,
    0,
    false,
  ],
] as const;
const FIXED = [...FOUND, ...MADE];
/**
 * The least of the random histories that must reach one of the first four of `REACHED`: a guard
 * against the generator degrading as a whole, set for a false failure below 1e-4 at the default 20.
 * Of 40 random histories 30 reached one before their last deletion, p = 0.75: fewer than 4 of 20 do
 * with probability 3e-8, and 6e-4 were the share to fall by three tenths (0.525).
 */
const LEAST_REACHING = 4;

const property = async () => {
  const said = new Map<
    number,
    { words: string; days: string[]; seq: number; gone?: boolean; dropped?: boolean }
  >();
  const run = async (
    first: { owner: boolean; at: number; split: "none" | "any" | "first" },
    before: readonly Step[],
    after: readonly Step[],
    picks: readonly number[],
    how: "executed" | "cancelled",
    old: boolean,
    leading: number,
    dropLast: boolean,
    next: readonly Step[] = [],
  ) => {
    await s.reset();
    afterwards = false;
    minute = 0;
    said.clear();
    anchor = openFileAnchorStore(join(root, `anchor-${++n}.json`));
    await createTenant(s.store, ctx());
    await registerActors(s.store, [B]);
    await draft(null, {});
    let sv = 1;
    let j = 0;
    let entity: string | undefined;
    const vers: string[] = [];
    const seqs: number[] = [];
    let named = false;
    let gapUndo: number | undefined;
    // What the table's definition is since the first switch: `note` filled, `amount` optional, fields added.
    // Of each field added, whether it was filled with a constant.
    let [tight, loose, grams] = [false, false, false];
    let added: readonly boolean[] = [];
    // `amount` was made optional and no switch has rebuilt the table since: no row is settled by it.
    let unsettled = false;
    const redefine = async (to: {
      tight?: boolean;
      loose?: boolean;
      grams?: boolean;
      added?: readonly boolean[];
    }) => {
      const next = { tight, loose, grams, added, ...to };
      await draft(
        sv,
        { required: true },
        next.tight ? { required: true, ...(tight ? {} : { backfill: { const: "none" } }) } : {},
        next.loose ? {} : { required: true },
        next.added.map((f, i) =>
          text(
            `more${i}`,
            f
              ? { required: true, ...(i < added.length ? {} : { backfill: { const: "given" } }) }
              : {},
          ),
        ),
        next.grams ? "g" : "kg",
      );
      const now = Number((await rows("SELECT current_sv FROM slots"))[0].current_sv);
      if (now === sv) {
        // Beside a pending deletion only.
        expect(waiting, "a switch that did not go through").not.toEqual([]);
        return false;
      }
      sv = now;
      unsettled =
        next.tight === tight &&
        next.added === added &&
        next.grams === grams &&
        (unsettled || next.loose !== loose);
      ({ tight, loose, grams, added } = next);
      return true;
    };
    const waiting: { id: string; of: { gone?: boolean } }[] = [];
    const withPremise = picks[0] !== undefined && picks[0] % 16 === 0;
    let other: string | undefined;
    let otherVer: string | undefined;
    const cur = async (e = entity, table = "budget") =>
      ((await query(s.store, ctx(), { table, entity: e } as never)) as Any).rows[0]?.ver ??
      vers.at(-1);
    const put = async (op: Op, days: string[], actor = USER, apart = false) => {
      const words = `word${String(j).padStart(2, "0")}said`;
      const r: Any = await write(s.store, ctx(actor), {
        sv,
        evidence: [{ kind: "user_message", text: words }],
        ops: [{ table: "budget", ...op }],
      } as never);
      said.set(j, { words, days, seq: r.seq });
      const o = r.ops[0];
      entity ??= o.target.entity;
      if (apart) otherVer = o.ver ?? otherVer;
      else {
        if (o.ver !== undefined) vers.push(o.ver);
        seqs.push(r.seq);
      }
    };
    // Rows no deletion takes anything from, filled by the first switch as the entity is: `owner` is
    // given nothing on a part, and written over its end after the switch. On days no request states.
    const bystanders: { table: string; entity: string; ver: string }[] = [];
    const bystand = async (at: (typeof bystanders)[number] | string, op: Op) => {
      const table = typeof at === "string" ? at : at.table;
      const r: Any = await write(s.store, ctx(), {
        sv,
        evidence: [{ kind: "user_message", text: `bystander in ${table}` }],
        ops: [
          typeof at === "string"
            ? { table, intent: "insert", ...op }
            : { ...at, intent: "update", acknowledge: ["overwrite"], ...op },
        ],
      } as never);
      return { table, entity: r.ops[0].target.entity, ver: r.ops[0].ver };
    };
    const skeleton = first.split !== "none";
    const zero = dayOf(skeleton ? 11 : first.at, 0, 0);
    await put(
      {
        intent: "insert",
        valid_from: zero,
        set: {
          amount: "a00",
          ...(first.owner && first.split === "none" ? { owner: "o00" } : {}),
          ...(gives(first.at) ? { load: { value: "1.5", unit: "kg" } } : {}),
        },
      },
      [zero],
    );
    const take = async (x: Step) => {
      j++;
      if (x.how === "take") {
        const open = await rows(
          "SELECT id FROM pending_items WHERE state = 'open' AND type = 'conflict' ORDER BY id",
        );
        const id = open[x.at % Math.max(1, open.length)]?.id;
        if (id === undefined) return;
        const i: Any = await pending(s.store, ctx(), { id } as never);
        await resolve(s.store, ctx(), {
          id,
          item_ver: i.item_ver,
          decision: "take_candidate",
          candidate: 0,
        } as never);
        return;
      }
      if (x.how === "switch") {
        if (tight || sv < 2) return;
        // Refused beside a pending deletion on the table: the version stays.
        if (await redefine({ tight: true })) count("second switch");
        return;
      }
      if (x.how === "unit") {
        if (sv >= 2 && (await redefine({ grams: !grams }))) count("unit changed");
        return;
      }
      if (x.how === "loosen" || x.how === "rebuild") {
        if (sv < 2 || (x.how === "loosen" && loose)) return;
        const to = x.how === "loosen" ? { loose: true } : {};
        const more = x.how === "rebuild" || x.clear ? { added: [...added, filled(x.at)] } : {};
        if (await redefine({ ...to, ...more })) {
          if ("added" in more && filled(x.at)) count("a filled field added");
          count(x.how === "rebuild" ? "rebuilt" : "loosened");
          if (x.how === "loosen" && x.clear) count("loosened and rebuilt");
        }
        return;
      }
      if (x.how === "drop") {
        // An earlier deletion, by this version's rules: a release before 0.7.0 refused one here.
        const old = named;
        constantsNamedForTests(false);
        try {
          const alive = [...said].filter(([, y]) => !y.gone && !y.dropped);
          if (alive.length === 0) return;
          const [, y] = alive[x.at % alive.length] as (typeof alive)[number];
          const [src] = await rows(
            "SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq WHERE c.path = 'text' AND c.body LIKE $1",
            [`%${y.words}%`],
          );
          const { binding } = await previewDeletion(s.store, { sources: [src.id] } as never);
          const d: Any = await confirmDeletion(s.store, anchor, ctx(), {
            binding,
            handle: `dm_${n}_${j}`,
          } as never);
          expect(await s.store.read(listedOfOtherRows)).toEqual([]);
          // Not before the switch, which is refused beside a pending deletion.
          if (x.days !== undefined && sv > 1) {
            // Left in its grace period beside the last one.
            y.dropped = true;
            waiting.push({ id: d.deletion.id, of: y });
            count("earlier deletion left pending");
          } else if (x.clear) {
            await executeDeletion(s.store, anchor, {
              tenant: TENANT as never,
              id: d.deletion.id,
              now: now(),
            } as never);
            y.gone = true;
            count("earlier deletion executed");
          } else {
            await cancelDeletion(s.store, anchor, ctx(), {
              id: d.deletion.id,
              request: { content: "cancel" },
            } as never);
            count("earlier deletion cancelled");
          }
        } finally {
          constantsNamedForTests(old);
        }
        return;
      }
      if (x.how === "confirm" || x.how === "reject") {
        const open = await rows(
          "SELECT id FROM pending_items WHERE state = 'open' AND type = 'awaiting_confirmation' ORDER BY id",
        );
        const id = open[x.at % Math.max(1, open.length)]?.id;
        if (id === undefined) return;
        const i: Any = await pending(s.store, ctx(), { id } as never);
        await resolve(s.store, ctx(), { id, item_ver: i.item_ver, decision: x.how } as never);
        count(x.how);
        return;
      }
      if (x.how === "wait") {
        await put({ entity, revert: { undo: seqs[x.at % seqs.length] } }, [], B);
        return;
      }
      if (x.how === "gap" || x.how === "gapwait") {
        const r0 = seqs.length;
        const open0 = (await rows("SELECT id FROM pending_items WHERE state = 'open'")).map(
          (y) => y.id,
        );
        await put({ entity, revert: { undo: seqs[1] } }, [], x.clear ? B : USER);
        if (seqs.length > r0) gapUndo = seqs.at(-1);
        if (x.how === "gapwait") return;
        // Its own item only: a write that waits stays, and its item is given again.
        const mine = await rows(
          "SELECT id FROM pending_items WHERE state = 'open' AND type = 'awaiting_confirmation' ORDER BY id",
        );
        const id = mine.find((y) => !open0.includes(y.id))?.id;
        if (id !== undefined) {
          const i: Any = await pending(s.store, ctx(x.clear ? B : USER), { id } as never);
          await resolve(s.store, ctx(x.clear ? B : USER), {
            id,
            item_ver: i.item_ver,
            decision: "confirm",
          } as never);
        }
        count("gap");
        return;
      }
      if (x.how === "ungap") {
        if (gapUndo === undefined) return;
        await put(
          { entity, ver: await cur(), acknowledge: ["overwrite"], revert: { undo: gapUndo } },
          [],
        );
        count("ungap");
        return;
      }
      if (x.how === "ackundo") {
        await put(
          {
            entity,
            ver: await cur(),
            acknowledge: ["overwrite"],
            revert: { undo: seqs[x.at % seqs.length] },
          },
          [],
        );
        count("ackundo");
        return;
      }
      if (x.how === "undo") {
        await put({ entity, revert: { undo: seqs[x.at % seqs.length] } }, [], x.clear ? B : USER);
        // One that takes days' values away waits: confirmed.
        for (const { id } of await rows(
          "SELECT id FROM pending_items WHERE state = 'open' AND type = 'awaiting_confirmation'",
        )) {
          const i: Any = await pending(s.store, ctx(), { id } as never);
          await resolve(s.store, ctx(), {
            id,
            item_ver: i.item_ver,
            decision: "confirm",
          } as never);
          count("undone");
        }
        return;
      }
      const over = x.how === "across" || x.how === "ackacross";
      const from = dayOf(over ? 1 : x.at, j, 0);
      const to = over
        ? dayOf(13, j, 1)
        : x.days === undefined
          ? undefined
          : dayOf(x.at + x.days, j, 1);
      const nn = String(j).padStart(2, "0");
      const span = { valid_from: from, ...(to === undefined ? {} : { valid_to: to }) };
      const stated = [from, ...(to === undefined ? [] : [to])];
      if (x.how === "across") {
        await put(
          { entity, intent: "update", ver: await cur(), ...span, set: { amount: `a${nn}` } },
          stated,
        );
        count("across");
        return;
      }
      if (x.how === "ack" || x.how === "ackacross") {
        // Every required field, so that it may fall where the entity has no value.
        const set = {
          amount: `a${nn}`,
          ...(sv > 1 || x.clear ? { owner: `o${nn}` } : {}),
          ...(tight ? { note: `n${nn}` } : {}),
          ...Object.fromEntries(added.flatMap((f, i) => (f ? [[`more${i}`, `m${nn}`]] : []))),
        };
        await put(
          { entity, intent: "update", ver: await cur(), acknowledge: ["overwrite"], ...span, set },
          stated,
        );
        count(x.how);
        return;
      }
      if (x.how === "over" || x.how === "ackover") {
        // On a field a switch fills, inside the gap; open at its end, and of two fields, or neither.
        const open = x.how === "ackover";
        await put(
          {
            entity,
            intent: "update",
            ver: await cur(),
            acknowledge: ["overwrite"],
            valid_from: dayOf(3, j, 0),
            ...(open ? {} : { valid_to: dayOf(7, j, 1) }),
            set: { owner: `o${nn}`, ...(open || tight ? { note: `n${nn}` } : {}) },
          },
          [dayOf(3, j, 0), ...(open ? [] : [dayOf(7, j, 1)])],
        );
        count(x.how);
        return;
      }
      if (x.how === "revoke") {
        await put({ entity, intent: "revoke", ver: await cur(), ...span }, stated);
        count("revoke");
        return;
      }
      if (x.how === "same") {
        const r: Any = await query(s.store, ctx(), { table: "budget", entity } as never);
        const v = r.rows[0]?.values?.amount;
        if (v === undefined || v === null) return;
        await put(
          { entity, intent: "update", ver: vers[0], ...span, set: { amount: v } },
          stated,
          B,
        );
        count("same");
        return;
      }
      if (x.how === "premise") {
        // Such a row is in no deletion of this version (`premise`): few histories.
        if (!withPremise) return;
        // Another entity's write resting on this one: the range follows from this one's days.
        const only = { valid_from: from };
        const kept = entity;
        entity = other;
        try {
          await put(
            {
              ...(other === undefined
                ? { intent: "insert", ...only, set: { amount: `a${nn}`, owner: `o${nn}` } }
                : {
                    entity: other,
                    intent: "update",
                    ver: otherVer,
                    ...only,
                    set: { amount: `a${nn}` },
                  }),
              premises: [{ table: "budget", entity: kept, ver: await cur(kept) }],
            },
            [from],
            USER,
            true,
          );
          other = entity;
          count("premise");
        } finally {
          entity = kept;
        }
        return;
      }
      await put(
        {
          entity,
          intent: "update",
          // A deletion has changed the row since the last write: read again.
          ver: x.how === "stale" ? vers[0] : afterwards ? await cur() : vers.at(-1),
          valid_from: from,
          ...(to === undefined ? {} : { valid_to: to }),
          set: {
            ...Object.fromEntries(
              x.set.map((f) => [f, x.clear && f !== "amount" ? null : `${f[0]}${nn}`]),
            ),
            ...(gives(x.at) ? { load: { value: `${j}.5`, unit: "kg" } } : {}),
          },
        },
        [from, ...(to === undefined ? [] : [to])],
      );
    };
    // Two filled stretches, told apart by construction: the field given on a part in the middle only;
    // `first`: and the request deleted states the beginning of the earlier one alone.
    if (skeleton) {
      const step = { at: 0, days: undefined, clear: false };
      await take({ ...step, how: "write", set: ["amount"] });
      const shape = first.at % 3;
      // The constant stops and begins again, begins, or stops at this request's days.
      await take({
        ...step,
        how: "write",
        at: shape === 1 ? 0 : 4,
        days: shape === 2 ? 9 : 3,
        set: ["owner"],
      });
    }
    for (const x of before) await take(x).catch(refused);
    for (const table of ["budget", "travel"])
      bystanders.push(
        await bystand(table, {
          valid_from: "2010-01-01",
          valid_to: "2010-03-04",
          set: { amount: "kept", owner: "kept" },
        }),
      );
    for (const [i, x] of bystanders.entries())
      bystanders[i] = await bystand(x, {
        valid_from: "2010-03-04",
        set: { amount: "kept too" },
      });
    await draft(1, { required: true, backfill: { const: "unset" } });
    sv = 2;
    if (old) {
      named = true;
      constantsNamedForTests(true);
      endsMayBeUnnamed("blocks as releases before 0.7.0 wrote them, naming the constant");
    }
    try {
      for (const x of bystanders)
        await bystand(
          { ...x, ver: await cur(x.entity, x.table) },
          { valid_from: "2010-02-02", valid_to: "2010-05-06", set: { owner: "kept again" } },
        );
      for (const x of LEADS[skeleton ? leading : 0] as readonly Step[])
        await take(x).catch(refused);
      for (const x of after) await take(x).catch(refused);
      if (dropLast) await take({ ...lead("drop"), at: picks[0] as number, days: 2 }).catch(refused);
    } finally {
      named = false;
      constantsNamedForTests(false);
    }
    count(old ? "histories old" : "histories new");
    // The table by the versions made: a draft refused beside a pending deletion is in the log too.
    const last = async () =>
      (
        await rows<{ name: string }>(
          `SELECT table_name AS name FROM information_schema.tables
           WHERE table_schema = current_schema() AND table_name ~ '^t_t1_v[0-9]+$'
           ORDER BY length(table_name) DESC, table_name DESC LIMIT 1`,
        )
      )[0]?.name;
    const listed = async (sql: string) =>
      (await rows<{ r: Any }>(sql))
        .map((x) => (typeof x.r === "string" ? x.r : JSON.stringify(x.r)))
        .sort();
    const table = async () =>
      listed(`SELECT to_jsonb(x) - 'last_ver' AS r FROM "${await last()}" x`);
    /**
     * The open cells: the stretch, the value and its giver, without which operation wrote them. Not
     * those nothing gives, which only read as empty: a switch leaves one as it is, beside the
     * constant it fills (09 §6.2), and the row's next operation closes it.
     */
    const cells = async () =>
      listed(
        `SELECT to_jsonb(x) - 'rec_from' - 'rec_to' - 'intent' AS r
         FROM "${await last()}__ver" x
         WHERE rec_to IS NULL AND (src_event IS NOT NULL OR no_value)`,
      );
    /** What the entity reads as now, day by day, is what history says of the last operation. */
    const readsAlike = async () => {
      const [e] = await rows("SELECT max(seq) AS seq FROM log_events");
      const then: Any = await history(s.store, ctx(USER, COMPARING), {
        table: "budget",
        entity,
        mode: "as_of",
        as_of: Number(e.seq),
      } as never).catch((e: Any) => {
        // Gone with what was deleted: it has no row now either.
        if (e?.code !== "not_found") throw e;
        return { rows: [] };
      });
      const ends = [
        ...then.rows,
        ...(await rows(
          `SELECT valid_from::text AS valid_from, valid_to::text AS valid_to
           FROM "${await last()}" WHERE entity_id = $1`,
          [entity],
        )),
      ].flatMap((x: Any) => [x.valid_from, x.valid_to]);
      for (const day of new Set<string>(ends.filter((d) => typeof d === "string"))) {
        const read: Any = await query(s.store, ctx(USER, COMPARING), {
          table: "budget",
          entity,
          valid_at: day,
        } as never);
        // While a deletion is pending, an end no kept request states is left out: such a stretch
        // may be the one that day, as far as its other end says.
        const on = then.rows.filter(
          (x: Any) =>
            !(x.valid_from > day) && !(typeof x.valid_to === "string" && x.valid_to <= day),
        );
        const known = on.every((x: Any) => "valid_from" in x && "valid_to" in x);
        const [was, is] = [on, read.rows].map((of) => of.map((x: Any) => x.values));
        if (known) expect(was, `on ${day}`).toEqual(is);
        else {
          expect(was, `on ${day}`).toEqual(expect.arrayContaining(is));
          const sure = on.filter((x: Any) => "valid_from" in x && "valid_to" in x);
          expect(is, `on ${day}`).toEqual(expect.arrayContaining(sure.map((x: Any) => x.values)));
        }
      }
    };
    await readsAlike();
    const was = await table();
    const had = await cells();
    const all = [...said.values()].filter((x) => !x.gone && !x.dropped);
    if (all.length === 0) return;
    const edge = [...said.values()]
      .filter((x) => !x.gone && !x.dropped)
      .indexOf(said.get(2) as never);
    const chosen = first.split === "first" && edge >= 0 ? [edge, ...picks.slice(1)] : picks;
    const gone = [...new Set(chosen.map((p) => all[p % all.length] as (typeof all)[number]))];
    if (picks[0] === ALL_AMOUNTS) {
      const gave = await rows<{ body: string }>(
        `SELECT DISTINCT c.body FROM base_sources b
         JOIN log_content c ON c.seq = b.source_seq AND c.path = 'text' WHERE b.field_id = 'f1'`,
      );
      gone.splice(
        0,
        gone.length,
        ...all.filter((x) => gave.some((g) => g.body?.includes(x.words))),
      );
      expect(gone.length).toBeGreaterThan(1);
    }
    const sources = await rows<{ id: string }>(
      `SELECT DISTINCT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq
       WHERE c.path = 'text' AND (${gone.map((_, i) => `c.body LIKE $${i + 1}`).join(" OR ")})`,
      gone.map((x) => `%${x.words}%`),
    );
    expect(sources).toHaveLength(gone.length);
    let d: Any;
    try {
      const { binding } = await previewDeletion(s.store, {
        sources: sources.map((x) => x.id),
      } as never);
      d = await confirmDeletion(s.store, anchor, ctx(), { binding, handle: `dc_${n}` } as never);
    } catch (e) {
      // Still refused whole (07-scope-v1 «7. Deletion»): an undo made after the switch of a write
      // the constant lay over, which gives something back only once the constant is gone; and a
      // write the deletion turns into a conflict's candidate, which would open an item.
      const { kind, reason } = (e as Any)?.detail ?? {};
      if (reason !== "not_implemented") throw e;
      // The rule by the day leaves nothing out: the refusal is for a kind of block not foreseen.
      if (kind === "day_without_source") throw e;
      count("refused");
      return;
    }
    expect(await s.store.read(listedOfOtherRows)).toEqual([]);
    const [held] = await rows(
      `SELECT count(DISTINCT e.target_row) AS n FROM block_deps d
       JOIN log_events w ON w.seq = d.dep_event AND w.type = 'schema.switched'
       JOIN log_events e ON e.seq = d.seq WHERE e.target_row = ANY($1)`,
      [bystanders.map((x) => x.entity)],
    );
    // Each names its constant, so that the line above asks something.
    expect(Number(held.n)).toBe(bystanders.length);
    await replaysAsLive(s.store, ra, rb, { exportedAt: now() });
    await readsAlike();
    if (how === "cancelled") {
      try {
        await cancelDeletion(s.store, anchor, ctx(), {
          id: d.deletion.id,
          request: { content: "cancel" },
        } as never);
      } catch (e) {
        if ((e as Any)?.detail?.reason !== "not_implemented") throw e;
        count("refused cancellation");
        return;
      }
      count("cancelled");
      const after = await table();
      await readsAlike();
      if (!unsettled) {
        expect(after).toEqual(was);
        expect(await cells()).toEqual(had);
      } else {
        // The row is settled by the deletion and its cancellation, so the stretches it has only since
        // `amount` is optional show (05-time «When a required field is made optional»): these alone.
        expect(after).toEqual(expect.arrayContaining(was));
        const more = after.filter((x) => !was.includes(x)).map((x) => JSON.parse(x).f_f1);
        expect(more).toEqual(more.map(() => null));
        if (more.length > 0) count("shown once settled");
      }
      afterwards = true;
      const end = async () => Number((await rows("SELECT max(seq) AS seq FROM log_events"))[0].seq);
      for (const x of next) {
        const before = await end();
        const done = await take(x).then(
          () => true,
          (e) => refused(e),
        );
        if (done === true && (await end()) > before) count(`${x.how} done`);
        await readsAlike();
      }
    } else {
      await executeDeletion(s.store, anchor, {
        tenant: TENANT as never,
        id: d.deletion.id,
        now: now(),
      } as never);
      count("executed");
      for (const w of waiting) {
        await executeDeletion(s.store, anchor, {
          tenant: TENANT as never,
          id: w.id,
          now: now(),
        } as never);
        w.of.gone = true;
        count("the pending one executed after it");
      }
      const tables = await rows<{ t: string }>(
        "SELECT table_name AS t FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE'",
      );
      const erased = [...said.values()].filter((x) => x.gone || gone.includes(x as never));
      for (const m of erased.flatMap((x) => [x.words, ...x.days]))
        for (const { t } of tables)
          expect(
            await rows(
              `SELECT x::text AS x FROM "${t}" x WHERE x::text LIKE $1 AND x::text NOT LIKE '%,${COMPARING},%' LIMIT 1`,
              [`%${m}%`],
            ),
            `${m} in ${t}`,
          ).toEqual([]);
    }
    await readsAlike();
    await replaysAsLive(s.store, ra, rb, { exportedAt: now() });
  };
  const of = (k: string) => tally[k] ?? 0;
  let histories = 0;
  let reaching = 0;
  let byFixed: Record<string, number> = {};
  const checked = async (...history: Parameters<typeof run>) => {
    // One that failed before this has left its findings: they are not this one's.
    await checkEndsNow().catch(() => {});
    const reached = () => REACHED.slice(0, 4).reduce((sum, k) => sum + of(k), 0);
    const before = reached();
    await run(...history);
    await checkEndsNow();
    // The fixed histories come first.
    if (++histories > FIXED.length && reached() > before) reaching++;
    if (histories === FIXED.length) byFixed = { ...tally };
  };
  const runs = propRuns(20);
  await fc.assert(
    fc.asyncProperty(
      fc.record({
        owner: fc.boolean(),
        at: fc.nat({ max: 11 }),
        split: fc.constantFrom("none" as const, "any" as const, "first" as const, "first" as const),
      }),
      fc.array(step, { maxLength: 3 }),
      fc.array(step, { minLength: 1, maxLength: 5 }),
      fc.array(fc.nat(), { minLength: 1, maxLength: 2 }),
      fc.constantFrom("executed" as const, "executed" as const, "cancelled" as const),
      fc.boolean(),
      fc.nat({ max: LEADS.length - 1 }),
      fc.boolean(),
      fc.array(later, { maxLength: 3 }),
      checked,
    ),
    {
      numRuns: runs + FIXED.length,
      examples: FIXED.map((x) => [...x, ...(x.length > 8 ? [] : [[]])] as never),
    },
  );
  // One counterexample run again reaches what it reaches.
  if (process.env["PROP_PATH"]) return;
  for (const k of REACHED)
    expect(byFixed[k] ?? 0, `${k}, by the fixed histories`).toBeGreaterThan(0);
  for (const how of ["rebuild", "drop", "write"])
    expect(
      byFixed[`${AFTERWARDS}${how} done`] ?? 0,
      `${how}, after a cancellation`,
    ).toBeGreaterThan(0);
  expect(reaching, "random histories that reached one").toBeGreaterThanOrEqual(LEAST_REACHING);
  expect(of("refused")).toBeLessThanOrEqual(runs * 0.4);
};
it("the log replays and imports to the same, and nothing a deleted request said is left", property);
