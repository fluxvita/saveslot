// A write on a row whose item a pending deletion restates (09-event-format §5.9 `restated/<k>`):
// the deletion lists the item's original blocks (§3.5 rule 1), so the row as a write reads it lacks
// the item, while the stored state has its restatement. Judging such a row is not in this version
// (07-scope-v1 §7, the grace period row): the write is refused as not implemented, on every kind of
// table, instead of being judged on the row without the item. Fictional names and values.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  confirmDeletion,
  createOpsContext,
  createTenant,
  previewDeletion,
  query,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, beforeAll, expect, it } from "vitest";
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
  s = await openReusable("saveslot-write-restated-pending-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);

it(
  "an event row: an undo's write-back restated by a pending deletion, then a write with the version after the undo: refused as not implemented",
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "saveslot-write-restated-pending-anchor-"));
    const anchor = openFileAnchorStore(join(dir, "anchor.json"));
    await createTenant(s.store, ctx());
    await schemaDraft(s.store, ctx(), {
      document: {
        slot: "ledger",
        base_version: null,
        timezone: "UTC",
        tables: [
          {
            name: "rows",
            kind: "base",
            description: "rows",
            time: { type: "event", field: "day" },
            fields: [
              { name: "day", type: "date", required: true, description: "the day" },
              { name: "b", type: "text", description: "b" },
            ],
          },
        ],
      },
    });
    const w = (ops: unknown[], text: string): Promise<Any> =>
      write(s.store, ctx(), { sv: 1, evidence: [{ kind: "user_message", text }], ops });
    const r1 = await w(
      [{ table: "rows", intent: "insert", set: { day: "2026-11-01" } }],
      "S00 day",
    );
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
    await set("2", "S10 two");
    await set("1", "S20 one");
    await set("2", "S30 two");
    const r4 = await set("1", "S40 one", { acknowledge: ["overwrite"] });
    const undo = await w(
      [{ table: "rows", intent: "correct", row, ver, revert: { undo: r4.seq } }],
      "undo S40",
    );
    ver = undo.ops[0].ver;
    const afterUndo = ver;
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
      return confirmDeletion(s.store, anchor, ctx(), {
        binding,
        handle: `dc_${text.replaceAll(" ", "_")}`,
      });
    };
    await del("S10 two");
    await del("S20 one");
    // The deletions change nothing the row shows: still 2, and the version after the undo current.
    const shown = ((await query(s.store, ctx(), { table: "rows" })) as Any).rows;
    expect(shown.map((x: Any) => [x.values.b, x.ver])).toEqual([["2", afterUndo]]);
    // The second deletion restates the undo's write-back (its giver changed): refused, not judged
    // on the row without it (which read 1 there, and answered a change as a no-op).
    const e = await w(
      [{ table: "rows", intent: "correct", row, ver: afterUndo, set: { b: "1" } }],
      "S48 one",
    ).then(
      () => undefined,
      (x: unknown) => x,
    );
    expect(e).toMatchObject({ code: "internal", detail: { reason: "not_implemented" } });
    expect((e as Any).detail.kind).toBe("restated_by_pending_deletion");
    rmSync(dir, { recursive: true, force: true });
  },
  T,
);

