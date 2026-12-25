// A deletion that clears a conflict while two of its candidates, written by two writes, stay high
// impact: each write turns awaiting confirmation in an item of its own, with its own proposal
// (01-objects «Targets and merging»: no merging of awaiting items; 09-event-format §4.4: one
// `item.created` a write; 03-deletion «After a conflict disappears»), and the preview and the
// receipt list both (03-deletion «What the preview and the receipt must state»). Cancelling it
// puts both back as candidates of the conflict item. Real write and deletion paths. Fictional data.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  appendDeletion,
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  importIntoStaging,
  pending,
  planDeletionOf,
  previewDeletion,
  type ReadTx,
  reconcileLog,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { registerActors } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { bodyOf, exportFileOf } from "./testing/export-file.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const T = 120_000;
const TENANT = `tn_${"8".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const A = `ci_${"2".repeat(26)}`;

let s: ReusableStore;
let scratch: ReusableStore;
let anchor: AnchorStore;
let dir: string;
let minute = 0;
const ctx = (actor: string = USER) =>
  createOpsContext({
    tenant: TENANT,
    actor,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-11-10T0${Math.floor(++minute / 60) % 10}:${String(minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });
const w = (ops: unknown[], evidence: string): Promise<Any> =>
  write(s.store, ctx(A), { sv: 1, evidence: [{ kind: "user_message", text: evidence }], ops });
const rows = async (sql: string, p: unknown[] = []) =>
  (await s.store.read((tx: ReadTx) => tx.query(sql, p as never))).rows as Any[];
const sourceId = async (text: string) =>
  (
    await rows(
      `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
       WHERE c.path = 'text' AND c.body LIKE $1`,
      [`%${text}%`],
    )
  )[0]?.source_id as string;
const replaysTheSame = async () => {
  await scratch.reset();
  expect((await reconcileLog({ live: s.store, scratch: scratch.store })).mismatches).toEqual([]);
};

beforeAll(async () => {
  s = await openReusable("saveslot-awaiting-successors-");
  scratch = await openReusable("saveslot-awaiting-successors-scratch-");
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  dir = mkdtempSync(join(tmpdir(), "saveslot-awaiting-successors-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await registerActors(s.store, [A]);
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
          fields: [{ name: "note", type: "text", description: "a note" }],
        },
      ],
    },
  });
}, T);
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/**
 * 3 on [11-05, 11-11); 5 on [11-05, 11-09); 9 on [11-03, 11-05); then two writes of 9 that saw only
 * the first, on [11-01, 11-07) and [11-05, 11-07): candidates of one conflict item (the second
 * write changed their interval since). Their seqs, and the conflict item.
 */
async function history(): Promise<{ wide: number; narrow: number; conflict: string }> {
  const first = await w(
    [
      {
        intent: "insert",
        table: "plans",
        valid_from: "2026-11-05",
        valid_to: "2026-11-11",
        set: { note: "3" },
      },
    ],
    "three",
  );
  const entity = first.ops[0].target.entity as string;
  const seen = first.ops[0].ver as string;
  const upd = (from: string, to: string, note: string, ver?: string) => ({
    intent: "update",
    table: "plans",
    entity,
    ...(ver !== undefined ? { ver } : {}),
    valid_from: from,
    valid_to: to,
    set: { note },
  });
  await w([upd("2026-11-05", "2026-11-09", "5")], "five");
  await w([upd("2026-11-03", "2026-11-05", "9")], "nine early");
  const wide = await w([upd("2026-11-01", "2026-11-07", "9", seen)], "nine wide");
  const narrow = await w([upd("2026-11-05", "2026-11-07", "9", seen)], "nine narrow");
  const conflict = wide.pending?.[0]?.id as string;
  expect(wide.pending?.[0]?.type).toBe("conflict");
  expect(narrow.pending?.[0]?.id).toBe(conflict);
  // The operations' seqs.
  return { wide: wide.seq, narrow: narrow.seq, conflict };
}

describe("two candidates of one conflict item turned awaiting by a deletion", () => {
  it(
    "an item each, with its own proposal; the preview and the receipt list both",
    async () => {
      const h = await history();
      // The writes' `write.base` events: what `now_awaiting` and `origin_event` name.
      const base = async (op: number) =>
        Number(
          (await rows("SELECT seq FROM log_events WHERE type = 'write.base' AND op = $1", [op]))[0]
            ?.seq,
        );
      const writes = [await base(h.wide), await base(h.narrow)];
      const p = (await previewDeletion(s.store, { sources: [await sourceId("five")] })) as Any;
      const seqs = (r: Any) => r.now_awaiting.map((x: Any) => x.seq);
      expect(seqs(p.preview)).toEqual(writes);
      expect(p.preview.now_awaiting_total).toBe(2);
      const receipt = (await confirmDeletion(s.store, anchor, ctx(), {
        binding: p.binding,
        handle: "dc_two",
      })) as Any;
      expect(seqs(receipt)).toEqual(writes);
      expect(receipt.now_awaiting_total).toBe(2);
      const opened = receipt.now_awaiting.map((x: Any) => x.item.id);
      expect(new Set(opened).size).toBe(2);
      for (const x of p.preview.now_awaiting) expect(x.from_item).toBe(h.conflict);
      // Each item's origin is its write, its proposal that write's interval.
      const created = await rows(
        `SELECT c.body FROM log_events e JOIN log_content c ON c.seq = e.seq
         WHERE e.type = 'item.created' AND c.path = 'target' AND e.seq > $1 ORDER BY e.seq`,
        [h.narrow],
      );
      expect(created.map((x) => JSON.parse(x.body).origin_event)).toEqual(writes);
      const proposals = await Promise.all(
        opened.map(async (id: string) => {
          const d = (await pending(s.store, ctx(), { id })) as Any;
          return [d.origin?.seq ?? d.proposal?.seq, d.proposal?.valid];
        }),
      );
      expect(proposals.map((x) => x[1])).toEqual([
        expect.objectContaining({ valid_from: "2026-11-01", valid_to: "2026-11-07" }),
        expect.objectContaining({ valid_from: "2026-11-05", valid_to: "2026-11-07" }),
      ]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "cancelled: both back as candidates of the conflict item, both successors closed",
    async () => {
      const h = await history();
      const p = (await previewDeletion(s.store, { sources: [await sourceId("five")] })) as Any;
      const receipt = (await confirmDeletion(s.store, anchor, ctx(), {
        binding: p.binding,
        handle: "dc_two",
      })) as Any;
      await resolve(
        s.store,
        ctx(),
        { id: receipt.deletion.id, decision: "cancel" } as never,
        { anchor } as never,
      );
      const states = await rows("SELECT id, state FROM pending_items ORDER BY id");
      const of = new Map(states.map((x) => [x.id, x.state]));
      expect(of.get(h.conflict)).toBe("open");
      for (const x of receipt.now_awaiting) expect(of.get(x.item.id)).toBe("superseded");
      const conflict = (await pending(s.store, ctx(), { id: h.conflict })) as Any;
      expect(conflict.candidates.map((c: Any) => c.seq)).toEqual([h.wide, h.narrow]);
      await replaysTheSame();
    },
    T,
  );

  describe("a log written before, with one item for the two writes", () => {
    const OLD = `pi_${"7".repeat(16)}`;
    const base = async (op: number) =>
      Number(
        (await rows("SELECT seq FROM log_events WHERE type = 'write.base' AND op = $1", [op]))[0]
          ?.seq,
      );
    /**
     * The deletion of "five" as releases before this one wrote it: both writes restated awaiting, the
     * one item opened for the earlier only (its `item.created` the same as now; the later's left
     * out), with its registry entry as a confirmation leaves it (pending). The two writes' events.
     */
    async function oldDeletion(): Promise<{ ops: [number, number]; conflict: string }> {
      const h = await history();
      const wide = await base(h.wide);
      const narrow = await base(h.narrow);
      const five = Number(
        (
          await rows(
            `SELECT s.seq FROM sources s JOIN log_content c ON c.seq = s.seq
             WHERE c.path = 'text' AND c.body LIKE '%five%'`,
          )
        )[0]?.seq,
      );
      const due = "2026-11-11T09:00:00.000Z";
      const entry = await s.store.write(async (tx) => {
        const slot = (await tx.query<{ id: string }>("SELECT id FROM slots WHERE name = 'home'"))
          .rows[0]?.id as string;
        const plan = await planDeletionOf(tx, { slot, sources: [five as never] });
        const old = {
          ...plan,
          itemEvents: (newId: () => string) =>
            plan.itemEvents(newId).map((x) => ({
              ...x,
              events: x.events.filter(
                (e: Any) => e.type !== "item.created" || e.blocks.target.origin_event !== narrow,
              ),
              opened: x.opened.filter((o) => o.origin !== narrow),
            })),
        };
        const { seq } = await appendDeletion(
          tx,
          old as never,
          {
            id: OLD,
            dueAt: due,
            actor: USER as never,
            now: "2026-11-10T09:00:00.000Z" as never,
            newId: (() => {
              let n = 0;
              return () => `pi_${String(++n).padStart(16, "0")}`;
            })(),
          } as never,
        );
        return {
          deletion: OLD as never,
          kind: "privacy" as const,
          state: "pending" as const,
          dueAt: due as never,
          confirmedSeq: seq,
          sources: [...plan.sources],
          positions: plan.positions.map((x) => ({ seq: x.seq, path: x.path })) as never,
        };
      });
      await anchor.putDeletion(TENANT as never, entry as never);
      const created = await rows(
        `SELECT c.body FROM log_events e JOIN log_content c ON c.seq = e.seq
         WHERE e.type = 'item.created' AND c.path = 'target' AND e.seq > $1`,
        [entry.confirmedSeq],
      );
      expect(created.map((x) => JSON.parse(x.body).origin_event)).toEqual([wide]);
      return { ops: [h.wide, h.narrow], conflict: h.conflict };
    }
    const awaitingItems = async (store: ReusableStore["store"]) =>
      store.read(
        async (tx: ReadTx) =>
          (
            await tx.query(
              "SELECT id, state FROM pending_items WHERE type = 'awaiting_confirmation' ORDER BY id",
            )
          ).rows as Any[],
      );

    it(
      "replayed from empty and imported as written",
      async () => {
        await oldDeletion();
        await replaysTheSame();
        await scratch.reset();
        const staged = await importIntoStaging({
          staging: scratch.store,
          body: bodyOf(await exportFileOf(s.store, TENANT)),
        });
        expect(staged.placeholders).toEqual([]);
        expect((await awaitingItems(scratch.store)).map((x) => x.state)).toEqual(["open"]);
      },
      T,
    );

    it(
      "cancelled by this release: both writes back as candidates, the one item closed",
      async () => {
        const o = await oldDeletion();
        const [item] = await awaitingItems(s.store);
        await resolve(
          s.store,
          ctx(),
          { id: OLD, decision: "cancel" } as never,
          { anchor } as never,
        );
        expect(await awaitingItems(s.store)).toEqual([{ id: item.id, state: "superseded" }]);
        const reason = await rows(
          `SELECT c.body FROM log_events e JOIN log_content c ON c.seq = e.seq
           WHERE e.type = 'item.superseded' AND c.path = 'target' AND c.body LIKE $1`,
          [`%${item.id}%`],
        );
        expect(reason.map((x) => JSON.parse(x.body).reason)).toEqual(["deletion_cancelled"]);
        const conflict = (await pending(s.store, ctx(), { id: o.conflict })) as Any;
        expect(conflict.candidates.map((c: Any) => c.seq)).toEqual(o.ops);
        await replaysTheSame();
      },
      T,
    );

    it(
      "carried out by this release at its expiry: the one item left as it is",
      async () => {
        await oldDeletion();
        const [item] = await awaitingItems(s.store);
        await executeDeletion(s.store, anchor, {
          tenant: TENANT as never,
          id: OLD,
          now: "2026-11-12T00:00:00.000Z",
        } as never);
        const done = await rows("SELECT state FROM deletions WHERE id = $1", [OLD]);
        expect(done).toEqual([{ state: "executed" }]);
        expect(await awaitingItems(s.store)).toEqual([item]);
        await replaysTheSame();
      },
      T,
    );
  });
});
