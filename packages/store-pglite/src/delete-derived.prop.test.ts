// Privacy deletion on a table a derived table reads, against the reference evaluator (03-data-model/
// 03-deletion «Content derived from source data», 09-event-format §5.7; reference's derived.ts). Random meals on
// three days, corrections of their energy, sometimes a switch to a rule keeping only meals over
// 100, and deletions of some of the sources, run through the operations on a real store. After each
// deletion:
//
// - the derived blocks it lists are those the reference works out from the log before it: the
//   holding `key` of each partition with no rows after it (emptied by it, or empty before it
//   through a revoke, a correction or an earlier deletion) under the three conditions of 09 §5.7,
//   and the `checksum` (and a `key` no longer holding its mapping) of each derived write whose read
//   set holds a contribution it takes away;
// - the derived table is the rule over the base rows as they now are;
// - the mappings (`partitions`) are those the log's derived writes leave.
//
// Sometimes a pending deletion is cancelled: then the derived table is the rule over the base rows
// again, a later deletion's `takenEarlier` leaves out what the cancelled one took away, and a
// `key` the cancelled one listed is not due again (the reference's `CancellationEntry`). Sometimes
// one is carried out, in any order. After every step no `key` block, mapping or exported block says a
// day or a course whose every source a deletion carried out took away (`nothingLeft`).
//
// And the log replayed from nothing gives the same store. A deletion this version refuses (a row
// written after an earlier deletion, …) is skipped, and counted: most samples must reach some.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  catalog,
  confirmDeletion,
  createOpsContext,
  createTenant,
  type DeletionBinding,
  executeDeletion,
  previewDeletion,
  query,
  type ReadTx,
  readTail,
  reconcileLog,
  resolve,
  schemaDraft,
  write,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import {
  type CancellationEntry,
  type DeletionEntry,
  type DerivedEntry,
  type DerivedWritten,
  derivedBlocksListed,
  groupsOf,
  keysDue,
  keyText,
  mappingsOf,
  type SimpleRule,
  type SwitchEntry,
} from "@fluxvita/saveslot-reference";
import { propRuns } from "@fluxvita/saveslot-reference/testing";
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

vi.setConfig({ testTimeout: 1_800_000 });

const RUNS = propRuns(30);
const SEED =
  process.env["PROP_SEED"] !== undefined
    ? Number(process.env["PROP_SEED"])
    : process.env["PROP_COVERAGE"] === undefined
      ? 20261203
      : undefined;

