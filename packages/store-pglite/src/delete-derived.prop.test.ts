// Privacy deletion on a table a derived table reads, against the reference evaluator (03-data-model/
// 03-deletion «由源数据派生出的内容», 09-event-format §5.7; reference's derived.ts). Random meals on
// three days, corrections of their energy, sometimes a switch to a rule keeping only meals over
// 100, and deletions of some of the sources, run through the operations on a real store. After each
// deletion:
//
// - the derived blocks it lists are those the reference works out from the log before it: the
//   holding `key` of each partition it empties, and the `checksum` (and a `key` no longer holding
//   its mapping) of each derived write whose read set holds a contribution it takes away;
// - the derived table is the rule over the base rows as they now are;
// - the mappings (`partitions`) are those the log's derived writes leave.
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
  previewDeletion,
  query,
  type ReadTx,
  readTail,
  reconcileLog,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import {
  type DerivedEntry,
  type DerivedWritten,
  derivedBlocksListed,
  groupsOf,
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
  ],
};
const dailyOf = (sql: string) => ({
  name: "daily",
  kind: "derived",
  description: "energy per day",
  rule: { sql, time_dependency: "bucketed" },
  fields: [
    { name: "date", description: "the day" },
    { name: "total", description: "energy that day" },
  ],
});
const ALL_MEALS = "SELECT date, sum(kcal) AS total FROM meals GROUP BY date";
const OVER_100 = "SELECT date, sum(kcal) AS total FROM meals WHERE kcal > 100 GROUP BY date";

type Step =
  | { readonly kind: "meal"; readonly day: number; readonly kcal: number }
  | { readonly kind: "correct"; readonly pick: number; readonly kcal: number }
  | { readonly kind: "switch" }
  | { readonly kind: "delete"; readonly picks: readonly number[] };

