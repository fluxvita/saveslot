// Privacy deletion on a base table a derived table reads (03-data-model/03-deletion «How the result lands in the log»,
// «Content derived from source data»; 09-event-format §4.4, §5.7): the confirmation appends a derived write for
// every partition an affected row falls in before or after, its result changed or not; it lists the
// `key` block holding the mapping of a group with no rows after it (emptied by it, or empty before
// it) when it takes from a table the holder reads and the holder's read set holds a contribution
// deleted, a `key` no longer holding its mapping on the last two alone, and every `checksum` whose
// read set holds a contribution it deletes. The derived table is then what replaying the log gives. Fictional data.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  appendImportEvent,
  confirmDeletion,
  createOpsContext,
  createTenant,
  type DeletionBinding,
  importIntoStaging,
  pending,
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
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { bodyOf } from "./testing/export-file.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"4".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;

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
const DAILY = {
  name: "daily",
  kind: "derived",
  description: "energy per day",
  rule: {
    sql: "SELECT date, sum(kcal) AS total FROM meals GROUP BY date",
    time_dependency: "bucketed",
  },
  fields: [
    { name: "date", description: "the day" },
    { name: "total", description: "energy that day" },
  ],
};

let s: ReusableStore;
let scratch: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let minute = 0;
const now = () => `2026-11-10T08:${String(++minute % 60).padStart(2, "0")}:00.000Z`;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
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
const meal = (date: string, kcal: number, said: string): Promise<Any> =>
  write(s.store, ctx(), {
    sv: 1,
    evidence: [{ kind: "user_message", text: said }],
    ops: [{ intent: "insert", table: "meals", set: { date, kcal } }],
  });
const sourceId = (text: string) =>
  s.store.read(async (tx: ReadTx) => {
    const r = await tx.query<{ source_id: string }>(
      `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
       WHERE c.path = 'text' AND c.body LIKE $1`,
      [`%${text}%`],
    );
    return r.rows[0]?.source_id as string;
  });
const daily = async () =>
  ((await query(s.store, ctx(), { table: "daily" } as never)) as Any).rows
    .map((r: Any) => [r.values.date, r.values.total])
    .sort();
const tail = () => s.store.read(async (tx) => ((await readTail(tx))?.seq ?? 0) as number);
const replaysTheSame = async () => {
  await scratch.reset();
  const r = await reconcileLog({ live: s.store, scratch: scratch.store });
  expect(r.mismatches).toEqual([]);
};
/** Previews the deletion of the sources said as `texts`, and confirms it. */
async function deleteSaid(...texts: string[]): Promise<Any> {
  const sources = await Promise.all(texts.map(sourceId));
  const p = (await previewDeletion(s.store, { sources })) as Any;
  expect(p.binding).toBeDefined();
  return {
    preview: p.preview,
    receipt: await confirmDeletion(s.store, anchor, ctx(), {
      binding: p.binding as DeletionBinding,
      handle: "dc_test",
    }),
  };
}
/** The derived writes of operation `op`: partition, emptied, whether it has a key, a checksum. */
const derivedOf = (op: number) =>
  s.store.read(async (tx) => {
    const r = await tx.query<{ seq: unknown; target: string; key: unknown; checksum: unknown }>(
      `SELECT e.seq, t.body AS target,
              (SELECT 1 FROM log_content k WHERE k.seq = e.seq AND k.path = 'key') AS key,
              (SELECT 1 FROM log_content k WHERE k.seq = e.seq AND k.path = 'checksum') AS checksum
       FROM log_events e JOIN log_content t ON t.seq = e.seq AND t.path = 'target'
       WHERE e.op = $1 AND e.type = 'write.derived' ORDER BY e.seq`,
      [op],
    );
    return r.rows.map((x) => {
      const t = JSON.parse(x.target);
      return {
        partition: t.partition,
        emptied: t.emptied,
        key: x.key !== null,
        checksum: x.checksum !== null,
      };
    });
  });

const rows = async (q: string, params: unknown[] = []) =>
  (await s.store.read((tx) => tx.query(q, params as never))).rows as Record<string, unknown>[];
/** The blocks deletion `seq` lists that are derived writes' (`key`, `checksum`), pending. */
const derivedListed = async (seq: number) =>
  (
    await rows(
      `SELECT p.seq, p.path FROM pending_blocks p JOIN log_events e ON e.seq = p.seq
       WHERE p.deletion_seq = $1 AND e.type = 'write.derived' ORDER BY p.seq, p.path`,
      [seq],
    )
  ).map((x) => [Number(x["seq"]), x["path"]]);
/** The `write.derived` events of a partition, with which blocks each has. */
const writesOf = async (partition: string) =>
  (
    await rows(
      `SELECT e.seq,
              EXISTS (SELECT 1 FROM log_content k WHERE k.seq = e.seq AND k.path = 'key') AS key,
              EXISTS (SELECT 1 FROM log_content k WHERE k.seq = e.seq AND k.path = 'checksum') AS checksum
       FROM log_events e JOIN log_content t ON t.seq = e.seq AND t.path = 'target'
       WHERE e.type = 'write.derived' AND t.body LIKE $1 ORDER BY e.seq`,
      [`%"partition":"${partition}"%`],
    )
  ).map((x) => ({
    seq: Number(x["seq"]),
    key: x["key"] === true,
    checksum: x["checksum"] === true,
  }));
