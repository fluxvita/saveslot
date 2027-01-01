// The hash the log keeps of a deletion's impact summary (`deletion.confirmed` `summary`,
// 09-event-format «5.9 Deletion»): it stays when the deletion is cancelled, so it covers nothing that content
// deleted later could be guessed from. Fictional data.

import { createHash } from "node:crypto";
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
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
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

/** SHA-256 of the JSON of `x`, its keys given in the order JCS has them. */
const hashOf = (x: unknown) => createHash("sha256").update(JSON.stringify(x)).digest("hex");

it("the hash kept of a deletion's impact is of IDs, event numbers and states alone, derived groups left out", async () => {
  const { seq, row } = await insert("soup", 500).then((r) => ({
    seq: Number(r.seq),
    row: r.ops[0].target.row as string,
  }));
  const ofOp = await rows(
    "SELECT seq, type FROM log_events WHERE op = $1 OR seq = $1 ORDER BY seq",
    [seq],
  );
  const at = (type: string) => Number(ofOp.find((e) => e["type"] === type)?.["seq"]);
  const id = await deleteSaid("soup");
  const [kept] = await rows("SELECT body FROM log_content WHERE path = 'summary'");
  // The deletion empties the day's group: the preview's own hash covers it, this one does not.
  expect(
    await rows(
      `SELECT 1 FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path = 'target'
       WHERE e.type = 'write.derived' AND c.body::jsonb ->> 'emptied' = 'true'`,
    ),
  ).toHaveLength(1);
  expect(JSON.parse(kept?.["body"] as string)).toEqual({
    hash: hashOf({
      items: [],
      rows: [{ id: row, last: at("write.base"), table: "t1" }],
      sources: [{ seq: at("source.recorded"), state: "present" }],
    }),
  });
  await cancel(id);
  await replaysTheSame();
  await execute(await deleteSaid("soup"));
  await replaysTheSame();
}, 120_000);