it(
  "a timeless row: a correction undone, its source deleted, then a correction: refused as not implemented",
  async () => {
    // The history of delete-replay-cleared's "a correction after the deletion, before the
    // tombstone" as it was: the deletion of the insert's source restates the undo's write-back.
    await s.reset();
    const dir = mkdtempSync(join(tmpdir(), "saveslot-write-restated-pending-anchor-"));
    const anchor = openFileAnchorStore(join(dir, "anchor.json"));
    await createTenant(s.store, ctx());
    await schemaDraft(s.store, ctx(), {
      document: {
        slot: "home",
        base_version: null,
        timezone: "UTC",
        tables: [
          {
            name: "lunches",
            kind: "base",
            description: "one row per lunch",
            time: { type: "none" },
            fields: [{ name: "amount", type: "text", required: true, description: "what it cost" }],
          },
        ],
      },
    });
    const w = (ops: unknown[], text: string): Promise<Any> =>
      write(s.store, ctx(), { sv: 1, evidence: [{ kind: "user_message", text }], ops });
    const x = await w([{ intent: "insert", table: "lunches", set: { amount: "20" } }], "W0");
    const row = x.ops[0].target.row as string;
    const y = await w(
      [{ intent: "correct", table: "lunches", row, ver: x.ops[0].ver, set: { amount: "35" } }],
      "W1",
    );
    await w([{ table: "lunches", row, ver: y.ops[0].ver, revert: { undo: y.seq } }], "W2 undo");
    const src = (
      await s.store.read((tx) =>
        tx.query<{ source_id: string }>(
          "SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq WHERE c.path = 'text' AND c.body LIKE $1",
          ["%W0%"],
        ),
      )
    ).rows[0]?.source_id as string;
    const { binding } = await previewDeletion(s.store, { sources: [src] });
    await confirmDeletion(s.store, anchor, ctx(), { binding, handle: "dc_w0" });
    const e = await w(
      [{ intent: "correct", table: "lunches", row, set: { amount: "50" } }],
      "W9",
    ).then(
      () => undefined,
      (z: unknown) => z,
    );
    expect(e).toMatchObject({
      code: "internal",
      detail: { reason: "not_implemented", kind: "restated_by_pending_deletion" },
    });
    rmSync(dir, { recursive: true, force: true });
  },
  T,
);

it(
  "a state entity: a deletion lists only the span of an undo's item and restates it: a write is refused as not implemented, as restated",
  async () => {
    // The history of the deletion property's seed 777777 (four writes): 1 from 10-01, 9 from
    // 11-03, 2 from 11-01 to the next change, that write undone (awaiting confirmation, high
    // impact). Deleting the third write's source lists the undo item's interval block, which
    // rests on it (09 §3.5 rule 1), and restates that item; its value block is not listed.
    await s.reset();
    const dir = mkdtempSync(join(tmpdir(), "saveslot-write-restated-pending-anchor-"));
    const anchor = openFileAnchorStore(join(dir, "anchor.json"));
    await createTenant(s.store, ctx());
    await schemaDraft(s.store, ctx(), {
      document: {
        slot: "home",
        base_version: null,
        timezone: "UTC",
        tables: [
          {
            name: "plans",
            kind: "base",
            description: "a plan over time",
            time: { type: "state", granularity: "date" },
            fields: [{ name: "v", type: "text", required: true, description: "the plan" }],
          },
        ],
      },
    });
    const w = (ops: unknown[], text: string): Promise<Any> =>
      write(s.store, ctx(), { sv: 1, evidence: [{ kind: "user_message", text }], ops });
    const a = await w(
      [{ intent: "insert", table: "plans", valid_from: "2026-10-01", set: { v: "1" } }],
      "S10",
    );
    const entity = a.ops[0].target.entity as string;
    let ver = a.ops[0].ver as string;
    const b = await w(
      [
        {
          intent: "update",
          table: "plans",
          entity,
          ver,
          valid_from: "2026-11-03",
          set: { v: "9" },
        },
      ],
      "S20",
    );
    ver = b.ops[0].ver;
    const c = await w(
      [
        {
          intent: "update",
          table: "plans",
          entity,
          ver,
          valid_from: "2026-11-01",
          set: { v: "2" },
        },
      ],
      "S30",
    );
    ver = c.ops[0].ver;
    const u = await w([{ table: "plans", entity, ver, revert: { undo: c.seq } }], "S40 undo");
    const src = (
      await s.store.read((tx) =>
        tx.query<{ source_id: string }>(
          "SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq WHERE c.path = 'text' AND c.body LIKE $1",
          ["%S30%"],
        ),
      )
    ).rows[0]?.source_id as string;
    const { binding } = await previewDeletion(s.store, { sources: [src] });
    const d = (await confirmDeletion(s.store, anchor, ctx(), { binding, handle: "dc_s30" })) as Any;
    const listed = await s.store.read((tx) =>
      tx.query<{ path: string }>(
        "SELECT p.path FROM pending_blocks p JOIN log_events e ON e.seq = p.seq WHERE e.op = $1 AND e.type = 'write.base' AND p.deletion_seq = $2 ORDER BY p.path",
        [u.seq, d.seq],
      ),
    );
    expect(listed.rows.map((r) => r.path)).toEqual(["span/f1/0"]);
    const e = await w(
      [{ intent: "update", table: "plans", entity, valid_from: "2026-12-01", set: { v: "7" } }],
      "S50",
    ).then(
      () => undefined,
      (z: unknown) => z,
    );
    expect(e).toMatchObject({
      code: "internal",
      detail: { reason: "not_implemented", kind: "restated_by_pending_deletion" },
    });
    rmSync(dir, { recursive: true, force: true });
  },
  T,
);