const partitionOf = async (date: string) =>
  (
    await rows("SELECT partition_id FROM partitions WHERE group_key = $1", [JSON.stringify([date])])
  )[0]?.["partition_id"] as string | undefined;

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
const TRIPS = {
  name: "trips",
  kind: "base",
  description: "one row per trip",
  time: { type: "event", field: "day" },
  fields: [
    { name: "day", type: "date", required: true, description: "the day" },
    { name: "km", type: "integer", required: true, description: "how far" },
    { name: "who", type: "text", description: "with whom" },
  ],
};
const TRIPS_BY_WHO = {
  name: "trips_by_who",
  kind: "derived",
  description: "distance per companion",
  rule: { sql: "SELECT who, sum(km) AS total FROM trips GROUP BY who", time_dependency: "none" },
  fields: [
    { name: "who", description: "with whom" },
    { name: "total", description: "distance with them" },
  ],
};
/** A draft of `tables` (and `extra`, such as `drop_tables`) on version `base`, confirmed. */
const switchTo = async (tables: unknown[], base: number, extra: Record<string, unknown> = {}) => {
  const d = (await schemaDraft(s.store, ctx(), {
    document: { slot: "diet", base_version: base, timezone: "UTC", tables, ...extra },
  })) as Any;
  if (d.outcome === "pending")
    await resolve(s.store, ctx(), {
      id: d.item.id,
      decision: "confirm",
      item_ver: d.item.item_ver,
    } as never);
  return d;
};