const TENANT = `tn_${"4".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const DAYS = ["2026-11-01", "2026-11-02", "2026-11-03"];

const MEALS = {
  name: "meals",
  kind: "base",
  description: "one row per meal",
  time: { type: "event", field: "date" },
  fields: [
    { name: "date", type: "date", required: true, description: "the day" },
    { name: "kcal", type: "integer", required: true, description: "energy" },
    { name: "course", type: "text", required: true, description: "which course" },
  ],
};
const COURSES = ["starter", "main"];
/** A second base table, and a derived table reading it alone: a deletion there reaches the derived
 * tables without taking from a table the meals' holders read (09 §5.7 condition 2). */
const DRINKS = {
  name: "drinks",
  kind: "base",
  description: "one row per drink",
  time: { type: "event", field: "date" },
  fields: [
    { name: "date", type: "date", required: true, description: "the day" },
    { name: "kcal", type: "integer", required: true, description: "energy" },
  ],
};
const DRINKS_DAILY = {
  name: "drinks_daily",
  kind: "derived",
  description: "energy from drinks per day",
  rule: {
    sql: "SELECT date, sum(kcal) AS total FROM drinks GROUP BY date",
    time_dependency: "bucketed",
  },
  fields: [
    { name: "date", description: "the day" },
    { name: "total", description: "energy from drinks that day" },
  ],
};
const DRINKS_RULE: SimpleRule = { by: "date", agg: "sum", of: "kcal" };
const dailyOf = (sql: string, by: string) => ({
  name: "daily",
  kind: "derived",
  description: "energy by group",
  rule: { sql, time_dependency: by === "date" ? "bucketed" : "none" },
  fields: [
    { name: by, description: "the group" },
    { name: "total", description: "energy in it" },
  ],
});
/** The rules a switch moves between: the group key changes (date, course), a filter comes and goes. */
const RULES = {
  all: {
    sql: "SELECT date, sum(kcal) AS total FROM meals GROUP BY date",
    rule: { by: "date", agg: "sum", of: "kcal" } as SimpleRule,
  },
  over100: {
    sql: "SELECT date, sum(kcal) AS total FROM meals WHERE kcal > 100 GROUP BY date",
    rule: {
      by: "date",
      agg: "sum",
      of: "kcal",
      where: { field: "kcal", above: 100 },
    } as SimpleRule,
  },
  byCourse: {
    sql: "SELECT course, sum(kcal) AS total FROM meals GROUP BY course",
    rule: { by: "course", agg: "sum", of: "kcal" } as SimpleRule,
  },
} as const;
type RuleName = keyof typeof RULES;

type Step =
  | { readonly kind: "meal"; readonly day: number; readonly course: number; readonly kcal: number }
  | { readonly kind: "drink"; readonly day: number; readonly kcal: number }
  | { readonly kind: "correct"; readonly pick: number; readonly kcal: number }
  | { readonly kind: "move"; readonly pick: number; readonly day: number; readonly course: number }
  | { readonly kind: "revoke"; readonly pick: number }
  | { readonly kind: "switch"; readonly to: RuleName }
  | { readonly kind: "delete"; readonly picks: readonly number[] }
  | { readonly kind: "cancel"; readonly pick: number }
  | { readonly kind: "execute"; readonly pick: number };

/** Half under the rule's line of 100 after a switch, half over: groups the new rule drops are met. */
const KCAL = fc.oneof(fc.integer({ min: 1, max: 100 }), fc.integer({ min: 101, max: 900 }));
const steps = fc.array(
  fc.oneof(
    {
      weight: 5,
      arbitrary: fc.record({
        kind: fc.constant("meal" as const),
        day: fc.nat(2),
        course: fc.nat(1),
        kcal: KCAL,
      }),
    },
    {
      weight: 2,
      arbitrary: fc.record({
        kind: fc.constant("correct" as const),
        pick: fc.nat(),
        kcal: KCAL,
      }),
    },
    { weight: 1, arbitrary: fc.record({ kind: fc.constant("revoke" as const), pick: fc.nat() }) },
    {
      weight: 1,
      arbitrary: fc.record({
        kind: fc.constant("switch" as const),
        to: fc.constantFrom<RuleName>("all", "over100", "byCourse"),
      }),
    },
    {
      weight: 3,
      arbitrary: fc.record({
        kind: fc.constant("delete" as const),
        picks: fc.array(fc.nat(), { minLength: 1, maxLength: 2 }),
      }),
    },
    { weight: 1, arbitrary: fc.record({ kind: fc.constant("cancel" as const), pick: fc.nat() }) },
    { weight: 1, arbitrary: fc.record({ kind: fc.constant("execute" as const), pick: fc.nat() }) },
    {
      weight: 1,
      arbitrary: fc.record({
        kind: fc.constant("move" as const),
        pick: fc.nat(),
        day: fc.nat(2),
        course: fc.nat(1),
      }),
    },
  ),
  { minLength: 3, maxLength: 14 },
);

let s: ReusableStore;
let scratch: ReusableStore;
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
    now: `2026-11-10T${String(8 + Math.floor(++minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const rows = async (q: string, params: unknown[] = []) =>
  (await s.store.read((tx: ReadTx) => tx.query(q, params as never))).rows as Record<
    string,
    unknown
  >[];
const tail = () => s.store.read(async (tx) => ((await readTail(tx))?.seq ?? 0) as number);

/** The base rows as they now are: each row's date and energy. */
const baseRows = async () =>
  ((await query(s.store, ctx(), { table: "meals" } as never)) as Any).rows.map((r: Any) => ({
    date: r.values.date,
    kcal: r.values.kcal,
    course: r.values.course,
  }));
/** The drinks as they now are. */
const drinkRows = async () =>
  ((await query(s.store, ctx(), { table: "drinks" } as never)) as Any).rows.map((r: Any) => ({
    date: r.values.date,
    kcal: r.values.kcal,
  }));
/** A derived table (`daily` by default): group key text → total. */
const derivedNow = async (by: string, table = "daily") =>
  new Map<string, string>(
    ((await query(s.store, ctx(), { table } as never)) as Any).rows.map((r: Any) => [
      keyText([r.values[by]]),
      String(r.values.total),
    ]),
  );

/** The log's derived writes up to `upTo` (inclusive), as the reference reads them. */
async function derivedLog(upTo: number) {
  const r = await rows(
    `SELECT e.seq, e.op, t.body AS target, k.body AS key, k.removed_by AS key_removed,
            (k.seq IS NOT NULL) AS has_key, (c.seq IS NOT NULL AND c.removed_by IS NULL) AS has_checksum
     FROM log_events e JOIN log_content t ON t.seq = e.seq AND t.path = 'target'
     LEFT JOIN log_content k ON k.seq = e.seq AND k.path = 'key'
     LEFT JOIN log_content c ON c.seq = e.seq AND c.path = 'checksum'
     WHERE e.type = 'write.derived' AND e.seq <= $1 ORDER BY e.seq`,
    [upTo],
  );
  // The switches: each gives up the derived table's mappings (its rule changed, or it was made).
  const entries: (DerivedEntry | SwitchEntry | DeletionEntry | CancellationEntry)[] = (
    await rows(
      "SELECT seq, COALESCE(op, seq) AS op FROM log_events WHERE type = 'schema.switched' AND seq <= $1",
      [upTo],
    )
  ).map((x) => ({ seq: Number(x["seq"]), op: Number(x["op"]), switched: [dailyId] }));
  // The deletions, with the `key` blocks each lists: its event's `positions` (a cancelled one's
  // blocks are pending no more, its list stays in its event).
  const keysOf = new Map<number, Set<number>>();
  for (const d of await rows(
    "SELECT seq FROM log_events WHERE type = 'deletion.confirmed' AND seq <= $1",
    [upTo],
  )) {
    const seq = Number(d["seq"]);
    const pos = await rows(
      "SELECT body FROM log_content WHERE seq = $1 AND path = 'positions' AND body IS NOT NULL",
      [seq],
    );
    const listed = (
      JSON.parse((pos[0]?.["body"] as string) ?? "[]") as { seq: number; path: string }[]
    )
      .filter((x) => x.path === "key")
      .map((x) => x.seq);
    keysOf.set(seq, new Set(listed));
    entries.push({ seq, keysListed: new Set(listed) });
  }
  // The cancellations: the keys the deletion cancelled listed, released.
  for (const c of await rows(
    `SELECT e.seq, d.confirmed_seq FROM log_events e
     JOIN log_content t ON t.seq = e.seq AND t.path = 'target'
     JOIN deletions d ON d.id = (t.body::jsonb ->> 'deletion')
     WHERE e.type = 'deletion.cancelled' AND e.seq <= $1`,
    [upTo],
  )) {
    entries.push({
      seq: Number(c["seq"]),
      keysReleased: keysOf.get(Number(c["confirmed_seq"])) ?? new Set(),
    });
  }
  const written: DerivedWritten[] = [];
  const keyOfSeq = new Map<number, string>();
  for (const x of r) {
    const t = JSON.parse(x["target"] as string);
    const seq = Number(x["seq"]);
    // A pending key block's body is there in `log_content` (only `READABLE_CONTENT` hides it).
    const key =
      x["key"] === null || x["key"] === undefined
        ? undefined
        : keyText(JSON.parse(x["key"] as string).values);
    if (key !== undefined) keyOfSeq.set(seq, key);
    entries.push({
      seq,
      op: Number(x["op"]),
      table: t.table,
      partition: t.partition,
      ...(x["has_key"] === true ? { key: key ?? "" } : {}),
      emptied: t.emptied === true,
    });
    written.push({
      seq,
      table: t.table,
      partition: t.partition,
      readPos: t.read_pos,
      reads: (t.reads as { table: string }[]).map((x) => x.table),
      hasKey: x["has_key"] === true && x["key_removed"] === null,
      hasChecksum: x["has_checksum"] === true,
    });
  }
  return {
    entries,
    written,
    /** The `key` blocks a deletion carried out cleared. */
    removed: new Set(r.filter((x) => x["key_removed"] !== null).map((x) => Number(x["seq"]))),
    inLog: new Map(r.map((x) => [Number(x["seq"]), x["has_key"] === true])),
  };
}

/** The `write.base` events of the operations whose sources are `opsDeleted`, with their table. */
const takenAwayBy = async (opsDeleted: readonly number[]) =>
  opsDeleted.length === 0
    ? []
    : (
        await rows(
          "SELECT seq, target_table FROM log_events WHERE type = 'write.base' AND op = ANY($1)",
          [opsDeleted],
        )
      ).map((x) => ({ table: x["target_table"] as string, seq: Number(x["seq"]) }));

const sourceIdOfOp = async (op: number) =>
  (
    await rows(
      "SELECT s.source_id FROM sources s JOIN log_events e ON e.seq = s.seq WHERE e.op = $1 OR e.seq = $1",
      [op],
    )
  )[0]?.["source_id"] as string | undefined;

/**
 * The refusals of this version the property's steps reach, by the step that raises them. The
 * steps are meals, revocations, corrections, switches of the derived rule and deletions, cancelled or
 * carried out: no external key, premise, constant backfill or reference, no
 * rebuild of the base table. A conflict is opened only by a stale write after a deletion changed
 * the row's version, so its row was written after that deletion, which `ops_after_deletion` refuses
 * first. So the shapes are a row a deletion carried out touched (`executed_deletion_on_row`), and one written or decided on after an earlier deletion (07-scope-v1's
 * list of what this version refuses): at the preview of the later deletion, or at the
 * cancellation of the earlier one.
 */
const REFUSED: Readonly<Record<"preview" | "cancel", readonly string[]>> = {
  preview: ["ops_after_deletion", "executed_deletion_on_row"],
  cancel: ["ops_after_deletion", "executed_deletion_on_row"],
};

/**
 * Whether `e` is a refusal the property expects at `step`, as the kernel raises it: `internal`
 * with `reason: "not_implemented"` and a `kind` of `REFUSED[step]` (the service gives it callers as
 * `not_in_this_version`). Its kind, or undefined: any other error, a refusal of another kind
 * included, is not skipped.
 */
const refusedKind = (e: unknown, step: "preview" | "cancel"): string | undefined => {
  const x = e as { code?: unknown; detail?: { reason?: unknown; kind?: unknown } };
  return x.code === "internal" &&
    x.detail?.reason === "not_implemented" &&
    typeof x.detail.kind === "string" &&
    REFUSED[step].includes(x.detail.kind)
    ? x.detail.kind
    : undefined;
};

const seen = {
  samples: 0,
  deletions: 0,
  refused: 0,
  emptied: 0,
  switched: 0,
  keyChanged: 0,
  revoked: 0,
  cancelled: 0,
  cancelRefused: 0,
  executed: 0,
  moved: 0,
  /** `key` blocks looked at for a value without a source (`nothingLeft`). */
  keysLooked: 0,
  /** The kinds refused, at the preview and at a cancellation. */
  refusedKinds: [] as string[],
};
/** The derived tables' IDs (the slot's second and fourth tables). */
const dailyId = "t2";
const drinksDailyId = "t4";

/**
 * Every `key` block there, in the log and in an export, and every group's key in `partitions` says a
 * day or a course a write still says whose deletion, if any, is not carried out. A replay gives the
 * same store with a value left behind, so nothing else here sees one.
 */
async function nothingLeft(
  writes: readonly { table: string; says: readonly string[]; deleted: boolean; gone?: true }[],
) {
  const said = (table: string) =>
    new Set(writes.filter((w) => w.table === table && w.gone !== true).flatMap((w) => w.says));
  const sources = new Map([
    [dailyId, said("meals")],
    [drinksDailyId, said("drinks")],
  ]);
  const left: string[] = [];
  const look = (where: string, table: string, values: readonly string[]) => {
    for (const v of values) if (!sources.get(table)?.has(v)) left.push(`${where} ${table} ${v}`);
  };
  for (const x of await rows(
    `SELECT c.seq, t.body::jsonb ->> 'table' AS tbl, c.body FROM log_content c
     JOIN log_events e ON e.seq = c.seq AND e.type = 'write.derived'
     JOIN log_content t ON t.seq = c.seq AND t.path = 'target'
     WHERE c.path = 'key' AND c.body IS NOT NULL`,
  )) {
    seen.keysLooked++;
    look(`#${Number(x["seq"])}`, x["tbl"] as string, JSON.parse(x["body"] as string).values);
  }
  for (const x of await rows(
    "SELECT derived_table_id AS tbl, group_key FROM partitions WHERE group_key IS NOT NULL",
  ))
    look("partitions", x["tbl"] as string, JSON.parse(x["group_key"] as string));
  const lines: string[] = [];
  await s.store.read((tx) =>
    writeExport(tx, { exportedAt: "2026-11-10T07:00:00.000Z" } as never, async (l: string) => {
      lines.push(l);
    }),
  );
  for (const l of lines) {
    const { h, c } = JSON.parse(l) as Any;
    if (h?.type === "write.derived" && c?.key?.v !== undefined)
      look(`export #${h.seq}`, c.target.v.table, c.key.v.values);
  }
  expect(left).toEqual([]);
}

/**
 * Runs `plan`; for each deletion confirmed, the `key` blocks of derived writes it lists (their
 * seqs), checked against the reference.
 */
async function run(plan: readonly Step[]): Promise<number[][]> {
  const keysListedBy: number[][] = [];
  await s.reset();
  minute = 0;
  const dir = mkdtempSync(join(tmpdir(), "saveslot-delete-derived-prop-"));
  const anchor: AnchorStore = openFileAnchorStore(join(dir, "anchor.json"));
  try {
    await createTenant(s.store, ctx());
    await schemaDraft(s.store, ctx(), {
      document: {
        slot: "diet",
        base_version: null,
        timezone: "UTC",
        tables: [MEALS, dailyOf(RULES.all.sql, "date"), DRINKS, DRINKS_DAILY],
      },
    });
    const c = (await catalog(s.store, ctx(), { level: "schema", slot: "diet" })) as Any;
    expect(c.document.tables.find((t: Any) => t.name === "daily").id).toBe(dailyId);
    expect(c.document.tables.find((t: Any) => t.name === "drinks_daily").id).toBe(drinksDailyId);
    let ruleName: RuleName = "all";
    let rule: SimpleRule = RULES.all.rule;
    let sv = 1;
    let n = 0;
    /** Each write's operation, its table, its row and whether its source is deleted. */
    const writes: {
      op: number;
      table: string;
      row: string;
      ver: string;
      deleted: boolean;
      /** The days and courses it says, and whether a deletion of it was carried out. */
      says: readonly string[];
      gone?: true;
    }[] = [];
    /** Each row's version now and its table, and the rows revoked. */
    const verOf = new Map<string, string>();
    const tableOfRow = new Map<string, string>();
    const revoked = new Set<string>();
    /** The deletions confirmed and still pending, each with the writes it took away. */
    const pendingDeletions: { id: string; writes: (typeof writes)[number][] }[] = [];
    for (const st of plan) {
      if (st.kind === "cancel") {
        const d = pendingDeletions[st.pick % Math.max(pendingDeletions.length, 1)];
        if (d === undefined) continue;
        try {
          await resolve(s.store, ctx(), { id: d.id, decision: "cancel" } as never, { anchor });
        } catch (e) {
          // A cancellation this version refuses (a row written after the deletion, …): skipped.
          const kind = refusedKind(e, "cancel");
          if (kind !== undefined) {
            seen.cancelRefused++;
            seen.refusedKinds.push(`cancel:${kind}`);
            continue;
          }
          throw e;
        }
        pendingDeletions.splice(pendingDeletions.indexOf(d), 1);
        for (const w of d.writes) w.deleted = false;
        seen.cancelled++;
        // The derived table is the rule over the base rows again.
        expect(await derivedNow(rule.by)).toEqual(groupsOf(rule, await baseRows()));
        continue;
      }
      if (st.kind === "execute") {
        const d = pendingDeletions[st.pick % Math.max(pendingDeletions.length, 1)];
        if (d === undefined) continue;
        await executeDeletion(s.store, anchor, {
          tenant: TENANT,
          id: d.id,
          now: ctx().now,
        } as never);
        pendingDeletions.splice(pendingDeletions.indexOf(d), 1);
        for (const w of d.writes) w.gone = true;
        seen.executed++;
        expect(await derivedNow(rule.by)).toEqual(groupsOf(rule, await baseRows()));
      } else if (st.kind === "meal") {
        const r = (await write(s.store, ctx(), {
          sv,
          evidence: [{ kind: "user_message", text: `meal ${++n}` }],
          ops: [
            {
              intent: "insert",
              table: "meals",
              set: { date: DAYS[st.day], kcal: st.kcal, course: COURSES[st.course] },
            },
          ],
        })) as Any;
        writes.push({
          op: r.seq,
          table: "meals",
          row: r.ops[0].target.row,
          ver: r.ops[0].ver,
          deleted: false,
          says: [DAYS[st.day] as string, COURSES[st.course] as string],
        });
        verOf.set(r.ops[0].target.row, r.ops[0].ver);
        tableOfRow.set(r.ops[0].target.row, "meals");
      } else if (st.kind === "drink") {
        const r = (await write(s.store, ctx(), {
          sv,
          evidence: [{ kind: "user_message", text: `drink ${++n}` }],
          ops: [{ intent: "insert", table: "drinks", set: { date: DAYS[st.day], kcal: st.kcal } }],
        })) as Any;
        writes.push({
          op: r.seq,
          table: "drinks",
          row: r.ops[0].target.row,
          ver: r.ops[0].ver,
          deleted: false,
          says: [DAYS[st.day] as string],
        });
        verOf.set(r.ops[0].target.row, r.ops[0].ver);
        tableOfRow.set(r.ops[0].target.row, "drinks");
      } else if (st.kind === "revoke") {
        const live = [...verOf.keys()].filter((row) => !revoked.has(row));
        const row = live[st.pick % Math.max(live.length, 1)];
        if (row === undefined) continue;
        try {
          await write(s.store, ctx(), {
            sv,
            evidence: [{ kind: "user_message", text: `revoke ${++n}` }],
            ops: [{ intent: "revoke", table: tableOfRow.get(row), row, ver: verOf.get(row) }],
          });
          revoked.add(row);
          seen.revoked++;
        } catch (e) {
          // A row a deletion removed, or with an item pending: skipped as the operation refuses it.
          if ((e as Any).code === undefined) throw e;
        }
      } else if (st.kind === "correct" || st.kind === "move") {
        const live = writes.filter((w) => !w.deleted);
        const w = live[st.pick % Math.max(live.length, 1)];
        if (w === undefined) continue;
        let r: Any;
        const day = DAYS[st.kind === "move" ? st.day : 0] as string;
        const course = COURSES[st.kind === "move" ? st.course : 0] as string;
        const to =
          st.kind === "correct"
            ? { kcal: st.kcal }
            : w.table === "meals"
              ? { date: day, course }
              : { date: day };
        try {
          r = await write(s.store, ctx(), {
            sv,
            evidence: [{ kind: "user_message", text: `correction ${++n}` }],
            ops: [{ intent: "correct", table: w.table, row: w.row, set: to }],
          });
        } catch (e) {
          // A row revoked, or one a deletion removed: skipped as the operation refuses it.
          if ((e as Any).code === undefined) throw e;
          continue;
        }
        if (r.ops?.[0]?.ver !== undefined) {
          writes.push({
            op: r.seq,
            table: w.table,
            row: w.row,
            ver: r.ops[0].ver,
            deleted: false,
            says: st.kind === "move" ? Object.values(to as Record<string, string>) : [],
          });
          if (st.kind === "move") seen.moved++;
          verOf.set(w.row, r.ops[0].ver);
        }
      } else if (st.kind === "switch") {
        if (st.to === ruleName) continue;
        const next = RULES[st.to];
        const d = (await schemaDraft(s.store, ctx(), {
          document: {
            slot: "diet",
            base_version: sv,
            timezone: "UTC",
            tables: [dailyOf(next.sql, next.rule.by)],
          },
        })) as Any;
        if (d.outcome === "pending")
          await resolve(s.store, ctx(), {
            id: d.item.id,
            decision: "confirm",
            item_ver: d.item.item_ver,
          } as never);
        sv++;
        ruleName = st.to;
        rule = next.rule;
        seen.switched++;
        if (next.rule.by !== "date") seen.keyChanged++;
      } else {
        const live = writes.filter((w) => !w.deleted);
        if (live.length === 0) continue;
        const chosen = [
          ...new Set(st.picks.map((p) => live[p % live.length] as (typeof live)[number])),
        ];
        const sources = (await Promise.all(chosen.map((w) => sourceIdOfOp(w.op)))).filter(
          (x): x is string => x !== undefined,
        );
        if (sources.length === 0) continue;
        let p: Any;
        try {
          p = await previewDeletion(s.store, { sources });
        } catch (e) {
          // A deletion this version refuses (a row written after an earlier deletion, …): refused
          // at the preview, before anything is appended; skipped.
          const kind = refusedKind(e, "preview");
          if (kind !== undefined) {
            seen.refused++;
            seen.refusedKinds.push(`preview:${kind}`);
            continue;
          }
          throw e;
        }
        // What the reference works out from the log before the deletion.
        const before = await tail();
        const log = await derivedLog(before);
        const maps = mappingsOf(log.entries, log.removed);
        const holders = new Map<string, number>();
        for (const t of maps.values())
          for (const [partition, m] of t) holders.set(partition, m.holder);
        /** Each derived table's mappings: group key text → partition. */
        const partitionOfKey = (table: string) =>
          new Map([...(maps.get(table) ?? new Map())].map(([partition, m]) => [m.key, partition]));
        const groupsBefore = groupsOf(rule, await baseRows());
        const receipt = (await confirmDeletion(s.store, anchor, ctx(), {
          binding: p.binding as DeletionBinding,
          handle: "dc_test",
        })) as Any;
        const seq = receipt.seq as number;
        // The base writes earlier deletions took away, those cancelled since left out: a cancelled
        // deletion's writes are no longer marked deleted.
        const earlier = writes.filter((w) => w.deleted).map((w) => w.op);
        for (const w of chosen) w.deleted = true;
        pendingDeletions.push({ id: receipt.deletion.id as string, writes: chosen });
        seen.deletions++;
        const groupsAfter = groupsOf(rule, await baseRows());
        const drinkGroupsAfter = groupsOf(DRINKS_RULE, await drinkRows());
        const emptiedKeys = [...groupsBefore.keys()].filter((k) => !groupsAfter.has(k));
        seen.emptied += emptiedKeys.length;
        // Every group with a mapping and no rows after the deletion: emptied by it, or before it.
        const empty = [
          ...[...partitionOfKey(dailyId)].filter(([k]) => !groupsAfter.has(k)),
          ...[...partitionOfKey(drinksDailyId)].filter(([k]) => !drinkGroupsAfter.has(k)),
        ].map(([, partition]) => partition);
        const expected = derivedBlocksListed({
          writes: log.written,
          takenAway: await takenAwayBy(chosen.map((w) => w.op)),
          takenEarlier: await takenAwayBy(earlier),
          holders,
          empty,
          current: new Set([dailyId, drinksDailyId]),
        });
        const listed = (
          await rows(
            `SELECT p.seq, p.path FROM pending_blocks p JOIN log_events e ON e.seq = p.seq
             WHERE p.deletion_seq = $1 AND e.type = 'write.derived'`,
            [seq],
          )
        ).map((x) => `${Number(x["seq"])} ${x["path"]}`);
        expect(new Set(listed)).toEqual(expected);
        keysListedBy.push(
          listed
            .flatMap((x) => (x.endsWith(" key") ? [Number(x.split(" ")[0])] : []))
            .sort((a, b) => a - b),
        );
        // The derived tables are their rules over the base rows now.
        expect(await derivedNow(rule.by)).toEqual(groupsAfter);
        expect(await derivedNow("date", "drinks_daily")).toEqual(drinkGroupsAfter);
      }
      // The mappings are those the log's derived writes leave; each write has a `key` exactly
      // when the reference says one is due.
      const now = await derivedLog(await tail());
      const due = keysDue(now.entries);
      expect(new Map([...now.inLog].filter(([seq, k]) => due.get(seq) !== k))).toEqual(new Map());
      const expectedMaps = new Map(
        [...mappingsOf(now.entries, now.removed).values()].flatMap((t) =>
          [...t].map(([p, m]) => [p, m.key] as const),
        ),
      );
      const stored = new Map(
        (
          await rows("SELECT partition_id, group_key FROM partitions WHERE group_key IS NOT NULL")
        ).map((x) => [x["partition_id"] as string, x["group_key"] as string] as const),
      );
      expect(stored).toEqual(expectedMaps);
      await nothingLeft(writes);
    }
    seen.samples++;
    await scratch.reset();
    const r = await reconcileLog({ live: s.store, scratch: scratch.store });
    expect(r.mismatches).toEqual([]);
    return keysListedBy;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

beforeAll(async () => {
  s = await openReusable("saveslot-delete-derived-prop-");
  scratch = await openReusable("saveslot-delete-derived-prop-scratch-");
});
afterAll(async () => {
  await s?.close();
  await scratch?.close();
});

describe("what the property skips as refused in this version", () => {
  const refusal = (kind: string) =>
    Object.assign(new Error("not implemented"), {
      code: "internal",
      detail: { reason: "not_implemented", kind },
    });
  it("its own shape at each step; another kind, another code or reason, not", () => {
    expect(refusedKind(refusal("ops_after_deletion"), "preview")).toBe("ops_after_deletion");
    expect(refusedKind(refusal("ops_after_deletion"), "cancel")).toBe("ops_after_deletion");
    // A refusal the steps do not reach is thrown, not skipped: a new one is not swallowed.
    for (const kind of ["day_without_source", "items_restored", "cancellation_opens_item"]) {
      expect(refusedKind(refusal(kind), "preview")).toBeUndefined();
      expect(refusedKind(refusal(kind), "cancel")).toBeUndefined();
    }
    // The callers' code, or the kernel's code for another reason: not a refusal here.
    const asCalled = Object.assign(new Error("x"), {
      code: "not_in_this_version",
      detail: { reason: "not_implemented", kind: "ops_after_deletion" },
    });
    const inconsistent = Object.assign(new Error("x"), {
      code: "internal",
      detail: { reason: "inconsistent", kind: "ops_after_deletion" },
    });
    expect(refusedKind(asCalled, "preview")).toBeUndefined();
    expect(refusedKind(inconsistent, "preview")).toBeUndefined();
  });
});

describe("deletions on a table a derived table reads, against the reference evaluator", () => {
  it("lists the derived blocks the reference works out, leaves the rule's result and the mappings it gives", async () => {
    // Counterexamples, fixed. The switch leaves the first day with no row (1 kcal), so no mapping:
    // the reference once kept it, the switch having no derived write there.
    await run([
      { kind: "meal", day: 0, course: 0, kcal: 1 },
      { kind: "switch", to: "over100" },
      { kind: "correct", pick: 0, kcal: 1 },
    ]);
    // The same day has rows again under the new rule (corrected to 101), a new partition
    // registered; its insert's source deleted: before a mapping was required for a key to hold it,
    // the kernel's list missed a `key` block the reference lists.
    await run([
      { kind: "meal", day: 0, course: 0, kcal: 1 },
      { kind: "switch", to: "over100" },
      { kind: "correct", pick: 0, kcal: 101 },
      { kind: "correct", pick: 0, kcal: 101 },
      { kind: "delete", picks: [0] },
    ]);
    // The derived-table decision's §9 shapes, fixed. The group key changes (date to course), then a
    // source deleted: the switch's keys hold the mappings, the earlier ones are listed by reads.
    await run([
      { kind: "meal", day: 0, course: 0, kcal: 300 },
      { kind: "meal", day: 1, course: 1, kcal: 400 },
      { kind: "switch", to: "byCourse" },
      { kind: "delete", picks: [0] },
    ]);
    // A group emptied, back in the grace period (registered again), emptied again.
    await run([
      { kind: "meal", day: 0, course: 0, kcal: 300 },
      { kind: "delete", picks: [0] },
      { kind: "meal", day: 0, course: 0, kcal: 200 },
      { kind: "delete", picks: [0] },
    ]);
    // R7 of the #458 review: the holder's source deleted first (the group keeps the second meal),
    // the second meal's source next: the group empties and the holder's key is listed then.
    await run([
      { kind: "meal", day: 0, course: 0, kcal: 500 },
      { kind: "meal", day: 0, course: 0, kcal: 300 },
      { kind: "delete", picks: [0] },
      { kind: "delete", picks: [0] },
    ]);
    // #458's review, for the cancellation: alpha's source deleted, that deletion cancelled, the
    // group emptied by beta's: alpha's key is not listed (the cancelled deletion is not earlier).
    await run([
      { kind: "meal", day: 0, course: 0, kcal: 500 },
      { kind: "revoke", pick: 0 },
      { kind: "meal", day: 0, course: 0, kcal: 300 },
      { kind: "delete", picks: [0] },
      { kind: "cancel", pick: 0 },
      { kind: "delete", picks: [1] },
    ]);
    // A group emptied, back in the grace period with a key of its own, the deletion cancelled.
    await run([
      { kind: "meal", day: 0, course: 0, kcal: 300 },
      { kind: "delete", picks: [0] },
      { kind: "meal", day: 0, course: 0, kcal: 200 },
      { kind: "cancel", pick: 0 },
      { kind: "meal", day: 1, course: 0, kcal: 100 },
    ]);
    // A deletion cancelled, the group emptied by the next: the cancelled one's key not due again.
    await run([
      { kind: "meal", day: 0, course: 0, kcal: 300 },
      { kind: "delete", picks: [0] },
      { kind: "cancel", pick: 0 },
      { kind: "meal", day: 0, course: 1, kcal: 200 },
    ]);
    // #567 (seed 7777): A on the first, revoked, its source deleted; B and C on the third; B
    // revoked; C's source deleted. The third's group empties; its key is held by B's derived
    // write, written after the first deletion, whose read set holds A's taken contribution: the
    // reference lists it, as 09 §5.7 does.
    await run([
      { kind: "meal", day: 0, course: 0, kcal: 300 },
      { kind: "revoke", pick: 0 },
      { kind: "delete", picks: [0] },
      { kind: "meal", day: 2, course: 0, kcal: 400 },
      { kind: "meal", day: 2, course: 1, kcal: 200 },
      { kind: "revoke", pick: 0 },
      { kind: "delete", picks: [1] },
    ]);
    // The shapes 09 §5.7's three conditions add, fixed, against the reference. A group already
    // empty (its meal revoked) when the holder's own source is deleted: its key listed then.
    const [alreadyEmpty] = (
      await run([
        { kind: "meal", day: 0, course: 0, kcal: 500 },
        { kind: "revoke", pick: 0 },
        { kind: "delete", picks: [0] },
      ])
    ).slice(-1);
    expect(alreadyEmpty).toHaveLength(1);
    // A group the deletion's own derived writes fill again: over 100 only, two meals on the second
    // before the holder of the first; the holder corrected to 50 empties the first; deleting the
    // correction's source with one of the second's meals brings the first back over the line. Its
    // key is not listed (condition 1), though the holder's read set holds the second's meal; the
    // second keeps a row.
    expect(
      await run([
        { kind: "switch", to: "over100" },
        { kind: "meal", day: 1, course: 0, kcal: 400 },
        { kind: "meal", day: 1, course: 1, kcal: 300 },
        { kind: "meal", day: 0, course: 0, kcal: 500 },
        { kind: "correct", pick: 2, kcal: 50 },
        { kind: "delete", picks: [3, 0] },
      ]),
    ).toEqual([[]]);
    // Condition 2 on another table: the holder's source deleted first (the second meal keeps the
    // group), the second meal revoked, then one of two drinks on the same day deleted. The deletion
    // reaches the drinks' derived table (whose group keeps a row), the meals' group is empty and its
    // holder's read set holds a deletion, but it takes nothing from meals: no key is listed.
    expect(
      await run([
        { kind: "meal", day: 0, course: 0, kcal: 500 },
        { kind: "meal", day: 0, course: 0, kcal: 300 },
        { kind: "delete", picks: [0] },
        { kind: "revoke", pick: 1 },
        { kind: "drink", day: 0, kcal: 120 },
        { kind: "drink", day: 0, kcal: 80 },
        { kind: "delete", picks: [1] },
      ]),
    ).toEqual([[], []]);
    // Listed again after a cancellation: the group emptied by a revoke, the holder's source
    // deleted (its key listed), that deletion cancelled, the same source deleted again: the next
    // deletion meeting the three conditions lists the same key.
    const [listedFirst, listedAgain] = await run([
      { kind: "meal", day: 0, course: 0, kcal: 500 },
      { kind: "meal", day: 1, course: 0, kcal: 300 },
      { kind: "revoke", pick: 0 },
      { kind: "delete", picks: [0] },
      { kind: "cancel", pick: 0 },
      { kind: "delete", picks: [0] },
    ]);
    expect(listedFirst).toHaveLength(1);
    expect(listedAgain).toEqual(listedFirst);
    // #2137, both kinds, fixed. The first deletion, of another day's meal, lists the empty group's
    // key too; it is cancelled and the second carried out. Then, without an overlap: the holder's
    // source deleted while the group has rows, a switch registers it again, the last row deleted.
    await run([
      { kind: "meal", day: 0, course: 0, kcal: 500 },
      { kind: "meal", day: 1, course: 0, kcal: 300 },
      { kind: "move", pick: 1, day: 2, course: 0 },
      { kind: "delete", picks: [0] },
      { kind: "delete", picks: [0] },
      { kind: "cancel", pick: 0 },
      { kind: "execute", pick: 0 },
    ]);
    await run([
      { kind: "meal", day: 0, course: 0, kcal: 500 },
      { kind: "meal", day: 0, course: 1, kcal: 300 },
      { kind: "delete", picks: [0] },
      { kind: "execute", pick: 0 },
      { kind: "switch", to: "over100" },
      { kind: "delete", picks: [0] },
      { kind: "execute", pick: 0 },
    ]);
    // Seed 4's counterexample: a deletion cancelled, its row corrected twice, then deleted again.
    // The row was written after the earlier (cancelled) deletion: this version refuses the second
    // deletion at its preview (`ops_after_deletion`), and the property skips it, counted.
    const refusedBefore = seen.refusedKinds.length;
    await run([
      { kind: "meal", day: 0, course: 0, kcal: 1 },
      { kind: "delete", picks: [0] },
      { kind: "cancel", pick: 0 },
      { kind: "correct", pick: 0, kcal: 101 },
      { kind: "correct", pick: 0, kcal: 1 },
      { kind: "delete", picks: [0] },
    ]);
    expect(seen.refusedKinds.slice(refusedBefore)).toEqual(["preview:ops_after_deletion"]);
    await fc.assert(
      fc.asyncProperty(steps, async (plan) => {
        await run(plan);
      }),
      {
        numRuns: RUNS,
        ...(SEED !== undefined ? { seed: SEED } : {}),
        ...(process.env["PROP_PATH"] ? { path: process.env["PROP_PATH"], endOnFailure: true } : {}),
      },
    );
    // The generator is not degenerate as a whole: deletions are confirmed, groups emptied, a
    // switch reached. The shapes that matter are fixed cases in delete-derived.test.ts.
    expect(seen.deletions).toBeGreaterThan(RUNS / 2);
    expect(seen.emptied).toBeGreaterThan(0);
    expect(seen.switched).toBeGreaterThan(0);
    expect(seen.keyChanged).toBeGreaterThan(0);
    expect(seen.revoked).toBeGreaterThan(0);
    expect(seen.cancelled).toBeGreaterThan(0);
    expect(seen.executed).toBeGreaterThan(0);
    expect(seen.moved).toBeGreaterThan(0);
    expect(seen.keysLooked).toBeGreaterThan(RUNS);
  });
});
