// A cancellation bringing back an item, its conflict item with it, while another pending deletion
// lists entries that item uses (07-scope «Cancellations in this version»:
// `items_restored`). A state entity: an insert (#A), an interval revoke at the insert's version, a
// write over part of it at the same version (a candidate: the revoke came after the version it
// saw), and another write. D3 deletes the insert's words and restates the candidate as in effect;
// D1 deletes the candidate's words; D0 deletes the revoke's. D0 and D3, pending, list entries the
// conflict item uses (its previous value as the merge gave it, its current values and impact as the
// refresh gave them), the item closed then. Cancelling D1 would put the item back open; carried out,
// D0 and D3 would clear those entries and leave the open item without them. This version does not
// give a restored item's entries again: the cancellation is refused whole. With D0 cancelled first,
// D3 lists no entry the item uses now (the refresh no longer gives the previous value it lists),
// and the cancellation goes through. Fictional names.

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
  reconcileLog,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 180_000;
const TENANT = `tn_${"3".repeat(26)}`;

let s: ReusableStore;
let scratch: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let minute = 0;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: `u_${"1".repeat(26)}`,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-11-10T08:${String(++minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

beforeAll(async () => {
  s = await openReusable("saveslot-cancel-listed-");
  scratch = await openReusable("saveslot-cancel-listed-scratch-");
  dir = mkdtempSync(join(tmpdir(), "saveslot-cancel-listed-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
  rmSync(dir, { recursive: true, force: true });
}, T);

/** The live tables against a replay from empty storage, in one batch and one operation per batch. */
const replays = async () => {
  const out: Record<string, unknown> = {};
  for (const batch of [undefined, 1]) {
    await scratch.reset();
    const r = await reconcileLog({
      live: s.store,
      scratch: scratch.store,
      ...(batch !== undefined ? { batch } : {}),
    });
    out[batch === undefined ? "whole" : "batch1"] = r.mismatches;
  }
  return out;
};

/** The history: the entity's four writes, then D3, D1 and D0 confirmed in turn. */
async function history() {
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: {
      slot: "home",
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "budget",
          kind: "base",
          description: "the budget over time",
          time: { type: "state", granularity: "date" },
          fields: [
            { name: "amount", type: "text", required: true, description: "how much" },
            { name: "note", type: "text", description: "a note" },
          ],
        },
      ],
    },
  });
  let k = 0;
  const say = (op: Any, text: string): Promise<Any> =>
    write(s.store, ctx(), {
      sv: 1,
      idempotency_key: `k${++k}`,
      evidence: [{ kind: "user_message", text }],
      ops: [op],
    });
  const a = await say(
    {
      intent: "insert",
      table: "budget",
      valid_from: "2026-10-01",
      valid_to: "open",
      set: { amount: "1", note: "a" },
    },
    "the budget is 1 from october",
  );
  const entity = a.ops[0].target.entity as string;
  const seen = a.ops[0].ver as string;
  await say(
    {
      intent: "revoke",
      table: "budget",
      entity,
      ver: seen,
      valid_from: "2026-11-01",
      valid_to: "2026-11-07",
    },
    "no budget in the first week of november",
  );
  // At the insert's version, after the revoke: a candidate.
  const candidate = await say(
    {
      intent: "update",
      table: "budget",
      entity,
      ver: seen,
      valid_from: "2026-11-03",
      valid_to: "2026-11-05",
      set: { amount: "2", note: "b" },
    },
    "2 from the third to the fifth",
  );
  expect(candidate.pending?.map((x: Any) => x.type)).toEqual(["conflict"]);
  await say(
    {
      intent: "update",
      table: "budget",
      entity,
      ver: seen,
      valid_from: "2026-11-01",
      valid_to: "open",
      set: { amount: "9" },
    },
    "9 from november",
  );

  let h = 0;
  const deleteSaid = async (text: string) => {
    const id = (
      await s.store.read((tx: ReadTx) =>
        tx.query<{ source_id: string }>(
          `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
              WHERE c.path = 'text' AND c.body LIKE $1`,
          [`%${JSON.stringify(text)}%`],
        ),
      )
    ).rows[0]?.source_id as string;
    const { binding } = await previewDeletion(s.store, { sources: [id] });
    const r: Any = await confirmDeletion(s.store, anchor, ctx(), {
      binding,
      handle: `dc_${++h}`,
    });
    return { id: r.deletion.id as string, seq: r.seq as number };
  };
  const d3 = await deleteSaid("the budget is 1 from october");
  const d1 = await deleteSaid("2 from the third to the fifth");
  const d0 = await deleteSaid("no budget in the first week of november");
  const blocks = (seq: number) =>
    s.store.read(
      async (tx: ReadTx) =>
        (
          await tx.query<{ path: string; body: string }>(
            "SELECT path, body FROM log_content WHERE seq = $1 AND body IS NOT NULL",
            [seq],
          )
        ).rows,
    );
  const restatedOf = async (seq: number) =>
    (await blocks(seq))
      .filter((x) => /^restated\/\d+$/.test(x.path))
      .map((x) => ({ path: x.path, event: (JSON.parse(x.body) as { event: number }).event }));
  const base = (
    await s.store.read((tx: ReadTx) =>
      tx.query<{ seq: unknown }>(
        "SELECT seq FROM log_events WHERE type = 'write.base' AND op = $1",
        [candidate.seq],
      ),
    )
  ).rows.map((x) => Number(x.seq))[0] as number;
  const lastCancellation = async () =>
    (
      await s.store.read((tx: ReadTx) =>
        tx.query<{ seq: unknown }>(
          "SELECT max(seq) AS seq FROM log_events WHERE type = 'deletion.cancelled'",
        ),
      )
    ).rows.map((x) => Number(x.seq))[0] as number;
  const cancel = (id: string) =>
    resolve(s.store, ctx(), { id, decision: "cancel" } as never, { anchor } as never);
  const carryOut = async (...ds: { id: string }[]) => {
    for (const { id } of ds)
      await executeDeletion(s.store, anchor, {
        tenant: TENANT as never,
        id,
        now: ctx().now as never,
      });
  };
  const tail = async () =>
    (
      await s.store.read((tx: ReadTx) =>
        tx.query<{ seq: unknown }>("SELECT max(seq) AS seq FROM log_events"),
      )
    ).rows.map((x) => Number(x.seq))[0] as number;
  const refusal = async (id: string) => {
    try {
      await cancel(id);
    } catch (e) {
      const x = e as Any;
      named = x?.detail?.deletions;
      return [x?.code, x?.detail?.reason, x?.detail?.kind];
    }
    return undefined;
  };
  let named: readonly string[] | undefined;
  return {
    d0,
    d1,
    d3,
    base,
    blocks,
    restatedOf,
    lastCancellation,
    cancel,
    carryOut,
    tail,
    refusal,
    /** The deletions the last refusal named to cancel first. */
    named: () => named,
  };
}

