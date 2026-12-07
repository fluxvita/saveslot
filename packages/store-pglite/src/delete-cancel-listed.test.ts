// A cancellation bringing back an item whose last restatement another pending deletion lists
// (09 §5.9, "Which items are restated", 1; 03-deletion «撤回与宽限期»). A state entity: an insert
// (#A), an interval revoke at the insert's version, a write over part of it at the same version (a
// candidate: the revoke came after the version it saw), and another write. D3 deletes the insert's
// words and restates the candidate as in effect; D1 deletes the candidate's words; D0 deletes the
// revoke's and lists D3's restatement of the candidate, which it does not give again (the
// candidate is D1's to delete). D1 cancelled brings the candidate back, in effect. Once D0 is
// carried out, D3's restatement is read no more: the cancellation gives the item again, and a
// replay from an empty storage gives the live tables, before and after D3 and D0 are carried out.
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
  reconcileLog,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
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

describe("a cancellation bringing back an item whose last restatement another pending deletion lists", () => {
  it(
    "the cancellation gives it again: a replay gives the live tables before and after the others are carried out",
    async () => {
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
              `SELECT s.source_id FROM sources s JOIN content c ON c.seq = s.seq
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
        return r.deletion.id as string;
      };
      const d3 = await deleteSaid("the budget is 1 from october");
      const d1 = await deleteSaid("2 from the third to the fifth");
      const d0 = await deleteSaid("no budget in the first week of november");
      await resolve(s.store, ctx(), { id: d1, decision: "cancel" } as never, { anchor } as never);
      expect(await replays()).toEqual({ whole: [], batch1: [] });

      for (const id of [d3, d0]) {
        await executeDeletion(s.store, anchor, {
          tenant: TENANT as never,
          id,
          now: ctx().now as never,
        });
      }
      expect(await replays()).toEqual({ whole: [], batch1: [] });
    },
    T,
  );
});
