// What the write path reads of a row a deletion touched, checked where no answer shows it: the
// replay's first creation held to the register of first creations; a row only a cancellation
// touched read as the log last gave it; the item layer reading the blocks a pending deletion lists,
// as the judgement does; 07-scope-v1 §3.4 case (2) on a row pending deletions touch, by whether
// their replay answers; a schema switch after a confirmation that makes the replay refuse. Fictional
// names and values.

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
import {
  loadRow,
  readRowRecords,
  rowEvents,
  rowRecords,
  tableShape,
} from "@fluxvita/saveslot-kernel/testing";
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
  minute = 0;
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
  "a row only cancellations touched, their restatements naming its items: read as the log last gave it, no replay answering; a stale write answered alike either way",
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
    const read = await s.store.read(async (tx) => {
      const ctx = await contextOf(tx, row);
      const asWritten = await rowEvents(tx, ctx.table, row, { ownOpsOnly: true });
      const r = await readRowRecords(tx, ctx, row, asWritten);
      return {
        replay: (await rowRecords(tx, ctx, row, asWritten)) !== undefined,
        touchedBy: r.given?.touchedBy.length ?? 0,
        replayed: r.replayed !== undefined,
      };
    });
    // Read as given, deletion events listing the row; no pending deletion, so no replay.
    expect({ ...read, touchedBy: read.touchedBy > 0 }).toEqual({
      replay: false,
      touchedBy: true,
      replayed: false,
    });
    // A write with the first version, which missed both deletions and both cancellations.
    const out = await w(
      [{ table: "rows", intent: "correct", row, ver: r1.ops[0].ver, set: { b: "3" } }],
      "C50 three",
    ).then(
      (x: Any) => ({ result: x.ops[0].fields.b.result }),
      (x: Any) => ({ code: x.code, reason: x.detail?.reason, kind: x.detail?.kind }),
    );
    // A candidate: the value changed after that version (C10 to C30, the undo), as on the log as
    // written, which the cancellations leave as it was.
    expect(out).toEqual({ result: "candidate" });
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

/**
 * The event row of write-restated-pending: an undo's write-back the deletions of C10 and C20
 * restate, both pending; with `after`, a write on the row after them. The row's versions, in order.
 */
async function restatedPending(after: boolean) {
  const { w, del } = await setup(ROWS);
  const r1 = await w([{ table: "rows", intent: "insert", set: { day: "2026-11-01" } }], "C00");
  const row = r1.ops[0].target.row as string;
  let ver = r1.ops[0].ver as string;
  const vers = [ver];
  const set = async (b: string, text: string, more: object = {}) => {
    const r = await w([{ table: "rows", intent: "correct", row, ver, set: { b }, ...more }], text);
    ver = r.ops[0].ver;
    vers.push(ver);
    return r;
  };
  await set("2", "C10 two");
  await set("1", "C20 one");
  await set("2", "C30 two");
  const r4 = await set("1", "C40 one", { acknowledge: ["overwrite"] });
  await w([{ table: "rows", intent: "correct", row, ver, revert: { undo: r4.seq } }], "undo C40");
  await del("C10 two");
  await del("C20 one");
  if (after) {
    const [cur]: Any = (await query(s.store, ctx(), { table: "rows" })).rows;
    await w([{ table: "rows", intent: "correct", row, ver: cur.ver, set: { b: "9" } }], "after");
  }
  const replays = await s.store.read(async (tx) => {
    const c = await contextOf(tx, row);
    const asWritten = await rowEvents(tx, c.table, row, { ownOpsOnly: true });
    return (await rowRecords(tx, c, row, asWritten)) !== undefined;
  });
  const stale = (k: number) =>
    w([{ table: "rows", intent: "correct", row, ver: vers[k], set: { b: "7" } }], `S${k}`).then(
      (x: Any) => ({ result: x.ops[0].fields.b.result }),
      (x: Any) => ({ code: x.code, reason: x.detail?.reason, kind: x.detail?.kind }),
    );
  // Read as given (where the replay does not answer), whether a restatement gave an item of the
  // row a status other than its own block's; undefined where the row is read on the replay.
  const rejudged = await s.store.write(
    async (tx) => ((await loadRow(tx as never, await contextOf(tx, row), "ops/0")) as Any).rejudged,
  );
  return { replays, rejudged, stale };
}

