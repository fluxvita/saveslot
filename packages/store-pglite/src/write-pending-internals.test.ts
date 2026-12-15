// What the write path reads of a row a deletion touched, checked where no answer shows it: the
// replay's first creation held to the register of first creations; a row only a cancellation
// touched read as written; the item layer reading the blocks a pending deletion lists, as the
// judgement does. Fictional names and values.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  previewDeletion,
  query,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { loadRow, rowEvents, rowRecords, tableShape } from "@fluxvita/saveslot-kernel/testing";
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
  s = await openReusable("saveslot-write-pending-internals-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
let dir: string;
beforeEach(async () => {
  await s.reset();
  dir = mkdtempSync(join(tmpdir(), "saveslot-write-pending-internals-anchor-"));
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
  const cancel = (id: string) =>
    resolve(s.store, ctx(), { id, decision: "cancel" } as never, { anchor } as never);
  return { w, del, execute, cancel, shown };
}

const ROWS = {
  name: "rows",
  kind: "base",
  description: "rows",
  time: { type: "event", field: "day" },
  fields: [
    { name: "day", type: "date", required: true, description: "the day" },
    { name: "b", type: "text", description: "b" },
  ],
};

/** The row context of table `rows` in the current version, as the write path makes it. */
const contextOf = (tx: Any, row: string) =>
  tx
    .query(
      `SELECT c.body FROM schema_versions v
       JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled' WHERE v.state = 'current'`,
    )
    .then((r: Any) => {
      const table = (JSON.parse(r.rows[0].body).tables as Any[]).find((t) => t.name === "rows");
      return {
        table: table.id,
        target: { row },
        shape: tableShape(table),
        granularity: "date",
      } as Any;
    });

it(
  "a row whose first creation a pending deletion takes, put back in the register by hand: the write path finds them disagreeing and stops (internal)",
  async () => {
    const { w, del } = await setup(ROWS);
    const r1 = await w(
      [{ table: "rows", intent: "insert", set: { day: "2026-11-01", b: "1" } }],
      "I01 one",
    );
    const row = r1.ops[0].target.row as string;
    await del("I01 one");
    // The register drops the row with its creation; put it back, as a store gone wrong might.
    const table = await s.store.read(async (tx) => (await contextOf(tx, row)).table as string);
    await s.store.write((tx) =>
      tx.query("INSERT INTO row_origins (row_id, table_id, origin_seq) VALUES ($1, $2, $3)", [
        row,
        table,
        r1.seq + 1,
      ] as never),
    );
    let e: Any;
    try {
      await w(
        [{ table: "rows", intent: "correct", row, ver: r1.ops[0].ver, set: { b: "2" } }],
        "I02 two",
      );
    } catch (x) {
      e = x;
    }
    expect({ code: e?.code, reason: e?.detail?.reason }).toEqual({
      code: "internal",
      reason: "inconsistent",
    });
  },
  T,
);

it(
  "a row only cancellations touched, their restatements naming its items: read as written, not on a replay",
  async () => {
    // The history of write-restated-pending's event row: an undo's write-back the deletions restate.
    const { w, del, cancel } = await setup(ROWS);
    const r1 = await w([{ table: "rows", intent: "insert", set: { day: "2026-11-01" } }], "C00");
    const row = r1.ops[0].target.row as string;
    let ver = r1.ops[0].ver as string;
    const set = async (b: string, text: string, more: object = {}) => {
      const r = await w(
        [{ table: "rows", intent: "correct", row, ver, set: { b }, ...more }],
        text,
      );
      ver = r.ops[0].ver;
      return r;
    };
    await set("2", "C10 two");
    await set("1", "C20 one");
    await set("2", "C30 two");
    const r4 = await set("1", "C40 one", { acknowledge: ["overwrite"] });
    await w([{ table: "rows", intent: "correct", row, ver, revert: { undo: r4.seq } }], "undo C40");
    const d1 = await del("C10 two");
    const d2 = await del("C20 one");
    await cancel(d2);
    await cancel(d1);
    // The cancellations restate the row's items; no deletion is pending.
    const restated = await s.store.read(
      async (tx) =>
        (
          await tx.query(
            "SELECT count(*)::int AS n FROM log_content c JOIN log_events e ON e.seq = c.seq WHERE e.type = 'deletion.cancelled' AND c.path LIKE 'restated/%'",
          )
        ).rows[0] as Any,
    );
    expect(restated.n).toBeGreaterThan(0);
    const replayed = await s.store.read(async (tx) => {
      const ctx = await contextOf(tx, row);
      const asWritten = await rowEvents(tx, ctx.table, row, { ownOpsOnly: true });
      return rowRecords(tx, ctx, row, asWritten);
    });
    expect(replayed).toBeUndefined();
  },
  T,
);

it(
  "candidates 0 and 1 of one item, candidate 0's source pending deletion: the item layer has both candidates, the listed block read",
  async () => {
    const { w, del } = await setup(ROWS);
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
    await del("K03 three");
    const item = c1.ops[0].fields.b.item as string;
    const tracked = await s.store.write(async (tx) => {
      const work = await loadRow(tx as never, await contextOf(tx, row), "ops/0");
      return work.items.find((x: Any) => x.item === item) as Any;
    });
    // Candidate 0's block is listed (pending); the item layer reads it as the judgement does.
    expect(tracked.cands.map((e: Any) => e !== undefined)).toEqual([true, true]);
  },
  T,
);
