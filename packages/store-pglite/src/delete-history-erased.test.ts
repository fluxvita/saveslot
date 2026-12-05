// The rows that lose a stretch of record history at the execution (03-deletion «预览与回执要写明的
// 内容», `history_erased`): found as the tombstone finds them, listed in the preview and the receipt
// with the start of each stretch (and its end in the receipt), at most 50 with the total and the
// count per table; marked `values_unchanged` only where the values are certain not to change.
// Fictional names.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  previewDeletion,
  type ReadTx,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"7".repeat(26)}`;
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
const BUDGET = {
  name: "budget",
  kind: "base",
  description: "the monthly budget over time",
  time: { type: "state", granularity: "date" },
  fields: [{ name: "amount", type: "text", required: true, description: "how much" }],
};

let s: ReusableStore;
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
const w = (ops: unknown[], evidence: string): Promise<Any> =>
  write(s.store, ctx(), { sv: 1, evidence: [{ kind: "user_message", text: evidence }], ops });
const rows = async (q: string, params: unknown[] = []) =>
  (await s.store.read((tx: ReadTx) => tx.query(q, params as never))).rows as Record<
    string,
    unknown
  >[];
const sourceId = async (text: string) =>
  (
    await rows(
      `SELECT s.source_id FROM sources s JOIN content c ON c.seq = s.seq
       WHERE c.path = 'text' AND c.body LIKE $1`,
      [`%${JSON.stringify(text)}%`],
    )
  )[0]?.["source_id"] as string;
let handles = 0;
/** Previews the deletion of the sources said as `texts`, then confirms it: both results. */
const deleteSaid = async (
  ...texts: string[]
): Promise<{ preview: Any; receipt: Any; handle: string; binding: Any }> => {
  const sources = await Promise.all(texts.map(sourceId));
  const { preview, binding } = await previewDeletion(s.store, { sources });
  const handle = `dc_${++handles}`;
  const receipt = await confirmDeletion(s.store, anchor, ctx(), { binding, handle });
  return { preview, receipt, handle, binding };
};
const stretches = async () =>
  (
    await rows(
      "SELECT row_id, rec_from::int AS o, rec_to::int AS c FROM erased_stretches ORDER BY 1, 3",
    )
  ).map((x) => ({ row: x["row_id"], o: x["o"], c: x["c"] }));
const outcomeOf = (r: Any, id: string) =>
  (r.rows as Any[]).find((x) => (x.target.row ?? x.target.entity) === id)?.result;

const fresh = async () => {
  await s.reset();
  minute = 0;
  handles = 0;
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  dir = mkdtempSync(join(tmpdir(), "saveslot-history-erased-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version: null, timezone: "UTC", tables: [LUNCH, MEALS, BUDGET] },
  });
};

beforeAll(async () => {
  s = await openReusable("saveslot-history-erased-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(fresh, T);
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("history_erased: the rows that lose a stretch of record history at the execution", () => {
  it(
    "a corrected value deleted: the row from the correction, to the confirmation in the receipt, the stretch the tombstone erases; its values change, so not marked",
    async () => {
      const first = await w(
        [{ intent: "insert", table: "meals", set: { date: "2026-11-01", kcal: 9 } }],
        "a meal of 9",
      );
      const row = first.ops[0].target.row as string;
      const second = await w(
        [{ intent: "correct", table: "meals", row, set: { kcal: 7777 } }],
        "no, that meal was 7777",
      );
      const d = await deleteSaid("no, that meal was 7777");
      expect(outcomeOf(d.receipt, row)).toBe("fields_reverted");
      const listed = { target: { table: "meals", row }, from: second.seq };
      expect([
        d.preview.history_erased,
        d.preview.history_erased_total,
        d.preview.history_erased_tables,
      ]).toEqual([[listed], 1, [{ table: "meals", count: 1 }]]);
      expect([
        d.receipt.history_erased,
        d.receipt.history_erased_total,
        d.receipt.history_erased_tables,
      ]).toEqual([[{ ...listed, to: d.receipt.seq }], 1, [{ table: "meals", count: 1 }]]);
      await executeDeletion(s.store, anchor, {
        tenant: TENANT as never,
        id: d.receipt.deletion.id,
        now: now(),
      });
      expect(await stretches()).toEqual([{ row, o: second.seq, c: d.receipt.seq }]);
    },
    T,
  );

  it(
    "a value overwritten back to what it was deleted: listed only as sources_changed, marked values_unchanged",
    async () => {
      const first = await w(
        [{ intent: "insert", table: "lunches", set: { amount: "12" } }],
        "lunch was 12",
      );
      const row = first.ops[0].target.row as string;
      const second = await w(
        [{ intent: "update", table: "lunches", row, ver: first.ops[0].ver, set: { amount: "15" } }],
        "lunch went up to 15",
      );
      await w(
        [
          {
            intent: "update",
            table: "lunches",
            row,
            ver: second.ops[0].ver,
            set: { amount: "12" },
          },
        ],
        "lunch is back to 12",
      );
      const d = await deleteSaid("lunch went up to 15");
      expect(outcomeOf(d.receipt, row)).toBe("sources_changed");
      expect(d.receipt.history_erased).toEqual([
        {
          target: { table: "lunches", row },
          from: second.seq,
          to: d.receipt.seq,
          values_unchanged: true,
        },
      ]);
    },
    T,
  );

  it(
    "a stretch overwritten whole later, its earlier write deleted: the entity is not listed and nothing is restated, marked values_unchanged",
    async () => {
      const first = await w(
        [{ intent: "insert", table: "budget", valid_from: "2026-10-01", set: { amount: "5000" } }],
        "budget is 5000 from october",
      );
      const entity = first.ops[0].target.entity as string;
      const span = { valid_from: "2026-11-10", valid_to: "2026-11-20" };
      const second = await w(
        [{ intent: "update", table: "budget", entity, ...span, set: { amount: "4000" } }],
        "4000 for those ten days",
      );
      await w(
        [{ intent: "update", table: "budget", entity, ...span, set: { amount: "3000" } }],
        "make those ten days 3000",
      );
      const d = await deleteSaid("4000 for those ten days");
      expect(outcomeOf(d.receipt, entity)).toBeUndefined();
      expect(d.receipt.history_erased).toEqual([
        {
          target: { table: "budget", entity },
          from: second.seq,
          to: d.receipt.seq,
          values_unchanged: true,
        },
      ]);
    },
    T,
  );

  it(
    "an entity not listed whose item the deletion restates (an end the deleted write stopped, recomputed under later writes): not marked",
    async () => {
      const at = (from: string, to: string | undefined, amount: string) => ({
        intent: "update",
        table: "budget",
        valid_from: from,
        ...(to !== undefined ? { valid_to: to } : {}),
        set: { amount },
      });
      const x = await w(
        [{ ...at("2027-01-01", "2027-02-01", "1000"), intent: "insert" }],
        "1000 in january",
      );
      const entity = x.ops[0].target.entity as string;
      const deleted = await w(
        [{ ...at("2027-06-10", "open", "4000"), entity }],
        "4000 from june tenth",
      );
      // Its end is the deleted write's start, the first change after it.
      const stopped = await w(
        [{ ...at("2027-05-01", "next_change", "5000"), entity }],
        "5000 from may until it changes",
      );
      // Both keep every change point there was, so neither waits for confirmation; between them
      // they give every value from may on.
      await w([{ ...at("2027-05-01", "2027-06-10", "3000"), entity }], "3000 until june tenth");
      await w([{ ...at("2027-06-10", "open", "3500"), entity }], "3500 from june tenth");
      const d = await deleteSaid("4000 from june tenth");
      // Not listed: no value and no giver changed (3000 and 3500 still give every value).
      expect(outcomeOf(d.receipt, entity)).toBeUndefined();
      // Restated: the confirmation lists a block of the write whose end it stopped.
      const positions = JSON.parse(
        ((
          await rows("SELECT body FROM content WHERE seq = $1 AND path = 'positions'", [
            d.receipt.seq,
          ])
        )[0]?.["body"] as string) ?? "[]",
      ) as { seq: number; path: string }[];
      expect(positions.some((p) => p.path.startsWith("span/") && p.seq > stopped.seq)).toBe(true);
      const listed = { target: { table: "budget", entity }, from: deleted.seq };
      expect(d.preview.history_erased).toEqual([listed]);
      expect(d.receipt.history_erased).toEqual([{ ...listed, to: d.receipt.seq }]);
    },
    T,
  );

  it(
    "a row revoked before and after, its insert deleted: listed for its existence as sources_changed, not marked",
    async () => {
      const first = await w(
        [{ intent: "insert", table: "lunches", set: { amount: "12" } }],
        "lunch was 12",
      );
      const row = first.ops[0].target.row as string;
      await w(
        [{ intent: "revoke", table: "lunches", row, ver: first.ops[0].ver }],
        "that lunch never happened",
      );
      const d = await deleteSaid("lunch was 12");
      expect(outcomeOf(d.receipt, row)).toBe("sources_changed");
      expect(d.preview.history_erased).toEqual([
        { target: { table: "lunches", row }, from: first.seq },
      ]);
      expect(d.receipt.history_erased).toEqual([
        { target: { table: "lunches", row }, from: first.seq, to: d.receipt.seq },
      ]);
    },
    T,
  );

  it(
    "fifty-three rows over two tables: the first 50 listed, the total and the count per table by name",
    async () => {
      const ops = [
        ...Array.from({ length: 40 }, (_, i) => ({
          intent: "insert",
          table: "lunches",
          set: { amount: String(i) },
        })),
        ...Array.from({ length: 13 }, (_, i) => ({
          intent: "insert",
          table: "meals",
          set: { date: "2026-11-01", kcal: i },
        })),
      ];
      const first = await w(ops, "every lunch and meal this month");
      const d = await deleteSaid("every lunch and meal this month");
      for (const r of [d.preview, d.receipt]) {
        expect([r.history_erased.length, r.history_erased_total, r.history_erased_tables]).toEqual([
          50,
          53,
          [
            { table: "lunches", count: 40 },
            { table: "meals", count: 13 },
          ],
        ]);
        expect(
          (r.history_erased as Any[]).every(
            (x) => x.from === first.seq && x.values_unchanged === undefined,
          ),
        ).toBe(true);
      }
      expect((d.receipt.history_erased as Any[]).map(({ to: _, ...x }) => x)).toEqual(
        d.preview.history_erased,
      );
      expect((d.receipt.history_erased as Any[]).every((x) => x.to === d.receipt.seq)).toBe(true);
    },
    T,
  );

  it(
    "the same handle again: the replayed receipt gives the same rows and stretches, without values_unchanged, rows in omitted",
    async () => {
      const first = await w(
        [{ intent: "insert", table: "lunches", set: { amount: "12" } }],
        "lunch was 12",
      );
      const row = first.ops[0].target.row as string;
      const second = await w(
        [{ intent: "update", table: "lunches", row, ver: first.ops[0].ver, set: { amount: "15" } }],
        "lunch went up to 15",
      );
      await w(
        [
          {
            intent: "update",
            table: "lunches",
            row,
            ver: second.ops[0].ver,
            set: { amount: "12" },
          },
        ],
        "lunch is back to 12",
      );
      const d = await deleteSaid("lunch went up to 15");
      expect((d.receipt.history_erased as Any[]).some((x) => x.values_unchanged === true)).toBe(
        true,
      );
      // After the confirmation the row is written again and the log goes on: what the replay gives
      // is the confirmation's, not the state now.
      const now12 = (await rows("SELECT max(seq)::int AS v FROM events"))[0]?.["v"] as number;
      await w(
        [{ intent: "update", table: "lunches", row, set: { amount: "13" } }],
        "lunch is 13 now",
      );
      expect(
        ((await rows("SELECT max(seq)::int AS v FROM events"))[0]?.["v"] as number) > now12,
      ).toBe(true);
      const again: Any = await confirmDeletion(s.store, anchor, ctx(), {
        binding: d.binding,
        handle: d.handle,
      });
      expect(again.replayed).toBe(true);
      expect(again.omitted).toContain("rows");
      const unmarked = (d.receipt.history_erased as Any[]).map(
        ({ values_unchanged: _, ...x }) => x,
      );
      expect(
        JSON.stringify([
          again.history_erased,
          again.history_erased_total,
          again.history_erased_tables,
        ]),
      ).toBe(
        JSON.stringify([unmarked, d.receipt.history_erased_total, d.receipt.history_erased_tables]),
      );
    },
    T,
  );
});
