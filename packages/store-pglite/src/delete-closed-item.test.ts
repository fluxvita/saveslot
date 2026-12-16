// A deletion that puts in effect a write whose item was closed before, for another reason than a
// deletion (a later write that read the item: `overwritten`). No person's decision is on it, so the
// replay judges it again (03-deletion «Deviation 1: human decisions are carried out as recorded.»); the preview and the receipt
// list it in `now_effective`, its item staying superseded. Fictional names.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  confirmDeletion,
  createOpsContext,
  createTenant,
  type DeletionBinding,
  previewDeletion,
  type ReadTx,
  reconcileLog,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"3".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const BUDGET = {
  name: "budget",
  kind: "base",
  description: "the monthly budget over time",
  time: { type: "state", granularity: "date" },
  fields: [{ name: "amount", type: "text", required: true, description: "how much" }],
};
const ENTITIES = {
  name: "entities",
  kind: "base",
  description: "entities over time",
  time: { type: "state", granularity: "date" },
  fields: [
    { name: "b", type: "text", required: true, description: "b" },
    { name: "c", type: "text", description: "c" },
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
const w = (ops: unknown[], evidence: string): Promise<Any> =>
  write(s.store, ctx(), {
    sv: 1,
    evidence: [{ kind: "user_message", text: evidence }],
    ops,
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
/** The event of a request's write (`write.base`): `now_effective` lists writes by it. */
const eventOf = (r: Any) =>
  s.store.read(async (tx: ReadTx) => {
    const q = await tx.query<{ seq: string }>(
      "SELECT seq FROM log_events WHERE op = $1 AND type = 'write.base'",
      [r.seq],
    );
    return Number(q.rows[0]?.seq);
  });
const items = () =>
  s.store.read(
    async (tx) =>
      (
        await tx.query<{ id: string; state: string }>(
          "SELECT id, state FROM pending_items ORDER BY id",
        )
      ).rows,
  );
const confirm = (binding: DeletionBinding) =>
  confirmDeletion(s.store, anchor, ctx(), { binding, handle: "dc_test" });

beforeAll(async () => {
  s = await openReusable("saveslot-closed-item-");
  scratch = await openReusable("saveslot-closed-item-scratch-");
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  dir = mkdtempSync(join(tmpdir(), "saveslot-closed-item-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version: null, timezone: "UTC", tables: [BUDGET, ENTITIES] },
  });
}, T);
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("a write put in effect whose item was closed before", () => {
  it(
    "a candidate, its item overwritten: the value it conflicted with deleted, it is listed as put in effect",
    async () => {
      // #1 5000 from 10-01; #2 (seen #1) 4000 on [11-10, 11-20); #3 (seen #1) 3000 on
      // [11-01, 12-01): a candidate against #2. #4, by a writer that read the item, 2000 on
      // [11-10, 11-20): the item superseded (overwritten). #2's words deleted: #3 takes effect on
      // [11-01, 11-10) and [11-20, 12-01), where #4 changed nothing.
      const r1 = await w(
        [{ intent: "insert", table: "budget", valid_from: "2026-10-01", set: { amount: "5000" } }],
        "budget is 5000 from october",
      );
      const entity = r1.ops[0].target.entity as string;
      const ver = r1.ops[0].ver;
      const upd = (from: string, to: string, amount: string, v: string) => ({
        intent: "update",
        table: "budget",
        entity,
        ver: v,
        valid_from: from,
        valid_to: to,
        set: { amount },
      });
      await w([upd("2026-11-10", "2026-11-20", "4000", ver)], "4000 for ten days");
      const r3 = await w([upd("2026-11-01", "2026-12-01", "3000", ver)], "3000 in november");
      const [item] = await items();
      await w([upd("2026-11-10", "2026-11-20", "2000", r3.ops[0].ver)], "2000 for two weeks");
      expect(await items()).toEqual([{ id: item?.id, state: "superseded" }]);
      const { preview, binding } = await previewDeletion(s.store, {
        sources: [await sourceId("4000 for ten days")],
      });
      expect(JSON.stringify(preview.rows)).toContain('"3000"');
      const listed = [{ seq: await eventOf(r3), item: item?.id, item_becomes: "superseded" }];
      expect(preview.now_effective).toMatchObject(listed);
      expect(preview.now_effective_total).toBe(1);
      const receipt = await confirm(binding);
      expect(receipt.now_effective).toMatchObject(listed);
      expect(await items()).toEqual([{ id: item?.id, state: "superseded" }]);
      // The same handle again: counted from the log, the list omitted.
      const again: Any = await confirm(binding);
      expect([again.replayed, again.now_effective_total]).toEqual([true, 1]);
      expect(again.omitted).toContain("lists");
      await scratch.reset();
      expect((await reconcileLog({ live: s.store, scratch: scratch.store })).mismatches).toEqual(
        [],
      );
    },
    T,
  );

  it(
    "an awaiting undo, its item overwritten: the write it would hide deleted, it is listed as put in effect",
    async () => {
      const e = await w(
        [{ intent: "insert", table: "entities", valid_from: "2026-11-01", set: { b: "x" } }],
        "entity from november",
      );
      const entity = e.ops[0].target.entity as string;
      const op = (extra: Record<string, unknown>, ver: string | undefined, text: string) =>
        w([{ table: "entities", entity, ...(ver !== undefined ? { ver } : {}), ...extra }], text);
      const span = { valid_from: "2026-11-03", valid_to: "2026-11-05" };
      const v = await op({ intent: "revoke", ...span }, e.ops[0].ver, "gone for two days");
      const r = await op({ revert: { undo: v.seq } }, undefined, "not gone after all");
      const later = await op(
        { intent: "update", ...span, set: { c: "later" } },
        r.ops[0].ver,
        "c is later",
      );
      const u = await op({ revert: { undo: r.seq } }, undefined, "gone after all");
      const [item] = await items();
      expect(u.pending).toMatchObject([{ id: item?.id, type: "awaiting_confirmation" }]);
      // A revoke by a writer that read the item: the item superseded (overwritten).
      await op({ intent: "revoke", ...span }, later.ops[0].ver, "gone again");
      expect(await items()).toEqual([{ id: item?.id, state: "superseded" }]);
      // "c is later" deleted: the undo hides nothing, so it is of no high impact and takes effect at
      // its own number (03-deletion «High-impact (recomputed)»).
      const { preview, binding } = await previewDeletion(s.store, {
        sources: [await sourceId("c is later")],
      });
      const listed = [{ seq: await eventOf(u), item: item?.id, item_becomes: "superseded" }];
      expect(preview.now_effective).toMatchObject(listed);
      const receipt = await confirm(binding);
      expect(receipt.now_effective).toMatchObject(listed);
      const again: Any = await confirm(binding);
      expect([again.replayed, again.now_effective_total]).toEqual([true, 1]);
      await scratch.reset();
      expect((await reconcileLog({ live: s.store, scratch: scratch.store })).mismatches).toEqual(
        [],
      );
    },
    T,
  );

  it(
    "one write a candidate on b and on c, two items, b's overwritten: c put in effect counts once, resent too",
    async () => {
      // #e b x, c y from 10-01; W1 (seen #e) b 1 and W2 (seen #e) c 1 from 11-01; W3 (seen #e)
      // b 3, c 3 from 11-01: a candidate on b and one on c, two items. W4, having read the b
      // item, b 4: that item superseded (overwritten). W2's words deleted: W3's c takes effect,
      // its item superseded by the deletion; its b stays a candidate in a closed item. Counted
      // once in the preview, the receipt and the resent confirmation: W3's restatement in effect
      // is on c, not b (matched by event and target, not by event).
      const e = await w(
        [
          {
            intent: "insert",
            table: "entities",
            valid_from: "2026-10-01",
            set: { b: "x", c: "y" },
          },
        ],
        "b x and c y from october",
      );
      const entity = e.ops[0].target.entity as string;
      const upd = (set: Record<string, string>, ver: string, text: string) =>
        w(
          [{ intent: "update", table: "entities", entity, ver, valid_from: "2026-11-01", set }],
          text,
        );
      await upd({ b: "1" }, e.ops[0].ver, "b 1 from november");
      await upd({ c: "1" }, e.ops[0].ver, "c 1 from november");
      const w3 = await upd({ b: "3", c: "3" }, e.ops[0].ver, "b 3 and c 3 from november");
      expect([w3.ops[0].fields.b, w3.ops[0].fields.c].map((x: Any) => (x[0] ?? x).result)).toEqual([
        "candidate",
        "candidate",
      ]);
      const open = await items();
      expect(open.map((x) => x.state)).toEqual(["open", "open"]);
      await upd({ b: "4" }, w3.ops[0].ver, "b 4 from november");
      expect((await items()).map((x) => x.state).sort()).toEqual(["open", "superseded"]);
      const { preview, binding } = await previewDeletion(s.store, {
        sources: [await sourceId("c 1 from november")],
      });
      expect(preview.now_effective.map((x: Any) => x.seq)).toEqual([await eventOf(w3)]);
      const receipt = await confirm(binding);
      expect(receipt.now_effective_total).toBe(1);
      const again: Any = await confirm(binding);
      expect([again.replayed, again.now_effective_total]).toEqual([true, 1]);
    },
    T,
  );
});