describe("a cancellation bringing back an item whose entries other pending deletions list", () => {
  beforeEach(async () => {
    await s.reset();
    rmSync(dir, { recursive: true, force: true });
    dir = mkdtempSync(join(tmpdir(), "saveslot-cancel-listed-anchor-"));
    anchor = openFileAnchorStore(join(dir, "anchor.json"));
  }, T);

  it(
    "D1 cancelled with D0 and D3 pending: refused, nothing written; replays agree before and after D3 and D0 are carried out",
    async () => {
      const { d0, d1, d3, carryOut, tail, refusal } = await history();
      const at = await tail();
      expect(await refusal(d1.id)).toEqual(["internal", "not_implemented", "items_restored"]);
      expect(await tail()).toBe(at);
      expect(await replays()).toEqual({ whole: [], batch1: [] });
      await carryOut(d3, d0);
      expect(await replays()).toEqual({ whole: [], batch1: [] });
    },
    T,
  );

  it(
    "D0, confirmed after D1, named by the refusal: cancelled first, D1's cancellation goes through",
    async () => {
      const { d0, d1, refusal, named } = await history();
      await refusal(d1.id);
      expect(named()).toEqual([d0.id]);
      for (const id of [d0.id, d1.id]) expect(await refusal(id)).toBeUndefined();
      expect(await replays()).toEqual({ whole: [], batch1: [] });
    },
    T,
  );

  it(
    "D0 cancelled first: D3 lists none of the entries the item uses now, so D1's cancellation goes through",
    async () => {
      // D3 lists the merge's previous value, which the refresh after it no longer gives (a group
      // is given whole every time), and earlier blocks of the item: none the item uses now. With
      // D0 cancelled, its list no longer counts: D3's restatement of the candidate is readable
      // again and already gives it as the replay does, so the cancellation restates nothing for
      // it. Carried out, D3 leaves the item its entries.
      const { d0, d1, d3, base, restatedOf, lastCancellation, cancel, carryOut } = await history();
      expect((await restatedOf(d3.seq)).filter((x) => x.event === base).length).toBeGreaterThan(0);
      await cancel(d0.id);
      await cancel(d1.id);
      const cancellation = await lastCancellation();
      expect((await restatedOf(cancellation)).filter((x) => x.event === base)).toEqual([]);
      expect(await replays()).toEqual({ whole: [], batch1: [] });
      await carryOut(d3);
      expect(await replays()).toEqual({ whole: [], batch1: [] });
    },
    T,
  );
});

