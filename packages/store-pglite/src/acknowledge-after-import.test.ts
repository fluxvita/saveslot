// `acknowledge: ["overwrite"]` with a `ver` from before an import: it carries the earlier restore
// count, so it is not the row's current version though nothing has changed the row since
// (09-event-format §5.2 `ver.current`), and the write waits for confirmation (05-time «High-impact
// writes»). And what a deletion's replay makes of such a write, which is open
// (08-open-questions «Before P3»). Fictional names.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  appendImportEvent,
  confirmDeletion,
  createOpsContext,
  createTenant,
  importIntoStaging,
  previewDeletion,
  query,
  reconcileLog,
  schemaDraft,
  write,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { bodyOf } from "./testing/export-file.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"6".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

let from: ReusableStore;
let s: ReusableStore;
let scratch: ReusableStore;
let dir: string;
let minute = 0;
const now = () =>
  new Date(Date.parse("2026-11-10T08:00:00.000Z") + ++minute * 60_000).toISOString();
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
const w = async (on: ReusableStore, op: object, words: string): Promise<Any> =>
  (
    (await write(on.store, ctx(), {
      sv: 1,
      evidence: [{ kind: "user_message", text: words }],
      ops: [{ table: "budget", ...op }],
    } as never)) as Any
  ).ops[0];
const results = (op: Any) => op.fields.amount.map((x: Any) => x.result);
const amountOn = async (day: string) =>
  ((await query(s.store, ctx(), { table: "budget", valid_at: day } as never)) as Any).rows[0].values
    .amount;
const replaysTheSame = async () => {
  await scratch.reset();
  expect((await reconcileLog({ live: s.store, scratch: scratch.store })).mismatches).toEqual([]);
};

let entity: string;
/** The version of the row's last write, given before the import. */
let last: string;
const mine = (ver: string) => ({
  intent: "update",
  entity,
  ver,
  valid_from: "2026-11-02",
  valid_to: "open",
  set: { amount: "mine" },
  acknowledge: ["overwrite"],
});

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "saveslot-ack-import-"));
  from = await openReusable("saveslot-ack-import-from-");
  s = await openReusable("saveslot-ack-import-");
  scratch = await openReusable("saveslot-ack-import-scratch-");
}, T);
afterAll(async () => {
  for (const x of [from, s, scratch]) await x?.close();
  rmSync(dir, { recursive: true, force: true });
}, T);

/** v0 from 10-01, v00 over 10-10 to 10-12, v1 from 11-04; exported, and imported into `s`. */
beforeEach(async () => {
  await from.reset();
  await s.reset();
  await createTenant(from.store, ctx());
  await schemaDraft(from.store, ctx(), {
    document: {
      slot: "home",
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "budget",
          kind: "base",
          description: "the monthly budget over time",
          time: { type: "state", granularity: "date" },
          fields: [{ name: "amount", type: "text", required: true, description: "how much" }],
        },
      ],
    },
  } as never);
  const v0 = await w(
    from,
    { intent: "insert", valid_from: "2026-10-01", set: { amount: "v0" } },
    "v0",
  );
  entity = v0.target.entity;
  const next = { intent: "update", entity };
  const v00 = await w(
    from,
    {
      ...next,
      ver: v0.ver,
      valid_from: "2026-10-10",
      valid_to: "2026-10-12",
      set: { amount: "v00" },
    },
    "v00",
  );
  last = (
    await w(from, { ...next, ver: v00.ver, valid_from: "2026-11-04", set: { amount: "v1" } }, "v1")
  ).ver;
  const lines: string[] = [];
  await from.store.read((tx) =>
    writeExport(tx, { includePendingDeletion: true, exportedAt: now() as never }, async (l) => {
      lines.push(l.replace(/\n$/, ""));
    }),
  );
  const { manifest } = await importIntoStaging({ staging: s.store, body: bodyOf(lines) });
  await appendImportEvent(s.store, {
    user: USER as never,
    tenant: TENANT as never,
    manifest,
    now: now() as never,
  });
}, T);

it(
  "waits for confirmation; with the version read after the import it takes effect",
  async () => {
    expect(results(await w(s, mine(last), "mine"))).toEqual(["awaiting"]);
    expect(await amountOn("2026-11-05")).toBe("v1");
    const read: Any = await query(s.store, ctx(), {
      table: "budget",
      valid_at: "2026-11-05",
    } as never);
    const again = await w(s, mine(read.rows[0].ver), "mine, read again");
    expect(results(again)).toEqual(["applied"]);
    expect(await amountOn("2026-11-05")).toBe("mine");
    await replaysTheSame();
  },
  T,
);

it(
  "a deletion of another source on the row puts it into effect, and the preview lists it: pinned as it is",
  async () => {
    expect(results(await w(s, mine(last), "mine"))).toEqual(["awaiting"]);
    const { rows } = await s.store.read((tx) =>
      tx.query<{ id: string }>(
        `SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq
         WHERE c.path = 'text' AND c.body LIKE '%"v00"%'`,
      ),
    );
    const { preview, binding }: Any = await previewDeletion(s.store, {
      sources: [rows[0]?.id],
    } as never);
    expect(preview.now_effective).toHaveLength(1);
    const anchor = openFileAnchorStore(join(dir, "anchor.json"));
    await confirmDeletion(s.store, anchor, ctx(), { binding, handle: "dc_1" });
    // No one confirmed it, and nothing it rests on was deleted (08-open-questions «Before P3»).
    expect(await amountOn("2026-11-05")).toBe("mine");
    await replaysTheSame();
  },
  T,
);
