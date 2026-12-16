// A write in a deletion's grace period that joins an open conflict item a pending deletion took
// a candidate from: the index it gets is new, past every candidate the item was ever given, the
// one whose blocks the deletion lists included (09-event-format §5.8: the index `k` is the
// candidate number; a candidate removed by a deletion keeps its index). Once the deletion has run,
// both candidates still in the item are offered. Fictional names and values.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  pending,
  previewDeletion,
  query,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"7".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
let s: ReusableStore;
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
    now: `2026-11-10T08:${String(++minute).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });
beforeAll(async () => {
  s = await openReusable("saveslot-write-pending-items-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
let dir: string;
beforeEach(async () => {
  await s.reset();
  dir = mkdtempSync(join(tmpdir(), "saveslot-write-pending-items-anchor-"));
  return () => rmSync(dir, { recursive: true, force: true });
});

async function setup(table: Any) {
  const anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: { slot: "ledger", base_version: null, timezone: "UTC", tables: [table] },
  });
  const w = (ops: unknown[], text: string, key?: string): Promise<Any> =>
    write(s.store, ctx(), {
      sv: 1,
      evidence: [{ kind: "user_message", text }],
      ops,
      ...(key !== undefined ? { idempotency_key: key } : {}),
    });
  const del = async (text: string) => {
    const src = (
      await s.store.read((tx) =>
        tx.query<{ source_id: string }>(
          "SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq WHERE c.path = 'text' AND c.body LIKE $1",
          [`%${text}%`],
        ),
      )
    ).rows[0]?.source_id as string;
    const { binding } = await previewDeletion(s.store, { sources: [src] });
    const d = (await confirmDeletion(s.store, anchor, ctx(), {
      binding,
      handle: `dc_${text.replaceAll(" ", "_")}`,
    })) as Any;
    return d.deletion.id as string;
  };
  const execute = (id: string) =>
    executeDeletion(s.store, anchor, {
      tenant: TENANT as never,
      id,
      now: "2026-11-12T09:00:00.000Z" as never,
    });
  const shown = async () => ((await query(s.store, ctx(), { table: table.name })) as Any).rows;
  return { w, del, execute, shown };
}

/** The `candidates/<k>` paths of the item events operation `op` appended, by event type. */
const candidatesOf = (op: number) =>
  s.store.read(async (tx) =>
    (
      await tx.query<{ type: string; path: string }>(
        `SELECT e.type, c.path FROM log_events e JOIN log_content c ON c.seq = e.seq
         WHERE e.op = $1 AND e.type LIKE 'item.%' AND c.path LIKE 'candidates/%' ORDER BY e.seq, c.path`,
        [op],
      )
    ).rows.map((x) => `${x.type} ${x.path}`),
  );

it(
  "an event row: two candidates, the first's source deleted, then a write with the first version: it joins the item as candidate 2",
  async () => {
    const { w, del, execute, shown } = await setup({
      name: "rows",
      kind: "base",
      description: "rows",
      time: { type: "event", field: "day" },
      fields: [
        { name: "day", type: "date", required: true, description: "the day" },
        { name: "b", type: "text", description: "b" },
      ],
    });
    const r1 = await w(
      [{ table: "rows", intent: "insert", set: { day: "2026-11-01", b: "1" } }],
      "K01 one",
    );
    const row = r1.ops[0].target.row as string;
    const stale = (b: string, text: string) =>
      w([{ table: "rows", intent: "correct", row, ver: r1.ops[0].ver, set: { b } }], text);
    await stale("2", "K02 two");
    // Seen at K01's version after K02 changed b: candidates 0 and 1 of one item.
    const c0 = await stale("3", "K03 three");
    const c1 = await stale("4", "K04 four");
    expect(await candidatesOf(c0.seq)).toEqual(["item.created candidates/0"]);
    expect(await candidatesOf(c1.seq)).toEqual(["item.merged candidates/1"]);
    // Candidate 0 leaves the item with its source, the item staying open with candidate 1; the
    // deletion lists candidate 0's block.
    const d = await del("K03 three");
    expect((await shown()).map((x: Any) => x.values.b)).toEqual(["2"]);
    const c2 = await stale("5", "K05 five");
    expect(c2.ops[0].fields.b.result).toBe("candidate");
    expect(await candidatesOf(c2.seq)).toEqual(["item.merged candidates/2"]);
    // Once the deletion has run, both candidates still in the item are offered, each by its index.
    await execute(d);
    const item = c2.ops[0].fields.b.item as string;
    const detail = (await pending(s.store, ctx(), { id: item })) as Any;
    expect(detail.candidates.map((x: Any) => [x.index, x.values.b])).toEqual([
      [1, "4"],
      [2, "5"],
    ]);
  },
  T,
);

it(
  "an event row: two candidates, the first's source deleted and the deletion run, then a write with the first version: it joins the item as candidate 2",
  async () => {
    const { w, del, execute, shown } = await setup({
      name: "rows",
      kind: "base",
      description: "rows",
      time: { type: "event", field: "day" },
      fields: [
        { name: "day", type: "date", required: true, description: "the day" },
        { name: "b", type: "text", description: "b" },
      ],
    });
    const r1 = await w(
      [{ table: "rows", intent: "insert", set: { day: "2026-11-01", b: "1" } }],
      "K01 one",
    );
    const row = r1.ops[0].target.row as string;
    const stale = (b: string, text: string) =>
      w([{ table: "rows", intent: "correct", row, ver: r1.ops[0].ver, set: { b } }], text);
    await stale("2", "K02 two");
    await stale("3", "K03 three");
    await stale("4", "K04 four");
    // The deletion run clears candidate 0's block: the index stays taken.
    await execute(await del("K03 three"));
    expect((await shown()).map((x: Any) => x.values.b)).toEqual(["2"]);
    const c2 = await stale("5", "K05 five");
    expect(c2.ops[0].fields.b.result).toBe("candidate");
    expect(await candidatesOf(c2.seq)).toEqual(["item.merged candidates/2"]);
  },
  T,
);

it(
  "an event row: two candidates, the second's source deleted, then a write with the first version: it joins the item as candidate 2, and once the deletion has run candidates 0 and 2 are offered",
  async () => {
    const { w, del, execute, shown } = await setup({
      name: "rows",
      kind: "base",
      description: "rows",
      time: { type: "event", field: "day" },
      fields: [
        { name: "day", type: "date", required: true, description: "the day" },
        { name: "b", type: "text", description: "b" },
      ],
    });
    const r1 = await w(
      [{ table: "rows", intent: "insert", set: { day: "2026-11-01", b: "1" } }],
      "K01 one",
    );
    const row = r1.ops[0].target.row as string;
    const stale = (b: string, text: string) =>
      w([{ table: "rows", intent: "correct", row, ver: r1.ops[0].ver, set: { b } }], text);
    await stale("2", "K02 two");
    await stale("3", "K03 three");
    const c1 = await stale("4", "K04 four");
    expect(await candidatesOf(c1.seq)).toEqual(["item.merged candidates/1"]);
    // Candidate 1, the highest index, leaves the item with its source; candidate 0 stays.
    const d = await del("K04 four");
    expect((await shown()).map((x: Any) => x.values.b)).toEqual(["2"]);
    const c2 = await stale("5", "K05 five");
    expect(c2.ops[0].fields.b.result).toBe("candidate");
    expect(await candidatesOf(c2.seq)).toEqual(["item.merged candidates/2"]);
    await execute(d);
    const item = c2.ops[0].fields.b.item as string;
    const detail = (await pending(s.store, ctx(), { id: item })) as Any;
    expect(detail.candidates.map((x: Any) => [x.index, x.values.b])).toEqual([
      [0, "3"],
      [2, "5"],
    ]);
  },
  T,
);

it(
  "an event row: two candidates, the second's source deleted and the deletion run, then a write with the first version: it joins the item as candidate 2",
  async () => {
    const { w, del, execute, shown } = await setup({
      name: "rows",
      kind: "base",
      description: "rows",
      time: { type: "event", field: "day" },
      fields: [
        { name: "day", type: "date", required: true, description: "the day" },
        { name: "b", type: "text", description: "b" },
      ],
    });
    const r1 = await w(
      [{ table: "rows", intent: "insert", set: { day: "2026-11-01", b: "1" } }],
      "K01 one",
    );
    const row = r1.ops[0].target.row as string;
    const stale = (b: string, text: string) =>
      w([{ table: "rows", intent: "correct", row, ver: r1.ops[0].ver, set: { b } }], text);
    await stale("2", "K02 two");
    await stale("3", "K03 three");
    await stale("4", "K04 four");
    // The deletion run clears candidate 1's block: the index stays taken.
    await execute(await del("K04 four"));
    expect((await shown()).map((x: Any) => x.values.b)).toEqual(["2"]);
    const c2 = await stale("5", "K05 five");
    expect(c2.ops[0].fields.b.result).toBe("candidate");
    expect(await candidatesOf(c2.seq)).toEqual(["item.merged candidates/2"]);
  },
  T,
);