beforeAll(async () => {
  s = await openReusable("saveslot-delete-derived-");
  scratch = await openReusable("saveslot-delete-derived-scratch-");
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  dir = mkdtempSync(join(tmpdir(), "saveslot-delete-derived-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: { slot: "diet", base_version: null, timezone: "UTC", tables: [MEALS, DAILY] },
  });
}, T);
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("a deletion on a table a derived table reads", () => {
  it(
    "a group with other rows: its total recomputed, a derived write for it; replayed the same",
    async () => {
      await meal("2026-11-01", 500, "breakfast 500 on the first");
      await meal("2026-11-01", 700, "lunch 700 on the first");
      await meal("2026-11-02", 300, "snack 300 on the second");
      expect(await daily()).toEqual([
        ["2026-11-01", "1200"],
        ["2026-11-02", "300"],
      ]);
      const { receipt } = await deleteSaid("lunch 700");
      expect(await daily()).toEqual([
        ["2026-11-01", "500"],
        ["2026-11-02", "300"],
      ]);
      const op = (receipt as Any).seq as number;
      expect(await derivedOf(op)).toEqual([
        { partition: expect.stringMatching(/^p_/), emptied: false, key: false, checksum: true },
      ]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "a group's only row: the group emptied, its row gone; replayed the same",
    async () => {
      await meal("2026-11-01", 500, "breakfast 500 on the first");
      await meal("2026-11-02", 300, "snack 300 on the second");
      const before = await tail();
      const { receipt } = await deleteSaid("snack 300");
      expect(await daily()).toEqual([["2026-11-01", "500"]]);
      const op = (receipt as Any).seq as number;
      expect(op).toBe(before + 1);
      expect(await derivedOf(op)).toEqual([
        { partition: expect.stringMatching(/^p_/), emptied: true, key: false, checksum: false },
      ]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "lists every checksum its deleted contribution reaches, and the key of the group it empties, pending",
    async () => {
      await meal("2026-11-01", 500, "breakfast 500 on the first");
      await meal("2026-11-02", 300, "snack 300 on the second");
      // A later write on another group: its derived write read the table after the snack.
      await meal("2026-11-01", 200, "tea 200 on the first");
      const second = (await partitionOf("2026-11-02")) as string;
      const first = (await partitionOf("2026-11-01")) as string;
      const [snackWrite] = await writesOf(second);
      const firstWrites = await writesOf(first);
      const { receipt } = await deleteSaid("snack 300");
      const seq = (receipt as Any).seq as number;
      // The snack's group emptied: its holding key; every checksum read at or after the snack.
      expect(await derivedListed(seq)).toEqual(
        [
          [snackWrite?.seq, "checksum"],
          [snackWrite?.seq, "key"],
          // The tea's derived write read the snack's table after it: its checksum; its key is
          // the first group's, holding its mapping, and not listed.
          ...firstWrites
            .filter((x) => x.seq > (snackWrite?.seq ?? 0))
            .map((x) => [x.seq, "checksum"]),
        ].sort((a, b) => Number(a[0]) - Number(b[0]) || String(a[1]).localeCompare(String(b[1]))),
      );
      // The breakfast's derived write read before the snack: not listed.
      expect((await derivedListed(seq)).some(([x]) => x === firstWrites[0]?.seq)).toBe(false);
      await replaysTheSame();
    },
    T,
  );

  it(
    "a group it emptied has rows again in the grace period: the same partition, registered again with a key",
    async () => {
      await meal("2026-11-01", 500, "breakfast 500 on the first");
      await meal("2026-11-02", 300, "snack 300 on the second");
      const second = (await partitionOf("2026-11-02")) as string;
      await deleteSaid("snack 300");
      expect(await daily()).toEqual([["2026-11-01", "500"]]);
      await meal("2026-11-02", 250, "fruit 250 on the second");
      expect(await daily()).toEqual([
        ["2026-11-01", "500"],
        ["2026-11-02", "250"],
      ]);
      expect(await partitionOf("2026-11-02")).toBe(second);
      const writes = await writesOf(second);
      expect(writes.at(-1)).toMatchObject({ key: true, checksum: true });
      await replaysTheSame();
    },
    T,
  );

  it(
    "the rule changed and switched, then a source deleted: the switch's keys hold the mappings, the rows of the new table derived from it cleared",
    async () => {
      await meal("2026-11-01", 500, "breakfast 500 on the first");
      await meal("2026-11-01", 50, "mint 50 on the first");
      await meal("2026-11-02", 300, "snack 300 on the second");
      const first = (await partitionOf("2026-11-01")) as string;
      const [before] = await writesOf(first);
      // Only meals over 100 kcal from now on.
      const d = (await schemaDraft(s.store, ctx(), {
        document: {
          slot: "diet",
          base_version: 1,
          timezone: "UTC",
          tables: [
            {
              ...DAILY,
              rule: {
                sql: "SELECT date, sum(kcal) AS total FROM meals WHERE kcal > 100 GROUP BY date",
                time_dependency: "bucketed",
              },
            },
          ],
        },
      })) as Any;
      if (d.outcome === "pending")
        await resolve(s.store, ctx(), {
          id: d.item.id,
          decision: "confirm",
          item_ver: d.item.item_ver,
        } as never);
      expect(await daily()).toEqual([
        ["2026-11-01", "500"],
        ["2026-11-02", "300"],
      ]);
      const switched = (await writesOf(first)).at(-1);
      expect(switched).toMatchObject({ key: true });
      const { receipt } = await deleteSaid("breakfast 500");
      const seq = (receipt as Any).seq as number;
      // The new physical table's row for the first was the breakfast's alone (the mint is under
      // 100): gone.
      expect(await daily()).toEqual([["2026-11-02", "300"]]);
      const listed = await derivedListed(seq);
      // The key before the switch no longer holds the mapping: listed with its checksum. The
      // switch's key holds it, and the group is emptied: listed too.
      expect(listed).toContainEqual([before?.seq, "key"]);
      expect(listed).toContainEqual([before?.seq, "checksum"]);
      expect(listed).toContainEqual([switched?.seq, "key"]);
      expect(listed).toContainEqual([switched?.seq, "checksum"]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "a group the new rule has no rows for has no mapping after the switch: its key before it is listed with its checksum",
    async () => {
      await meal("2026-11-01", 500, "breakfast 500 on the first");
      await meal("2026-11-03", 50, "mint 50 on the third");
      const third = (await partitionOf("2026-11-03")) as string;
      const [before] = await writesOf(third);
      const d = (await schemaDraft(s.store, ctx(), {
        document: {
          slot: "diet",
          base_version: 1,
          timezone: "UTC",
          tables: [
            {
              ...DAILY,
              rule: {
                sql: "SELECT date, sum(kcal) AS total FROM meals WHERE kcal > 100 GROUP BY date",
                time_dependency: "bucketed",
              },
            },
          ],
        },
      })) as Any;
      if (d.outcome === "pending")
        await resolve(s.store, ctx(), {
          id: d.item.id,
          decision: "confirm",
          item_ver: d.item.item_ver,
        } as never);
      // The third has no row under the new rule: no mapping since the switch.
      expect(await daily()).toEqual([["2026-11-01", "500"]]);
      expect(await partitionOf("2026-11-03")).toBeUndefined();
      const { receipt } = await deleteSaid("mint 50");
      const listed = await derivedListed((receipt as Any).seq as number);
      // Its key no longer holds a mapping (a switch superseded it): listed, with its checksum.
      expect(listed).toContainEqual([before?.seq, "key"]);
      expect(listed).toContainEqual([before?.seq, "checksum"]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "a preview with derived tables leaves nothing behind; the next write's seq follows on",
    async () => {
      await meal("2026-11-01", 500, "breakfast 500 on the first");
      await meal("2026-11-02", 300, "snack 300 on the second");
      const snapshot = async () => ({
        tail: await tail(),
        counts: await rows(
          `SELECT (SELECT count(*) FROM log_events) AS events, (SELECT count(*) FROM log_content) AS content,
                  (SELECT count(*) FROM partitions) AS partitions,
                  (SELECT count(*) FROM derived_reads) AS derived_reads,
                  (SELECT count(*) FROM pending_items) AS items,
                  (SELECT count(*) FROM pending_blocks) AS pending_blocks,
                  (SELECT count(*) FROM read_log) AS read_log`,
        ),
        daily: await daily(),
        partitions: await rows("SELECT * FROM partitions ORDER BY partition_id"),
        registry: (await anchor.read(TENANT as never)).deletions,
      });
      const was = await snapshot();
      const sources = [await sourceId("snack 300")];
      const p1 = (await previewDeletion(s.store, { sources })) as Any;
      const p2 = (await previewDeletion(s.store, { sources })) as Any;
      expect(p1.preview.totals).toEqual({ sources: 1, rows: 1, derived: 1 });
      expect(p2.preview.totals).toEqual(p1.preview.totals);
      expect(p2.binding.hash).toBe(p1.binding.hash);
      // daily() reads, which a read log records: compared before reading again.
      const now = await snapshot();
      expect({ ...now, counts: undefined, daily: undefined }).toEqual({
        ...was,
        counts: undefined,
        daily: undefined,
      });
      expect(now.daily).toEqual(was.daily);
      const [a, b] = [was.counts[0] as Any, now.counts[0] as Any];
      expect({ ...b, read_log: undefined }).toEqual({ ...a, read_log: undefined });
      const next = (await meal("2026-11-03", 100, "tea 100 on the third")) as Any;
      expect(next.seq).toBe(was.tail + 1);
    },
    T,
  );

  it(
    "a derived result changed since the preview, by a row it does not affect: preview_outdated",
    async () => {
      await meal("2026-11-01", 500, "breakfast 500 on the first");
      await meal("2026-11-01", 700, "lunch 700 on the first");
      const p = (await previewDeletion(s.store, { sources: [await sourceId("lunch 700")] })) as Any;
      await meal("2026-11-01", 100, "tea 100 on the first");
      const e = await confirmDeletion(s.store, anchor, ctx(), {
        binding: p.binding as DeletionBinding,
        handle: "dc_test",
      }).catch((x: unknown) => x);
      expect((e as Any).code).toBe("preview_outdated");
    },
    T,
  );

  it(
    "a group with no partition yet, beside others: previewed again with nothing written, the preview is the same, and the confirmation goes through",
    async () => {
      // The new partition's ID is drawn at random in each trial: where it falls among the others'
      // is not to count (one in nine that two previews agree, if it does).
      await switchTo([TRIPS, TRIPS_BY_WHO], 1);
      const said = (op: Record<string, unknown>[], text: string): Promise<Any> =>
        write(s.store, ctx(), {
          sv: 2,
          evidence: [{ kind: "user_message", text }],
          ops: op.map((o) => ({ table: "trips", ...o })),
        } as never);
      const r = await said(
        Array.from({ length: 8 }, (_, i) => ({
          intent: "insert",
          set: { day: "2026-11-01", km: i, who: `friend ${i}` },
        })),
        "eight trips with friends",
      );
      const { target, ver } = r.ops[0];
      await said(
        [{ intent: "correct", row: target.row, ver, set: { day: "2026-11-02", km: 40 } }],
        "the first was 40 on the second",
      );
      // Its day and distance stay, its `who` goes: the group of no one, which is new.
      const sources = [await sourceId("eight trips")];
      const hashes = new Set<string>();
      let p: Any;
      for (let i = 0; i < 12; i++) {
        p = await previewDeletion(s.store, { sources });
        hashes.add(p.binding.hash);
      }
      expect(hashes.size).toBe(1);
      const receipt = (await confirmDeletion(s.store, anchor, ctx(), {
        binding: p.binding as DeletionBinding,
        handle: "dc_test",
      })) as Any;
      const now = (await query(s.store, ctx(), { table: "trips_by_who" } as never)) as Any;
      expect(now.rows.map((x: Any) => x.values)).toEqual([{ who: null, total: "40" }]);
      // Nine partitions written: eight emptied, one new.
      const written = await derivedOf(receipt.seq);
      expect(written.map((x) => x.emptied).sort()).toEqual([false, ...Array(8).fill(true)]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "the derived table dropped since: the blocks of its writes that read the deleted content are listed, its key with them",
    async () => {
      // Decided from the log's derived reads, not the current version (which no longer has it);
      // its partitions are registered by nothing again, so a key holding a mapping is listed too.
      await meal("2026-11-01", 500, "breakfast 500 on the first");
      await meal("2026-11-09", 700, "lunch 700 on the ninth");
      const [w] = await writesOf((await partitionOf("2026-11-09")) as string);
      await switchTo([], 1, { drop_tables: ["daily"] });
      const { receipt } = await deleteSaid("lunch 700");
      const listed = await derivedListed((receipt as Any).seq as number);
      expect(listed).toContainEqual([w?.seq, "key"]);
      expect(listed).toContainEqual([w?.seq, "checksum"]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "the rule changed to read another table: the blocks its earlier writes on the deleted content's table are listed",
    async () => {
      await switchTo([MEALS, DRINKS, DAILY], 1);
      await meal("2026-11-09", 700, "lunch 700 on the ninth");
      const [w] = await writesOf((await partitionOf("2026-11-09")) as string);
      await switchTo(
        [
          MEALS,
          DRINKS,
          {
            ...DAILY,
            rule: {
              sql: "SELECT date, sum(kcal) AS total FROM drinks GROUP BY date",
              time_dependency: "bucketed",
            },
          },
        ],
        2,
      );
      const { receipt } = await deleteSaid("lunch 700");
      const listed = await derivedListed((receipt as Any).seq as number);
      expect(listed).toContainEqual([w?.seq, "key"]);
      expect(listed).toContainEqual([w?.seq, "checksum"]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "the rule changed and switched: the earlier physical derived table, read by nothing, is emptied by the confirmation",
    async () => {
      await meal("2026-11-01", 500, "breakfast 500 on the first");
      await meal("2026-11-01", 700, "lunch 700 on the first");
      await switchTo(
        [
          MEALS,
          {
            ...DAILY,
            rule: {
              sql: "SELECT date, sum(kcal) * 2 AS total FROM meals GROUP BY date",
              time_dependency: "bucketed",
            },
          },
        ],
        1,
      );
      expect(JSON.stringify(await rows('SELECT * FROM "d_t2_v1"'))).toContain("1200");
      await deleteSaid("lunch 700");
      expect(await rows('SELECT * FROM "d_t2_v1"')).toEqual([]);
      expect(await daily()).toEqual([["2026-11-01", "1000"]]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "a group emptied whose holding key was registered from rows the deletion leaves: that key not listed",
    async () => {
      // 03-deletion «Content derived from source data»: cleared when the holding write's sources are deleted and
      // the group empties. Alpha registered the group, was revoked; beta filled it again (no key);
      // beta's source deleted: the group empties, but alpha's key rests on nothing deleted.
      const a = (await meal("2026-11-05", 500, "alpha 500 on the fifth")) as Any;
      const fifth = (await partitionOf("2026-11-05")) as string;
      const [holder] = await writesOf(fifth);
      await write(s.store, ctx(), {
        sv: 1,
        evidence: [{ kind: "user_message", text: "drop alpha" }],
        ops: [{ intent: "revoke", table: "meals", row: a.ops[0].target.row, ver: a.ops[0].ver }],
      });
      await meal("2026-11-05", 300, "beta 300 on the fifth");
      const { receipt } = await deleteSaid("beta 300");
      const listed = await derivedListed((receipt as Any).seq as number);
      expect(listed).not.toContainEqual([holder?.seq, "key"]);
      await replaysTheSame();
    },
    T,
  );
  it(
    "a group emptied by a later deletion, its holder's source deleted by an earlier one: the key listed then",
    async () => {
      // 03-deletion «Content derived from source data»: the holder's source deleted and the group emptied by a
      // deletion, not both by the same one. Alpha registered the group; beta joined it; alpha's
      // source deleted (the group keeps beta: the checksum listed, the key kept); beta's source
      // deleted: the group empties, and alpha's key rests on a source deleted.
      await meal("2026-11-07", 500, "secret alpha 500 on the seventh");
      const seventh = (await partitionOf("2026-11-07")) as string;
      const [holder] = await writesOf(seventh);
      await meal("2026-11-07", 300, "beta 300 on the seventh");
      const first = await deleteSaid("secret alpha 500");
      const firstListed = await derivedListed((first.receipt as Any).seq as number);
      expect(firstListed).toContainEqual([holder?.seq, "checksum"]);
      expect(firstListed).not.toContainEqual([holder?.seq, "key"]);
      const second = await deleteSaid("beta 300 on the seventh");
      expect(await derivedListed((second.receipt as Any).seq as number)).toContainEqual([
        holder?.seq,
        "key",
      ]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "SUM changed to AVG, the groups the same: a group the deletion empties lists the switch's holding key and the earlier key, each with its checksum",
    async () => {
      // The derived-table decision §3, last point: the new block holds the mapping and is listed as
      // the group empties; the old one, superseded, is listed by its reads: the key value is left in
      // neither.
      await meal("2026-11-01", 500, "breakfast 500 on the first");
      await meal("2026-11-02", 300, "snack 300 on the second");
      const second = (await partitionOf("2026-11-02")) as string;
      const [before] = await writesOf(second);
      await switchTo(
        [
          MEALS,
          {
            ...DAILY,
            rule: {
              sql: "SELECT date, avg(kcal) AS total FROM meals GROUP BY date",
              time_dependency: "bucketed",
            },
          },
        ],
        1,
      );
      const after = (await writesOf(second)).at(-1);
      expect(after).toMatchObject({ key: true });
      const { receipt } = await deleteSaid("snack 300");
      const listed = await derivedListed((receipt as Any).seq as number);
      for (const w of [before, after]) {
        expect(listed).toContainEqual([w?.seq, "key"]);
        expect(listed).toContainEqual([w?.seq, "checksum"]);
      }
      await replaysTheSame();
    },
    T,
  );
  it(
    "a group emptied by a deletion: its holding key listed when an earlier deletion took a contribution the holder read, the holder written after that deletion",
    async () => {
      const revoke = (m: Any) =>
        write(s.store, ctx(), {
          sv: 1,
          evidence: [{ kind: "user_message", text: "not eaten" }],
          ops: [{ intent: "revoke", table: "meals", row: m.ops[0].target.row, ver: m.ops[0].ver }],
        } as never);
      // A on the first, revoked, its source deleted: A's contribution taken away, the deletion
      // still pending.
      const a = await meal("2026-11-01", 101, "A 101 on the first");
      await revoke(a);
      await deleteSaid("A 101 on the first");
      // B and C on the third, after it: B's derived write registers the group, and its read set,
      // on meals up to its read position, holds A's contribution (judged by table, not by group).
      const b = await meal("2026-11-03", 1, "B 1 on the third");
      await meal("2026-11-03", 1, "C 1 on the third");
      const third = (await partitionOf("2026-11-03")) as string;
      const holder = (await writesOf(third)).find((x) => x.key)?.seq;
      expect(holder).toBeDefined();
      // The key it holds is registered by B's own write (the derived write of B's operation), and
      // B is revoked, not deleted: the value of the key is kept content, as it is whenever the
      // holder was written after the earlier deletion.
      const [opOfHolder] = await rows("SELECT op FROM log_events WHERE seq = $1", [holder]);
      expect(Number(opOfHolder?.["op"])).toBe(Number(b.seq));
      await revoke(b);
      // C's source deleted: the group is emptied by the deletion, and its holder's read set holds
      // a contribution an earlier deletion not withdrawn took away: its key is listed
      // (03-deletion «Content derived from source data»; 09 §5.7).
      const { receipt } = await deleteSaid("C 1 on the third");
      expect(await daily()).toEqual([]);
      expect(await derivedListed((receipt as Any).seq as number)).toContainEqual([holder, "key"]);
      await replaysTheSame();
    },
    T,
  );
});

describe("a preview after an import, its derived side worked out by a trial (rolled back)", () => {
  it(
    "appended as the user who imported, not the source's user, whom the import disabled",
    async () => {
      const importer = `u_${"7".repeat(26)}`;
      await meal("2026-11-01", 500, "lunch was five hundred");
      const lines: string[] = [];
      await s.store.read((tx) =>
        writeExport(
          tx,
          { exportedAt: now() as never, includePendingDeletion: false },
          async (l) => {
            lines.push(l.replace(/\n$/, ""));
          },
        ),
      );
      await scratch.reset();
      const staging = scratch.store;
      const staged = await importIntoStaging({ staging, body: bodyOf(lines, 999) });
      await appendImportEvent(staging, {
        user: importer as never,
        tenant: `tn_${"8".repeat(26)}` as never,
        manifest: staged.manifest,
        placeholders: staged.placeholders,
        now: now() as never,
      });
      const users = await staging.read((tx) =>
        tx.query("SELECT id, state FROM principals WHERE kind = 'user' ORDER BY registered_seq"),
      );
      expect(users.rows).toEqual([
        { id: USER, state: "disabled" },
        { id: importer, state: "active" },
      ]);
      // The principals the preview's transaction appends events as.
      const appendedAs = new Set<unknown>();
      const watched = new Proxy(staging, {
        get(target, prop) {
          const v = Reflect.get(target, prop, target);
          if (prop !== "write") return typeof v === "function" ? v.bind(target) : v;
          return (f: (tx: Any) => Promise<unknown>) =>
            target.write((tx) =>
              f(
                new Proxy(tx, {
                  get(t, k) {
                    const m = Reflect.get(t, k, t);
                    if (k !== "query") return typeof m === "function" ? m.bind(t) : m;
                    return (q: string, params?: unknown[]) => {
                      if (q.includes("INSERT INTO log_events"))
                        for (const u of [USER, importer])
                          if (JSON.stringify(params).includes(u)) appendedAs.add(u);
                      return t.query(q, params as never);
                    };
                  },
                }),
              ),
            );
        },
      });
      const p = (await previewDeletion(watched, {
        sources: [await sourceId("five hundred")],
      })) as Any;
      expect(p.binding).toBeDefined();
      expect([...appendedAs]).toEqual([importer]);
    },
    T,
  );
});

describe("a group already empty when the holder's source is deleted (09 §5.7: three conditions)", () => {
  /** Revokes the row meal receipt `r` wrote. */
  const revoke = (r: Any) =>
    write(s.store, ctx(), {
      sv: 1,
      evidence: [{ kind: "user_message", text: `drop ${r.seq}` }],
      ops: [{ intent: "revoke", table: "meals", row: r.ops[0].target.row, ver: r.ops[0].ver }],
    });
  /** The `key` blocks deletions not withdrawn list now. */
  const keysPending = async () =>
    (await rows("SELECT DISTINCT seq FROM pending_blocks WHERE path = 'key' ORDER BY seq")).map(
      (x) => Number(x["seq"]),
    );

  it(
    "emptied by a revoke: deleting the holder's source lists its key",
    async () => {
      await meal("2026-11-01", 500, "breakfast 500 on the first");
      const snack = (await meal("2026-11-02", 300, "snack 300 on the second")) as Any;
      const second = (await partitionOf("2026-11-02")) as string;
      const [holder] = await writesOf(second);
      await revoke(snack);
      expect(await daily()).toEqual([["2026-11-01", "500"]]);
      // The group has no rows, its key still held and not pending.
      expect(await keysPending()).toEqual([]);
      const { receipt } = await deleteSaid("snack 300");
      const listed = await derivedListed((receipt as Any).seq as number);
      expect(listed).toContainEqual([holder?.seq, "key"]);
      expect(listed).toContainEqual([holder?.seq, "checksum"]);
      expect(await keysPending()).toEqual([holder?.seq]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "emptied by an earlier deletion that rightly kept the key: deleting the holder's source lists it",
    async () => {
      // Alpha registers the group; beta joins it after (no key). Alpha revoked: beta alone keeps it.
      // Beta's source deleted empties the group, but the holder read nothing beta's deletion takes
      // (beta came after its read_pos): the key stays. Alpha's source deleted then lists it.
      const alpha = (await meal("2026-11-05", 500, "alpha 500 on the fifth")) as Any;
      const fifth = (await partitionOf("2026-11-05")) as string;
      const [holder] = await writesOf(fifth);
      await meal("2026-11-05", 300, "beta 300 on the fifth");
      await revoke(alpha);
      const first = await deleteSaid("beta 300");
      expect(await derivedListed((first.receipt as Any).seq as number)).not.toContainEqual([
        holder?.seq,
        "key",
      ]);
      expect(await daily()).toEqual([]);
      const { receipt } = await deleteSaid("alpha 500");
      expect(await derivedListed((receipt as Any).seq as number)).toContainEqual([
        holder?.seq,
        "key",
      ]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "condition 2 at any position: the holder's source deleted first, the later row revoked, then deleted",
    async () => {
      // Alpha registers the group; beta joins after the holder's read_pos. Alpha's source deleted:
      // beta keeps the group, the key stays. Beta revoked: empty. Beta's source deleted: its
      // contribution is after the holder's read_pos, the holder's own was taken earlier: listed.
      await meal("2026-11-05", 500, "alpha 500 on the fifth");
      const fifth = (await partitionOf("2026-11-05")) as string;
      const [holder] = await writesOf(fifth);
      const beta = (await meal("2026-11-05", 300, "beta 300 on the fifth")) as Any;
      const first = await deleteSaid("alpha 500");
      expect(await derivedListed((first.receipt as Any).seq as number)).not.toContainEqual([
        holder?.seq,
        "key",
      ]);
      await revoke(beta);
      const { receipt } = await deleteSaid("beta 300");
      expect(await derivedListed((receipt as Any).seq as number)).toContainEqual([
        holder?.seq,
        "key",
      ]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "a deletion only on a table the holder does not read: the empty group's key not listed",
    async () => {
      // A second derived table reads drinks, so the deletion of the juice does reach the derived
      // tables; the meals group is empty and its holder's own source was taken earlier, but the
      // holder reads nothing this deletion takes away (condition 2).
      await switchTo([MEALS, DAILY, DRINKS, DRINKS_DAILY], 1);
      await meal("2026-11-05", 500, "alpha 500 on the fifth");
      const fifth = (await partitionOf("2026-11-05")) as string;
      const [holder] = await writesOf(fifth);
      const beta = (await meal("2026-11-05", 300, "beta 300 on the fifth")) as Any;
      await deleteSaid("alpha 500");
      // At the slot's version after the switch.
      await write(s.store, ctx(), {
        sv: 2,
        evidence: [{ kind: "user_message", text: "drop beta" }],
        ops: [
          { intent: "revoke", table: "meals", row: beta.ops[0].target.row, ver: beta.ops[0].ver },
        ],
      });
      expect(await daily()).toEqual([]);
      await write(s.store, ctx(), {
        sv: 2,
        evidence: [{ kind: "user_message", text: "juice 120 on the fifth" }],
        ops: [{ intent: "insert", table: "drinks", set: { date: "2026-11-05", kcal: 120 } }],
      });
      const { receipt } = await deleteSaid("juice 120");
      // It reached the derived tables: the drinks group it empties has a derived write.
      expect(await derivedOf((receipt as Any).seq as number)).toEqual([
        { partition: expect.stringMatching(/^p_/), emptied: true, key: false, checksum: false },
      ]);
      expect(await derivedListed((receipt as Any).seq as number)).not.toContainEqual([
        holder?.seq,
        "key",
      ]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "a group the deletion's own derived writes fill again: its key not listed",
    async () => {
      // Only meals over 100 kcal count. The breakfast on the first comes before the holder, so the
      // holder's read set holds it. Alpha registers the fifth; corrected to 50 it leaves the fifth
      // empty. Deleting the correction's source with the breakfast's puts alpha back at 500: the
      // fifth has a row again after the deletion, so its holding key stays (condition 1).
      await switchTo(
        [
          MEALS,
          {
            ...DAILY,
            rule: {
              sql: "SELECT date, sum(kcal) AS total FROM meals WHERE kcal > 100 GROUP BY date",
              time_dependency: "bucketed",
            },
          },
        ],
        1,
      );
      await write(s.store, ctx(), {
        sv: 2,
        evidence: [{ kind: "user_message", text: "breakfast 400 on the first" }],
        ops: [{ intent: "insert", table: "meals", set: { date: "2026-11-01", kcal: 400 } }],
      });
      const alpha = (await write(s.store, ctx(), {
        sv: 2,
        evidence: [{ kind: "user_message", text: "alpha 500 on the fifth" }],
        ops: [{ intent: "insert", table: "meals", set: { date: "2026-11-05", kcal: 500 } }],
      })) as Any;
      const fifth = (await partitionOf("2026-11-05")) as string;
      const holder = (await writesOf(fifth)).at(-1);
      expect(holder).toMatchObject({ key: true });
      await write(s.store, ctx(), {
        sv: 2,
        evidence: [{ kind: "user_message", text: "alpha was only 50" }],
        ops: [
          {
            intent: "update",
            table: "meals",
            row: alpha.ops[0].target.row,
            ver: alpha.ops[0].ver,
            set: { kcal: 50 },
          },
        ],
      });
      expect(await daily()).toEqual([["2026-11-01", "400"]]);
      const { receipt } = await deleteSaid("alpha was only 50", "breakfast 400");
      const op = (receipt as Any).seq as number;
      expect(await daily()).toEqual([["2026-11-05", "500"]]);
      expect(await derivedOf(op)).toContainEqual({
        partition: fifth,
        emptied: false,
        key: false,
        checksum: true,
      });
      expect(await derivedListed(op)).not.toContainEqual([holder?.seq, "key"]);
      expect(await partitionOf("2026-11-05")).toBe(fifth);
      await replaysTheSame();
    },
    T,
  );

  it(
    "listed by each: a later deletion on the same table, the group still empty, lists it too",
    async () => {
      await meal("2026-11-01", 500, "breakfast 500 on the first");
      const snack = (await meal("2026-11-02", 300, "snack 300 on the second")) as Any;
      const [holder] = await writesOf((await partitionOf("2026-11-02")) as string);
      await revoke(snack);
      await deleteSaid("snack 300");
      expect(await keysPending()).toEqual([holder?.seq]);
      const { receipt } = await deleteSaid("breakfast 500");
      expect(await derivedListed((receipt as Any).seq as number)).toContainEqual([
        holder?.seq,
        "key",
      ]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "a group keyed by free text emptied by a revoke: the preview counts its key as cleared",
    async () => {
      await schemaDraft(s.store, ctx(), {
        document: {
          slot: "visits",
          base_version: null,
          timezone: "UTC",
          tables: [
            {
              name: "visits",
              kind: "base",
              description: "one row per visit",
              time: { type: "event", field: "date" },
              fields: [
                { name: "date", type: "date", required: true, description: "the day" },
                { name: "place", type: "text", required: true, description: "where" },
              ],
            },
            {
              name: "per_place",
              kind: "derived",
              description: "visits per place",
              rule: {
                sql: "SELECT place, count(date) AS n FROM visits GROUP BY place",
                time_dependency: "none",
              },
              fields: [
                { name: "place", description: "where" },
                { name: "n", description: "how many visits" },
              ],
            },
          ],
        },
      });
      const v = (await write(s.store, ctx(), {
        sv: 1,
        evidence: [{ kind: "user_message", text: "visited the harbour cafe on the first" }],
        ops: [
          { intent: "insert", table: "visits", set: { date: "2026-11-01", place: "harbour cafe" } },
        ],
      })) as Any;
      await write(s.store, ctx(), {
        sv: 1,
        evidence: [{ kind: "user_message", text: "drop the harbour visit" }],
        ops: [{ intent: "revoke", table: "visits", row: v.ops[0].target.row, ver: v.ops[0].ver }],
      });
      const { preview } = await deleteSaid("harbour cafe");
      expect(preview.group_keys_cleared).toEqual([{ table: "per_place", count: 1 }]);
      await replaysTheSame();
    },
    T,
  );
});

describe("a deletion on a table a derived table reads, cancelled", () => {
  /** Cancels deletion `id`: `resolve` `cancel`, with the anchor store. */
  const cancel = (id: string): Promise<Any> =>
    resolve(s.store, ctx(), { id, decision: "cancel" } as never, { anchor });

  it(
    "a derived write for every partition an affected row falls in, the derived table as before; replayed from empty the same",
    async () => {
      await meal("2026-11-01", 500, "breakfast 500 on the first");
      await meal("2026-11-02", 300, "snack 300 on the second");
      const before = await daily();
      const second = (await partitionOf("2026-11-02")) as string;
      const { receipt } = await deleteSaid("snack 300");
      expect(await daily()).toEqual([["2026-11-01", "500"]]);
      const out = await cancel((receipt as Any).deletion.id);
      expect(await daily()).toEqual(before);
      const op = Number(String(out.item_ver).split(".")[1]);
      // The group the deletion emptied has its rows again: the same partition, written again. Its
      // mapping is held by its first write's `key` again (pending no more), so no new one.
      expect(await derivedOf(op)).toEqual([
        { partition: second, emptied: false, key: false, checksum: true },
      ]);
      expect(out.cancelled.derived.length).toBeGreaterThan(0);
      await replaysTheSame();
    },
    T,
  );

  it(
    "alpha's deletion cancelled, then beta's emptying the group: alpha's holding key not listed",
    async () => {
      // Alpha registered the group and was revoked; beta filled it again (no key). Alpha's source
      // deleted, that deletion cancelled: its blocks are pending no more (apply drops its
      // `pending_blocks`), so when beta's source deleted empties the group, alpha's key rests on
      // nothing deleted (03-deletion «Content derived from source data»).
      const a = (await meal("2026-11-05", 500, "alpha 500 on the fifth")) as Any;
      const fifth = (await partitionOf("2026-11-05")) as string;
      const [holder] = await writesOf(fifth);
      await write(s.store, ctx(), {
        sv: 1,
        evidence: [{ kind: "user_message", text: "drop alpha" }],
        ops: [{ intent: "revoke", table: "meals", row: a.ops[0].target.row, ver: a.ops[0].ver }],
      });
      await meal("2026-11-05", 300, "beta 300 on the fifth");
      const first = await deleteSaid("alpha 500");
      await cancel((first.receipt as Any).deletion.id);
      const { receipt } = await deleteSaid("beta 300");
      const listed = await derivedListed((receipt as Any).seq as number);
      expect(listed).not.toContainEqual([holder?.seq, "key"]);
      await replaysTheSame();
    },
    T,
  );
});

describe("a deletion's count of derived changes: the first receipt's, a replay's and the item's", () => {
  it(
    "the first receipt counts the derived values changed; a replay and the item the derived writes, one for each partition",
    async () => {
      // A meal of 0 on a day with another: its deletion leaves the day's total as it was, yet the
      // partition gets its derived write. So the two counts differ: 0 values, 1 write.
      await meal("2026-11-01", 500, "breakfast 500 on the first");
      await meal("2026-11-01", 0, "water 0 on the first");
      await meal("2026-11-02", 300, "snack 300 on the second");
      const sources = await Promise.all(["water 0", "snack 300"].map(sourceId));
      const p = (await previewDeletion(s.store, { sources })) as Any;
      const confirm = () =>
        confirmDeletion(s.store, anchor, ctx(), {
          binding: p.binding as DeletionBinding,
          handle: "dc_count",
        }) as Promise<Any>;
      const first = await confirm();
      expect(await derivedOf(first.seq)).toHaveLength(2);
      // First receipt: the values changed (the second's total), as the preview counts them.
      expect([p.preview.totals.derived, first.totals.derived, first.derived_total]).toEqual([
        1, 1, 1,
      ]);
      expect(first.derived).toHaveLength(1);
      expect(first.omitted).toBeUndefined();
      // Replayed: the derived writes of its operation, the values not rebuilt.
      const again = await confirm();
      expect(again.replayed).toBe(true);
      expect([again.totals.derived, again.derived_total, again.derived]).toEqual([2, 2, []]);
      expect(again.omitted).toContain("derived_values");
      // The item: as the replay counts them.
      const item = (await pending(s.store, ctx(), { id: first.deletion.id }, undefined, {})) as Any;
      expect(item.type).toBe("deletion");
      expect(item.totals).toEqual({ sources: 2, rows: 2, derived: 2 });
    },
    T,
  );

  it(
    "a deletion no derived table reads: no derived writes, none counted, nothing omitted for them",
    async () => {
      await switchTo([MEALS, DAILY, DRINKS], 1);
      await write(s.store, ctx(), {
        sv: 2,
        evidence: [{ kind: "user_message", text: "tea 40 on the first" }],
        ops: [{ intent: "insert", table: "drinks", set: { date: "2026-11-01", kcal: 40 } }],
      });
      const p = (await previewDeletion(s.store, { sources: [await sourceId("tea 40")] })) as Any;
      const confirm = () =>
        confirmDeletion(s.store, anchor, ctx(), {
          binding: p.binding as DeletionBinding,
          handle: "dc_none",
        }) as Promise<Any>;
      const first = await confirm();
      const again = await confirm();
      expect([first.totals.derived, again.totals.derived, again.derived_total]).toEqual([0, 0, 0]);
      expect(again.omitted).not.toContain("derived_values");
      const item = (await pending(s.store, ctx(), { id: first.deletion.id }, undefined, {})) as Any;
      expect(item.totals.derived).toBe(0);
    },
    T,
  );
});