/** Half under the rule's line of 100 after a switch, half over: groups the new rule drops are met. */
const KCAL = fc.oneof(fc.integer({ min: 1, max: 100 }), fc.integer({ min: 101, max: 900 }));
const steps = fc.array(
  fc.oneof(
    {
      weight: 5,
      arbitrary: fc.record({
        kind: fc.constant("meal" as const),
        day: fc.nat(2),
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
    { weight: 1, arbitrary: fc.constant({ kind: "switch" as const }) },
    {
      weight: 3,
      arbitrary: fc.record({
        kind: fc.constant("delete" as const),
        picks: fc.array(fc.nat(), { minLength: 1, maxLength: 2 }),
      }),
    },
  ),
  { minLength: 3, maxLength: 12 },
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
  }));
/** The derived table: group key text → total. */
const derivedNow = async () =>
  new Map<string, string>(
    ((await query(s.store, ctx(), { table: "daily" } as never)) as Any).rows.map((r: Any) => [
      keyText([r.values.date]),
      String(r.values.total),
    ]),
  );

/** The log's derived writes up to `upTo` (inclusive), as the reference reads them. */
async function derivedLog(upTo: number) {
  const r = await rows(
    `SELECT e.seq, e.op, t.body AS target, k.body AS key, k.removed_by AS key_removed,
            (k.seq IS NOT NULL) AS has_key, (c.seq IS NOT NULL AND c.removed_by IS NULL) AS has_checksum
     FROM events e JOIN content t ON t.seq = e.seq AND t.path = 'target'
     LEFT JOIN content k ON k.seq = e.seq AND k.path = 'key'
     LEFT JOIN content c ON c.seq = e.seq AND c.path = 'checksum'
     WHERE e.type = 'write.derived' AND e.seq <= $1 ORDER BY e.seq`,
    [upTo],
  );
  // The switches: each gives up the derived table's mappings (its rule changed, or it was made).
  const entries: (DerivedEntry | SwitchEntry)[] = (
    await rows("SELECT seq FROM events WHERE type = 'schema.switched' AND seq <= $1", [upTo])
  ).map((x) => ({ seq: Number(x["seq"]), switched: [dailyId] }));
  const written: DerivedWritten[] = [];
  const keyOfSeq = new Map<number, string>();
  for (const x of r) {
    const t = JSON.parse(x["target"] as string);
    const seq = Number(x["seq"]);
    // A pending key block's body is there in `content` (only `READABLE_CONTENT` hides it).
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
  return { entries, written };
}

/** The `write.base` events of the operations whose sources are `opsDeleted`, with their table. */
const takenAwayBy = async (opsDeleted: readonly number[]) =>
  opsDeleted.length === 0
    ? []
    : (
        await rows(
          "SELECT seq, target_table FROM events WHERE type = 'write.base' AND op = ANY($1)",
          [opsDeleted],
        )
      ).map((x) => ({ table: x["target_table"] as string, seq: Number(x["seq"]) }));

const sourceIdOfOp = async (op: number) =>
  (
    await rows(
      "SELECT s.source_id FROM sources s JOIN events e ON e.seq = s.seq WHERE e.op = $1 OR e.seq = $1",
      [op],
    )
  )[0]?.["source_id"] as string | undefined;

const seen = { samples: 0, deletions: 0, refused: 0, emptied: 0, switched: 0 };
/** The derived table's ID (the slot's second table: `t2`). */
const dailyId = "t2";

async function run(plan: readonly Step[]): Promise<void> {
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
        tables: [MEALS, dailyOf(ALL_MEALS)],
      },
    });
    const c = (await catalog(s.store, ctx(), { level: "schema", slot: "diet" })) as Any;
    expect(c.document.tables.find((t: Any) => t.name === "daily").id).toBe(dailyId);
    let rule: SimpleRule = { by: "date", agg: "sum", of: "kcal" };
    let sv = 1;
    let n = 0;
    /** Each write's operation, its row and whether its source is deleted. */
    const writes: { op: number; row: string; ver: string; deleted: boolean }[] = [];
    for (const st of plan) {
      if (st.kind === "meal") {
        const r = (await write(s.store, ctx(), {
          sv,
          evidence: [{ kind: "user_message", text: `meal ${++n}` }],
          ops: [{ intent: "insert", table: "meals", set: { date: DAYS[st.day], kcal: st.kcal } }],
        })) as Any;
        writes.push({ op: r.seq, row: r.ops[0].target.row, ver: r.ops[0].ver, deleted: false });
      } else if (st.kind === "correct") {
        const live = writes.filter((w) => !w.deleted);
        const w = live[st.pick % Math.max(live.length, 1)];
        if (w === undefined) continue;
        const r = (await write(s.store, ctx(), {
          sv,
          evidence: [{ kind: "user_message", text: `correction ${++n}` }],
          ops: [{ intent: "correct", table: "meals", row: w.row, set: { kcal: st.kcal } }],
        })) as Any;
        if (r.ops?.[0]?.ver !== undefined)
          writes.push({ op: r.seq, row: w.row, ver: r.ops[0].ver, deleted: false });
      } else if (st.kind === "switch") {
        if (sv !== 1) continue;
        const d = (await schemaDraft(s.store, ctx(), {
          document: { slot: "diet", base_version: 1, timezone: "UTC", tables: [dailyOf(OVER_100)] },
        })) as Any;
        if (d.outcome === "pending")
          await resolve(s.store, ctx(), {
            id: d.item.id,
            decision: "confirm",
            item_ver: d.item.item_ver,
          } as never);
        sv = 2;
        rule = { ...rule, where: { field: "kcal", above: 100 } };
        seen.switched++;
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
          if ((e as Any).code === "not_in_this_version") {
            seen.refused++;
            continue;
          }
          throw e;
        }
        // What the reference works out from the log before the deletion.
        const before = await tail();
        const log = await derivedLog(before);
        const maps = mappingsOf(log.entries);
        const holders = new Map<string, number>();
        const partitionOfKey = new Map<string, string>();
        for (const t of maps.values())
          for (const [partition, m] of t) {
            holders.set(partition, m.holder);
            partitionOfKey.set(m.key, partition);
          }
        const groupsBefore = groupsOf(rule, await baseRows());
        const receipt = (await confirmDeletion(s.store, anchor, ctx(), {
          binding: p.binding as DeletionBinding,
          handle: "dc_test",
        })) as Any;
        const seq = receipt.seq as number;
        for (const w of chosen) w.deleted = true;
        seen.deletions++;
        const groupsAfter = groupsOf(rule, await baseRows());
        const emptiedKeys = [...groupsBefore.keys()].filter((k) => !groupsAfter.has(k));
        seen.emptied += emptiedKeys.length;
        const expected = derivedBlocksListed({
          writes: log.written,
          takenAway: await takenAwayBy(chosen.map((w) => w.op)),
          holders,
          emptied: emptiedKeys.flatMap((k) => partitionOfKey.get(k) ?? []),
        });
        const listed = (
          await rows(
            `SELECT p.seq, p.path FROM pending_blocks p JOIN events e ON e.seq = p.seq
             WHERE p.deletion_seq = $1 AND e.type = 'write.derived'`,
            [seq],
          )
        ).map((x) => `${Number(x["seq"])} ${x["path"]}`);
        expect(new Set(listed)).toEqual(expected);
        // The derived table is the rule over the base rows now.
        expect(await derivedNow()).toEqual(groupsAfter);
      }
      // The mappings are those the log's derived writes leave.
      const now = await derivedLog(await tail());
      const expectedMaps = new Map(
        [...mappingsOf(now.entries).values()].flatMap((t) =>
          [...t].map(([p, m]) => [p, m.key] as const),
        ),
      );
      const stored = new Map(
        (
          await rows("SELECT partition_id, group_key FROM partitions WHERE group_key IS NOT NULL")
        ).map((x) => [x["partition_id"] as string, x["group_key"] as string] as const),
      );
      expect(stored).toEqual(expectedMaps);
    }
    seen.samples++;
    await scratch.reset();
    const r = await reconcileLog({ live: s.store, scratch: scratch.store });
    expect(r.mismatches).toEqual([]);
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

describe("deletions on a table a derived table reads, against the reference evaluator", () => {
  it("lists the derived blocks the reference works out, leaves the rule's result and the mappings it gives", async () => {
    // Counterexamples, fixed. The switch leaves the first day with no row (1 kcal), so no mapping:
    // the reference once kept it, the switch having no derived write there.
    await run([
      { kind: "meal", day: 0, kcal: 1 },
      { kind: "switch" },
      { kind: "correct", pick: 0, kcal: 1 },
    ]);
    // The same day has rows again under the new rule (corrected to 101), a new partition
    // registered; its insert's source deleted: before a mapping was required for a key to hold it,
    // the kernel's list missed a `key` block the reference lists.
    await run([
      { kind: "meal", day: 0, kcal: 1 },
      { kind: "switch" },
      { kind: "correct", pick: 0, kcal: 101 },
      { kind: "correct", pick: 0, kcal: 101 },
      { kind: "delete", picks: [0] },
    ]);
    await fc.assert(
      fc.asyncProperty(steps, (plan) => run(plan)),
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
  });
});
