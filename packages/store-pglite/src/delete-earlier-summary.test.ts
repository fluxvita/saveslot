// The hash of an impact summary (`deletion.confirmed` `summary`, 09-event-format «5.9 Deletion» `positions`) covers the
// derived groups the deletion wrote, by key: a deletion lists the `summary` of every deletion confirmed
// in the slot before, or the one a cancelled deletion left would tell a guess of what was deleted
// later from a wrong one. Fictional data.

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
  importIntoStaging,
  previewDeletion,
  type ReadTx,
  reconcileLog,
  resolve,
  schemaDraft,
  write,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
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

const DAILY = {
  name: "daily",
  kind: "derived",
  description: "energy per day",
  rule: {
    sql: "SELECT date, sum(kcal) AS total FROM meals GROUP BY date",
    time_dependency: "bucketed",
  },
  fields: [
    { name: "date", description: "the day" },
    { name: "total", description: "energy that day" },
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
/** The `summary` blocks in log order: whether each is there, and how many pending deletions list it. */
const summaries = async () =>
  (
    await rows(
      `SELECT c.body IS NOT NULL AS there,
         (SELECT count(*) FROM pending_blocks p WHERE p.seq = c.seq AND p.path = c.path) AS listed
       FROM log_content c WHERE c.path = 'summary' ORDER BY c.seq`,
    )
  ).map((x) => (x["there"] ? Number(x["listed"]) : "erased"));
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
const replaysTheSame = async () => {
  await scratch.reset();
  const r = await reconcileLog({ live: s.store, scratch: scratch.store });
  expect(r.mismatches).toEqual([]);
};

beforeAll(async () => {
  s = await openReusable("saveslot-earlier-summary-");
  scratch = await openReusable("saveslot-earlier-summary-scratch-");
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  dir = mkdtempSync(join(tmpdir(), "saveslot-earlier-summary-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: { slot: "diet", base_version: null, timezone: "UTC", tables: [MEALS, DAILY] },
  });
}, T);
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** An export of the log as it is, and what an import of it into an empty store finds in `summary`. */
async function importedSummaries(pending: boolean) {
  const lines: string[] = [];
  await s.store.read((tx) =>
    writeExport(
      tx,
      { exportedAt: now(), includePendingDeletion: pending } as never,
      (async (x: string) => void lines.push(x.endsWith("\n") ? x : `${x}\n`)) as never,
    ),
  );
  await scratch.reset();
  await importIntoStaging({
    staging: scratch.store,
    body: (async function* () {
      yield new TextEncoder().encode(lines.join(""));
    })(),
  });
  const r = await scratch.store.read((tx) =>
    tx.query(
      "SELECT body IS NOT NULL AS there FROM log_content WHERE path = 'summary' ORDER BY seq",
    ),
  );
  return (r.rows as { there: boolean }[]).map((x) => x.there);
}

describe("the summary of an earlier deletion of the slot", () => {
  it(
    "of one cancelled: erased by the next carried out, here and in an import",
    async () => {
      await insert("soup", 500);
      await insert("stew", 700);
      const first = await deleteSaid("soup");
      expect(await summaries()).toEqual([1]);
      await cancel(first);
      expect(await summaries()).toEqual([0]);
      const second = await deleteSaid("soup");
      expect(await summaries()).toEqual([1, 1]);
      await replaysTheSame();
      expect(await importedSummaries(true)).toEqual([true, true]);
      await execute(second);
      expect(await summaries()).toEqual(["erased", "erased"]);
      await replaysTheSame();
      expect(await importedSummaries(false)).toEqual([false, false]);
    },
    T,
  );

  for (const end of ["cancelled", "carried out"] as const)
    it(
      `of one still pending: nothing else of it is listed, and it can be ${end} after the later one was carried out`,
      async () => {
        await insert("soup", 500);
        await insert("stew", 700);
        const first = await deleteSaid("soup");
        const second = await deleteSaid("stew");
        const [listed] = await rows(
          `SELECT c.body FROM deletions d JOIN log_content c ON c.seq = d.confirmed_seq AND c.path = 'positions'
           WHERE d.id = $1`,
          [second],
        );
        const [at] = await rows("SELECT confirmed_seq AS seq FROM deletions WHERE id = $1", [
          first,
        ]);
        const ofFirst = (JSON.parse(listed?.["body"] as string) as Any[]).filter(
          (p) => p.seq === Number(at?.["seq"]),
        );
        expect(ofFirst).toEqual([{ seq: Number(at?.["seq"]), path: "summary" }]);
        await replaysTheSame();
        await execute(second);
        expect(await summaries()).toEqual(["erased", "erased"]);
        await replaysTheSame();
        if (end === "cancelled") await cancel(first);
        else await execute(first);
        const kcal = await rows(
          "SELECT body FROM log_content WHERE path LIKE 'fields/%' AND body LIKE '%500%'",
        );
        expect(kcal.length > 0).toBe(end === "cancelled");
        await replaysTheSame();
      },
      T,
    );

  it(
    "the later one cancelled: the earlier is as it was, and a third lists both",
    async () => {
      await insert("soup", 500);
      await insert("stew", 700);
      await cancel(await deleteSaid("soup"));
      await cancel(await deleteSaid("stew"));
      expect(await summaries()).toEqual([0, 0]);
      const third = await deleteSaid("soup", "stew");
      expect(await summaries()).toEqual([1, 1, 1]);
      await execute(third);
      expect(await summaries()).toEqual(["erased", "erased", "erased"]);
      await replaysTheSame();
    },
    T,
  );
});
