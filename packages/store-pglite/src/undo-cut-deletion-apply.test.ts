// Issue #1229: an undo whose write-back is cut short by a later write of another connection, then
// a deletion of that later write. The write-back, restated, then gives the field no value both in
// a gap of the entity and where the entity exists; the deletion is confirmed and carried out, and
// a cancellation that brings such a shape back applies too (09 §5.9: the gap is the existence
// gaps' to give, no segment of a field is listed there). Real write, undo, policy and deletion
// paths. Fictional IDs and values.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  cancelDeletion,
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  policySet,
  previewDeletion,
  query,
  type ReadTx,
  reconcileLog,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { registerActors } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"7".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const A = `ci_${"2".repeat(26)}`;
const B = `ci_${"3".repeat(26)}`;
const C = `ci_${"4".repeat(26)}`;

const PLANS = {
  name: "plans",
  kind: "base",
  description: "a plan over time",
  time: { type: "state", granularity: "date" },
  fields: [
    { name: "title", type: "text", description: "what" },
    { name: "note", type: "text", description: "more" },
  ],
};

let s: ReusableStore;
let scratch: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let minute = 0;
let handles = 0;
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
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
let last: string | undefined;
/** Each op carries the version the row was last read at (the previous write's). */
const w = async (actor: string, ops: Any[], evidence: string): Promise<Any> => {
  const r = (await write(s.store, ctx(actor), {
    sv: 1,
    evidence: [{ kind: "user_message", text: evidence }],
    ops: ops.map((o) => (o.intent === "insert" ? o : { ...o, ver: last })),
  })) as Any;
  last = r.ops?.[0]?.ver ?? last;
  return r;
};
const sourceId = (text: string) =>
  s.store.read(async (tx: ReadTx) => {
    const r = await tx.query<{ source_id: string }>(
      `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
       WHERE c.path = 'text' AND c.body LIKE $1`,
      [`%${text}%`],
    );
    return r.rows[0]?.source_id as string;
  });

beforeAll(async () => {
  s = await openReusable("saveslot-i1229-");
  scratch = await openReusable("saveslot-i1229-scratch-");
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  handles = 0;
  last = undefined;
  dir = mkdtempSync(join(tmpdir(), "saveslot-i1229-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await registerActors(s.store, [A, B, C]);
  await schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version: null, timezone: "UTC", tables: [PLANS] },
  });
  await policySet(s.store, ctx(), { slot: "home", undo_revoke_others: "user_confirms" });
}, T);
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const deleteSource = async (words: string): Promise<Any> => {
  const p = await previewDeletion(s.store, { sources: [await sourceId(words)] });
  return confirmDeletion(s.store, anchor, ctx(), { binding: p.binding, handle: `dc_${++handles}` });
};
const plans = async () =>
  JSON.stringify(((await query(s.store, ctx(), { table: "plans" })) as Any).rows);
const replaysTheSame = async () => {
  await scratch.reset();
  expect((await reconcileLog({ live: s.store, scratch: scratch.store })).mismatches).toEqual([]);
};

/** Steps one to five of #1229: the undo's write-back gives note no value on [10-01, 10-15). */
async function history(): Promise<{ on: { table: string; entity: string } }> {
  const ins = await w(
    A,
    [
      {
        intent: "insert",
        table: "plans",
        set: { note: "n0" },
        valid_from: "2026-01-01",
        valid_to: "2026-02-01",
      },
    ],
    "step one",
  );
  const on = { table: "plans", entity: ins.ops[0].target.entity as string };
  const a2 = await w(
    A,
    [{ intent: "update", ...on, set: { note: "anote" }, valid_from: "2026-10-01" }],
    "step two",
  );
  await w(
    B,
    [{ intent: "update", ...on, set: { note: "xnote" }, valid_from: "2026-10-15" }],
    "step three",
  );
  await w(
    B,
    [{ intent: "update", ...on, set: { title: "bval" }, valid_from: "2026-10-20" }],
    "step four",
  );
  // The undo waits (`overwrites_change_point`); A confirms it. Its write-back gives note no
  // value on [2026-10-01, 2026-10-15), cut there by B's note.
  const u = await w(A, [{ ...on, revert: { undo: a2.seq } }], "step five");
  for (const p of u.pending ?? [])
    last =
      (
        (await resolve(s.store, ctx(A), {
          id: p.id,
          decision: "confirm",
          item_ver: p.item_ver,
        })) as Any
      ).ver ?? last;
  return { on };
}

describe("#1229 deletion after an undo cut by a later write", () => {
  it.each([["left open"], ["rejected"], ["absent"]] as const)(
    "C's held write %s: the deletion of B's note is confirmed and carried out",
    async (how) => {
      const { on } = await history();
      if (how !== "absent") {
        const c = await w(
          C,
          [
            {
              intent: "update",
              ...on,
              set: { title: "pval" },
              valid_from: "2026-09-15",
              valid_to: "2026-10-25",
            },
          ],
          "step six",
        );
        // Held as a candidate (a `conflict` item); the user rejecting it keeps what is in effect.
        expect(c.pending?.[0]?.type).toBe("conflict");
        if (how === "rejected")
          await resolve(s.store, ctx(), {
            id: c.pending[0].id,
            decision: "keep_effective",
            item_ver: c.pending[0].item_ver,
          });
      }
      await replaysTheSame();
      const conf = await deleteSource("step three");
      await executeDeletion(s.store, anchor, {
        tenant: TENANT as never,
        id: conf.deletion.id,
        now: "2026-11-12T00:00:00.000Z",
      });
      const rows = await plans();
      expect(rows).not.toContain("xnote");
      expect(rows).not.toContain("2026-10-15");
      await replaysTheSame();
    },
    T,
  );

  it(
    "a cancellation that brings the shape back applies: B's title deleted, then B's note, then the first cancelled",
    async () => {
      await history();
      // Without B's title the entity has no value from 10-01 on, so the second deletion lists no
      // segment of note there; cancelling the first brings the title back from 10-20, where note
      // then has no value by the restated write-back while [10-01, 10-20) stays a gap.
      const title = await deleteSource("step four");
      await deleteSource("step three");
      expect(await plans()).not.toContain("bval");
      await cancelDeletion(s.store, anchor, ctx(), {
        id: title.deletion.id,
        request: { content: JSON.stringify({ id: title.deletion.id, decision: "cancel" }) },
      });
      const rows = await plans();
      expect(rows).toContain("bval");
      expect(rows).not.toContain("xnote");
      await replaysTheSame();
    },
    T,
  );
});
