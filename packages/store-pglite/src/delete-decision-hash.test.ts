// The hash of the content a decision confirmed (`item.resolved` `confirmation`, 09-event-format «5.8 Pending items»,
// «5.9 Deletion» `positions`) goes with the entries it was worked out from: a deletion that lists an entry
// block of a closed item lists the hash of the decision that closed it, whatever other deletions list,
// and carrying it out erases it. What was erased could be guessed from it otherwise. Fictional data.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  confirmDeletion,
  createOpsContext,
  createTenant,
  type DeletionBinding,
  executeDeletion,
  previewDeletion,
  type ReadTx,
  reconcileLog,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { decisionsOver } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"4".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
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

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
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
const rows = async (q: string, params: unknown[] = []) =>
  (await s.store.read((tx: ReadTx) => tx.query(q, params as never))).rows as Record<
    string,
    unknown
  >[];
const put = (said: string, op: Record<string, unknown>): Promise<Any> =>
  write(s.store, ctx(), {
    sv: 1,
    evidence: [{ kind: "user_message", text: said }],
    ops: [{ table: "meals", ...op }],
  } as never);
const insert = (said: string, kcal: number) =>
  put(said, { intent: "insert", set: { date: "2026-11-05", kcal } });
const correct = (first: Any, said: string, kcal: number) =>
  put(said, {
    intent: "correct",
    row: first.ops[0].target.row,
    ver: first.ops[0].ver,
    set: { kcal },
  });
/** A meal corrected, then corrected again on the version before: a conflict, decided as given. */
async function decided(n: string, decision: string): Promise<number> {
  const first = await insert(`${n} first`, 500);
  await correct(first, `${n} second`, 510);
  const late = await correct(first, `${n} late`, 520);
  const [item] = late.pending as { id: string; item_ver: string }[];
  const d = (await resolve(s.store, ctx(), {
    id: item?.id,
    decision,
    item_ver: item?.item_ver,
  } as never)) as Any;
  expect(d.status).toBe("resolved");
  const [at] = await rows(
    `SELECT e.seq FROM log_events e JOIN log_content t ON t.seq = e.seq AND t.path = 'target'
     WHERE e.type = 'item.resolved' AND t.body::jsonb ->> 'item' = $1`,
    [item?.id],
  );
  return Number(at?.["seq"]);
}
async function deleteSaid(...said: string[]): Promise<string> {
  const sources = await Promise.all(
    said.map(
      async (x) =>
        (
          await rows(
            `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
             WHERE c.path = 'text' AND c.body LIKE $1`,
            [`%${x}%`],
          )
        )[0]?.["source_id"] as string,
    ),
  );
  const p = (await previewDeletion(s.store, { sources })) as Any;
  const r = (await confirmDeletion(s.store, anchor, ctx(), {
    binding: p.binding as DeletionBinding,
    handle: `dc_${minute}`,
  })) as Any;
  return r.deletion.id as string;
}
const cancel = (id: string) =>
  resolve(s.store, ctx(), { id, decision: "cancel" } as never, { anchor });
const execute = (id: string) =>
  executeDeletion(s.store, anchor, { tenant: TENANT, id, now: now() } as never);
/** The hash of the decision at `seq`: whether it is there, and how many pending deletions list it. */
const hashAt = async (seq: number) => {
  const [x] = await rows(
    `SELECT c.body IS NOT NULL AS there,
       (SELECT count(*) FROM pending_blocks p WHERE p.seq = c.seq AND p.path = c.path) AS listed
     FROM log_content c WHERE c.seq = $1 AND c.path = 'confirmation'`,
    [seq],
  );
  return { there: x?.["there"], listed: Number(x?.["listed"]) };
};
const replaysTheSame = async () => {
  await scratch.reset();
  const r = await reconcileLog({ live: s.store, scratch: scratch.store });
  expect(r.mismatches).toEqual([]);
};