// 09-event-format §5.9 «Which items are restated», item 1, its block as written: an item a
// cancellation brings back whose block last given is its block as written, which another pending
// deletion lists through a dep. A state entity:
// - #0 inserts it;
// - #1 sets 1 from 10-01;
// - #2, at #0's version, 9 from 11-03: a candidate against #1;
// - #3 2 from 11-01 to the next change, open as written (#2 is no change);
// - #4 from 10-15 to the next change, [10-15, 11-01) as written, resting on #3: a write of 4, or a
//   revoke of the entity.
// D_a deletes #4's words. D_b deletes #1's: #2 takes effect, #3 is restated over [11-01, 11-03),
// and D_b lists #4's block as written through its dep on #3, without restating #4, away then.
// Cancelling D_a brings #4 back, its judgement that of its block as written; it is restated all the
// same, or once D_b is carried out a replay from an empty storage stops at the cancellation.
async function asWritten(fourth: "write" | "revoke") {
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: {
      slot: "home",
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "budget",
          kind: "base",
          description: "the budget over time",
          time: { type: "state", granularity: "date" },
          fields: [
            { name: "amount", type: "text", required: true, description: "how much" },
            { name: "note", type: "text", description: "a note" },
          ],
        },
      ],
    },
  });
  let k = 0;
  const say = (op: Any, text: string): Promise<Any> =>
    write(s.store, ctx(), {
      sv: 1,
      idempotency_key: `w${++k}`,
      evidence: [{ kind: "user_message", text }],
      ops: [op],
    });
  const zero = await say(
    { intent: "insert", table: "budget", valid_from: "2026-09-01", set: { amount: "0" } },
    "0 from september",
  );
  const entity = zero.ops[0].target.entity as string;
  const one = await say(
    {
      intent: "update",
      table: "budget",
      entity,
      ver: zero.ops[0].ver,
      valid_from: "2026-10-01",
      valid_to: "open",
      set: { amount: "1" },
    },
    "1 from october",
  );
  const two = await say(
    {
      intent: "update",
      table: "budget",
      entity,
      ver: zero.ops[0].ver,
      valid_from: "2026-11-03",
      valid_to: "open",
      set: { amount: "9" },
    },
    "9 from the third",
  );
  expect(two.pending?.map((x: Any) => x.type)).toEqual(["conflict"]);
  const three = await say(
    {
      intent: "update",
      table: "budget",
      entity,
      ver: one.ops[0].ver,
      valid_from: "2026-11-01",
      valid_to: "next_change",
      set: { amount: "2" },
    },
    "2 from november",
  );
  const four = await say(
    fourth === "write"
      ? {
          intent: "update",
          table: "budget",
          entity,
          ver: three.ops[0].ver,
          valid_from: "2026-10-15",
          valid_to: "next_change",
          set: { amount: "4" },
        }
      : {
          intent: "revoke",
          table: "budget",
          entity,
          ver: three.ops[0].ver,
          valid_from: "2026-10-15",
          valid_to: "next_change",
        },
    "the fourth, from the fifteenth",
  );
  const base = (
    await s.store.read((tx: ReadTx) =>
      tx.query<{ seq: unknown }>(
        "SELECT seq FROM log_events WHERE type = 'write.base' AND op = $1",
        [four.seq],
      ),
    )
  ).rows.map((x) => Number(x.seq))[0] as number;
  let h = 0;
  const deleteSaid = async (text: string) => {
    const id = (
      await s.store.read((tx: ReadTx) =>
        tx.query<{ source_id: string }>(
          `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
              WHERE c.path = 'text' AND c.body LIKE $1`,
          [`%${JSON.stringify(text)}%`],
        ),
      )
    ).rows[0]?.source_id as string;
    const { binding } = await previewDeletion(s.store, { sources: [id] });
    const r: Any = await confirmDeletion(s.store, anchor, ctx(), {
      binding,
      handle: `dc_w${++h}`,
    });
    return { id: r.deletion.id as string, seq: r.seq as number };
  };
  const da = await deleteSaid("the fourth, from the fifteenth");
  const db = await deleteSaid("1 from october");
  await resolve(s.store, ctx(), { id: da.id, decision: "cancel" } as never, { anchor } as never);
  const cancellation = (
    await s.store.read((tx: ReadTx) =>
      tx.query<{ seq: unknown }>(
        "SELECT max(seq) AS seq FROM log_events WHERE type = 'deletion.cancelled'",
      ),
    )
  ).rows.map((x) => Number(x.seq))[0] as number;
  const restatedFour = (
    await s.store.read((tx: ReadTx) =>
      tx.query<{ body: string }>(
        "SELECT body FROM log_content WHERE seq = $1 AND path LIKE 'restated/%' AND body IS NOT NULL",
        [cancellation],
      ),
    )
  ).rows
    .map((x) => JSON.parse(x.body) as { event: number; valid?: unknown })
    .filter((x) => x.event === base);
  return { db, restatedFour };
}

describe("an item a cancellation brings back, its block as written listed by another pending deletion", () => {
  beforeEach(async () => {
    await s.reset();
    rmSync(dir, { recursive: true, force: true });
    dir = mkdtempSync(join(tmpdir(), "saveslot-cancel-listed-anchor-"));
    anchor = openFileAnchorStore(join(dir, "anchor.json"));
  }, T);

  for (const fourth of ["write", "revoke"] as const)
    it(
      `${fourth === "write" ? "a field" : "existence, a revoke with an interval"}: restated by the cancellation; replays the same before and after the other is carried out`,
      async () => {
        const { db, restatedFour } = await asWritten(fourth);
        expect(restatedFour).toEqual([
          expect.objectContaining({ valid: { from: "2026-10-15", to: "2026-11-01" } }),
        ]);
        expect(await replays()).toEqual({ whole: [], batch1: [] });
        await executeDeletion(s.store, anchor, {
          tenant: TENANT as never,
          id: db.id,
          now: ctx().now as never,
        });
        expect(await replays()).toEqual({ whole: [], batch1: [] });
      },
      T,
    );
});