it(
  "a row whose item a pending deletion deletes outright, while it restates an item of another row: a write on the first is judged as usual",
  async () => {
    // One source gives a correction of row A and the insert of row B. B's later correction is
    // undone, so its write-back is carried from that insert. Deleting the source takes A's
    // correction away outright (listed, not restated: A is back to its insert) and restates B's
    // write-back. A write on A reads A without the deleted item, which is the state after the
    // deletion: judged as usual, though the deletion restates an item with the same field and index.
    await s.reset();
    const dir = mkdtempSync(join(tmpdir(), "saveslot-write-restated-pending-anchor-"));
    const anchor = openFileAnchorStore(join(dir, "anchor.json"));
    await createTenant(s.store, ctx());
    await schemaDraft(s.store, ctx(), {
      document: {
        slot: "home",
        base_version: null,
        timezone: "UTC",
        tables: [
          {
            name: "lunches",
            kind: "base",
            description: "one row per lunch",
            time: { type: "none" },
            fields: [{ name: "amount", type: "text", required: true, description: "what it cost" }],
          },
        ],
      },
    });
    const w = (ops: unknown[], text: string): Promise<Any> =>
      write(s.store, ctx(), { sv: 1, evidence: [{ kind: "user_message", text }], ops });
    const a0 = await w([{ intent: "insert", table: "lunches", set: { amount: "10" } }], "A0");
    const rowA = a0.ops[0].target.row as string;
    const both = await w(
      [
        {
          intent: "correct",
          table: "lunches",
          row: rowA,
          ver: a0.ops[0].ver,
          set: { amount: "15" },
        },
        { intent: "insert", table: "lunches", set: { amount: "20" } },
      ],
      "S shared",
    );
    const rowB = both.ops[1].target.row as string;
    const b1 = await w(
      [
        {
          intent: "correct",
          table: "lunches",
          row: rowB,
          ver: both.ops[1].ver,
          set: { amount: "35" },
        },
      ],
      "B1",
    );
    await w(
      [{ table: "lunches", row: rowB, ver: b1.ops[0].ver, revert: { undo: b1.seq } }],
      "B2 undo",
    );
    const src = (
      await s.store.read((tx) =>
        tx.query<{ source_id: string }>(
          "SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq WHERE c.path = 'text' AND c.body LIKE $1",
          ["%S shared%"],
        ),
      )
    ).rows[0]?.source_id as string;
    const { binding } = await previewDeletion(s.store, { sources: [src] });
    const d = (await confirmDeletion(s.store, anchor, ctx(), {
      binding,
      handle: "dc_shared",
    })) as Any;
    // The deletion lists A's correction and restates B's write-back, both on f1 index 0.
    const restated = await s.store.read((tx) =>
      tx.query<{ body: string }>(
        "SELECT body FROM log_content WHERE seq = $1 AND path LIKE 'restated/%'",
        [d.seq],
      ),
    );
    const listedA = await s.store.read((tx) =>
      tx.query<{ path: string }>(
        "SELECT p.path FROM pending_blocks p JOIN log_events e ON e.seq = p.seq WHERE e.target_row = $1 AND e.type = 'write.base' AND p.deletion_seq = $2 AND p.path LIKE 'fields/%'",
        [rowA, d.seq],
      ),
    );
    expect(listedA.rows.map((r) => r.path)).toEqual(["fields/f1/0"]);
    expect(restated.rows.map((r) => JSON.parse(r.body))).toMatchObject([{ field: "f1", k: 0 }]);
    const r = await w(
      [{ intent: "correct", table: "lunches", row: rowA, set: { amount: "12" } }],
      "A9",
    );
    expect(r.ops[0].fields.amount).toMatchObject({ result: "applied" });
    rmSync(dir, { recursive: true, force: true });
  },
  T,
);