beforeAll(async () => {
  s = await openReusable("saveslot-decision-hash-");
  scratch = await openReusable("saveslot-decision-hash-scratch-");
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  dir = mkdtempSync(join(tmpdir(), "saveslot-decision-hash-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: { slot: "diet", base_version: null, timezone: "UTC", tables: [MEALS] },
  });
}, T);
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("the hash of the content a decision confirmed, once an entry of it is deleted", () => {
  for (const decision of ["keep_effective", "take_candidate", "take_previous"])
    it(
      `${decision}: listed with the candidate, erased with it; another decision's stays`,
      async () => {
        const at = await decided("soup", decision);
        const other = await decided("stew", decision);
        expect(await hashAt(at)).toEqual({ there: true, listed: 0 });
        const d = await deleteSaid("soup late");
        expect(await hashAt(at)).toEqual({ there: true, listed: 1 });
        await replaysTheSame();
        await execute(d);
        expect(await hashAt(at)).toEqual({ there: false, listed: 0 });
        expect(await hashAt(other)).toEqual({ there: true, listed: 0 });
        await replaysTheSame();
      },
      T,
    );

  it(
    "an entry of the value in effect deleted: listed too",
    async () => {
      const at = await decided("soup", "keep_effective");
      await execute(await deleteSaid("soup second"));
      expect(await hashAt(at)).toEqual({ there: false, listed: 0 });
      await replaysTheSame();
    },
    T,
  );

  it(
    "two deletions list it, each on its own: the first cancelled, the second still erases it",
    async () => {
      const at = await decided("soup", "keep_effective");
      const first = await deleteSaid("soup second");
      const second = await deleteSaid("soup late");
      expect(await hashAt(at)).toEqual({ there: true, listed: 2 });
      await cancel(first);
      expect(await hashAt(at)).toEqual({ there: true, listed: 1 });
      await replaysTheSame();
      await execute(second);
      expect(await hashAt(at)).toEqual({ there: false, listed: 0 });
      await replaysTheSame();
    },
    T,
  );

  it(
    "an item merged and refreshed before it was decided: by the entries it was left with, not by those replaced",
    async () => {
      const first = await insert("soup first", 500);
      const second = await correct(first, "soup second", 510);
      const late = await correct(first, "soup late", 520);
      await correct(first, "soup later", 530);
      await put("soup anew", {
        intent: "correct",
        row: first.ops[0].target.row,
        ver: second.ops[0].ver,
        set: { kcal: 515 },
      });
      const id = late.pending[0].id as string;
      const types = await rows(
        `SELECT e.type FROM log_events e JOIN log_content t ON t.seq = e.seq AND t.path = 'target'
         WHERE e.type LIKE 'item.%' AND t.body::jsonb ->> 'item' = $1 ORDER BY e.seq`,
        [id],
      );
      // Both kinds of change are in this history, or the case says nothing.
      expect(new Set(types.map((x) => x["type"]))).toEqual(
        new Set(["item.created", "item.merged", "item.refreshed"]),
      );
      const [open] = await rows("SELECT version_op, slot_id FROM pending_items WHERE id = $1", [
        id,
      ]);
      await resolve(s.store, ctx(), {
        id,
        decision: "keep_effective",
        item_ver: `iv_${id.slice(3)}.${open?.["version_op"]}.0`,
      } as never);
      const given = (
        await rows(
          `SELECT c.seq, c.path FROM log_events e
             JOIN log_content t ON t.seq = e.seq AND t.path = 'target'
             JOIN log_content c ON c.seq = e.seq AND c.path <> 'target'
           WHERE e.type IN ('item.created', 'item.merged', 'item.refreshed')
             AND t.body::jsonb ->> 'item' = $1 ORDER BY c.seq, c.path`,
          [id],
        )
      ).map((x) => ({ seq: Number(x["seq"]), path: x["path"] as string }));
      const listed: string[] = [];
      for (const b of given)
        if (
          (await s.store.read((tx) => decisionsOver(tx, open?.["slot_id"] as string, [b]))).length >
          0
        )
          listed.push(`${b.seq} ${b.path}`);
      const left = (
        await rows(
          `SELECT content_seq AS seq, content_path AS path FROM pending_entries
           WHERE item_id = $1 ORDER BY content_seq, content_path`,
          [id],
        )
      ).map((x) => `${x["seq"]} ${x["path"]}`);
      expect(listed.sort()).toEqual(left.sort());
      expect(listed.length).toBeLessThan(given.length);
    },
    T,
  );

  it(
    "asked of a deletion carried out, by what it listed: the same decisions as before",
    async () => {
      const at = await decided("soup", "keep_effective");
      await decided("stew", "keep_effective");
      const d = await deleteSaid("soup late");
      const [listed] = await rows(
        `SELECT c.body, e.slot FROM deletions d JOIN log_events e ON e.seq = d.confirmed_seq
           JOIN log_content c ON c.seq = d.confirmed_seq AND c.path = 'positions' WHERE d.id = $1`,
        [d],
      );
      const over = () =>
        s.store.read((tx) =>
          decisionsOver(tx, listed?.["slot"] as string, JSON.parse(listed?.["body"] as string)),
        );
      expect(await over()).toEqual([{ seq: at, path: "confirmation" }]);
      // As an earlier release carried it out: the entries cleared, the hash left.
      const [hash] = await rows(
        "SELECT body, checksum FROM log_content WHERE seq = $1 AND path = 'confirmation'",
        [at],
      );
      await execute(d);
      expect(await over()).toEqual([]);
      await s.store.write(async (tx) => {
        await tx.query(
          "UPDATE log_content SET body = $2, checksum = $3, removed_by = NULL WHERE seq = $1 AND path = 'confirmation'",
          [at, hash?.["body"], hash?.["checksum"]] as never,
        );
      });
      expect(await over()).toEqual([{ seq: at, path: "confirmation" }]);
    },
    T,
  );

  it(
    "the deletion cancelled: the hash is as it was",
    async () => {
      const at = await decided("soup", "keep_effective");
      await cancel(await deleteSaid("soup late"));
      expect(await hashAt(at)).toEqual({ there: true, listed: 0 });
      await replaysTheSame();
    },
    T,
  );
});