it(
  "case (2) on a row pending deletions touch, their replay answering: judged on it, a candidate",
  async () => {
    const { replays, rejudged, stale } = await restatedPending(false);
    expect({ replays, rejudged }).toEqual({ replays: true, rejudged: undefined });
    expect(await stale(2)).toEqual({ result: "candidate" });
  },
  T,
);

it(
  "case (2) on a row pending deletions touch, written again after them: their replay does not answer, read as given, refused",
  async () => {
    const { replays, rejudged, stale } = await restatedPending(true);
    expect({ replays, rejudged }).toEqual({ replays: false, rejudged: true });
    expect(await stale(2)).toEqual({
      code: "internal",
      reason: "not_implemented",
      kind: undefined,
    });
  },
  T,
);

const REFS = {
  name: "refs",
  kind: "base",
  description: "rows that point at rows",
  time: { type: "none" },
  fields: [
    { name: "what", type: "text", description: "what" },
    { name: "to", type: "ref", description: "the row", ref: { table: "rows", target: "row" } },
  ],
};

it(
  "a row whose pending deletion's replay answered at its confirmation and refuses after a schema switch makes its table referred to: a write that missed the deletion is refused as before (case (2)), not answered not_found",
  async () => {
    const { w, del } = await setup(ROWS);
    const r0 = await w(
      [{ table: "rows", intent: "insert", set: { day: "2026-11-01", b: "0" } }],
      "W0 zero",
    );
    const row = r0.ops[0].target.row as string;
    const v0 = r0.ops[0].ver as string;
    await w([{ table: "rows", intent: "correct", row, ver: v0, set: { b: "1" } }], "W1 one");
    // A revoke with the first version: a candidate against W1.
    const r: Any = await w([{ table: "rows", intent: "revoke", row, ver: v0 }], "R gone");
    expect(r.ops[0].fields["*"].result).toBe("candidate");
    // Deleting W1's source puts the revoke in effect; the table is referred to by no version yet,
    // so the confirmation's replay answers.
    const d = await del("W1 one");
    const replays = () =>
      s.store.read(async (tx) => {
        const c = await contextOf(tx, row);
        const asWritten = await rowEvents(tx, c.table, row, { ownOpsOnly: true });
        return (await rowRecords(tx, c, row, asWritten)) !== undefined;
      });
    expect(await replays()).toBe(true);
    // A table referring to rows: from now on the replay refuses the revoke whose conflict the
    // deletion clears, on a table referred to. This version refuses the change meanwhile; an
    // earlier one made it, as here with the deletion out of the pending ones' sight.
    const refer = () =>
      schemaDraft(s.store, ctx(), {
        document: { slot: "ledger", base_version: 1, timezone: "UTC", tables: [ROWS, REFS] },
      });
    await expect(refer()).rejects.toMatchObject({
      detail: { reason: "pending_deletion_target", param: "document", deletions: [d] },
    });
    const state = (to: string) =>
      s.store.write((tx) => tx.query("UPDATE deletions SET state = $1 WHERE id = $2", [to, d]));
    await state("executed");
    await refer();
    await state("pending");
    expect(await replays()).toBe(false);
    const out = await w(
      [{ table: "rows", intent: "correct", row, ver: v0, set: { b: "7" } }],
      "S seven",
    ).then(
      () => "taken",
      (x: Any) => ({ code: x.code, ...x.detail }),
    );
    expect(out).toEqual({
      code: "internal",
      reason: "not_implemented",
      param: "ops/0/ver",
      deletions: [d],
    });
  },
  T,
);
