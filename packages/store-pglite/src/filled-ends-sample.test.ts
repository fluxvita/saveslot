// Logs of earlier releases in which a schema switch filled a constant `backfill` on a state table
// (filled-ends-sample-make.test.ts made packages/test-backend/fixtures/filled-ends/): what they named
// as the sources of a filled stretch can be nothing, or stop short of the write that stated the day
// (09-event-format §5.5). It is worked out when read: any request of the log deleted and carried
// out, neither what it said nor its days are anywhere; cancelled, everything reads as before; and
// the log replays the same at each step. Fictional data.

import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import {
  type AnchorStore,
  appendImportEvent,
  cancelDeletion,
  confirmDeletion,
  createOpsContext,
  executeDeletion,
  importIntoStaging,
  previewDeletion,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bodyOf } from "./testing/export-file.fixture.ts";
import { takeFilledRows } from "./testing/filled-rows-taken.fixture.ts";
import { replaysAsLive } from "./testing/replays-as-live.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
interface Sample {
  readonly log: readonly string[];
  /** The days each request stated. */
  readonly days: Readonly<Record<string, readonly string[]>>;
}
const T = 240_000;
const TENANT = `tn_${"6".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const DIR = new URL("../../test-backend/fixtures/filled-ends/", import.meta.url);
const samples = readdirSync(DIR).flatMap((f) =>
  Object.entries(
    JSON.parse(gunzipSync(readFileSync(new URL(f, DIR))).toString("utf8")) as Record<
      string,
      Sample
    >,
  ).map(([name, x]) => [f.replace(".json.gz", ""), name, x] as const),
);

takeFilledRows();
let s: ReusableStore;
let ra: ReusableStore;
let rb: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let minute = 0;
let n = 0;
const now = () =>
  new Date(Date.parse("2026-11-10T12:00:00.000Z") + ++minute * 60_000).toISOString();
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
const rows = <R = Any>(sql: string, p: readonly unknown[] = []) =>
  s.store.read(async (tx) => (await tx.query<R>(sql, p as never)).rows);
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "saveslot-filled-ends-anchor-"));
  s = await openReusable("saveslot-filled-ends-");
  ra = await openReusable("saveslot-filled-ends-a-");
  rb = await openReusable("saveslot-filled-ends-b-");
}, T);
afterAll(async () => {
  for (const x of [s, ra, rb]) await x?.close();
  rmSync(dir, { recursive: true, force: true });
}, T);

const same = () => replaysAsLive(s.store, ra, rb, { exportedAt: now() });
/** The table as it reads, without who gave what. */
const table = async () => {
  const [c] = await rows<{ body: string }>(
    "SELECT body FROM log_content WHERE path = 'compiled' ORDER BY seq DESC LIMIT 1",
  );
  const t = JSON.parse(c?.body as string).tables[0].physical.table;
  return (await rows<{ r: Any }>(`SELECT to_jsonb(x) - 'last_ver' AS r FROM "${t}" x`))
    .map((x) => (typeof x.r === "string" ? x.r : JSON.stringify(x.r)))
    .sort();
};
/** The tables of the database holding any of `marks` in any column. */
const holding = async (marks: readonly string[]) => {
  const out: string[] = [];
  for (const { t } of await rows(
    "SELECT table_name AS t FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE'",
  ))
    for (const m of marks)
      if (
        (await rows(`SELECT 1 FROM "${t}" x WHERE x::text LIKE $1 LIMIT 1`, [`%${m}%`])).length > 0
      )
        out.push(`${t} ${m}`);
  return out;
};
/** The log imported, and its deletion still pending cancelled. */
const open = async (x: Sample) => {
  await s.reset();
  minute = 0;
  anchor = openFileAnchorStore(join(dir, `anchor-${++n}.json`));
  const staged = await importIntoStaging({ staging: s.store, body: bodyOf([...x.log]) });
  await appendImportEvent(s.store, {
    user: USER as never,
    tenant: TENANT as never,
    manifest: staged.manifest,
    placeholders: staged.placeholders,
    now: now() as never,
  });
  for (const { id } of await rows("SELECT id FROM deletions WHERE state = 'pending'"))
    await cancel(id);
  await same();
};
const cancel = (id: string) =>
  cancelDeletion(s.store, anchor, ctx() as never, { id, request: { content: "cancel" } } as never);
const sourceOf = async (words: string): Promise<string | undefined> =>
  (
    await rows(
      "SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq WHERE c.path = 'text' AND c.body LIKE $1",
      [`%${words}%`],
    )
  )[0]?.id;

it("the releases named less than what gave the ends", () => {
  expect(samples.map(([release]) => release)).toEqual(expect.arrayContaining(["0.4.0", "0.6.0"]));
});

describe.each(samples)("a log of %s: %s", (_release, _name, x) => {
  it.each(Object.keys(x.days))(
    "%s deleted: cancelled, as before; carried out, nothing left",
    async (words) => {
      await open(x);
      const source = await sourceOf(words);
      // Deleted by the release already, and carried out.
      if (source === undefined) return expect(await holding([words])).toEqual([]);
      const before = await table();
      if ((await rows("SELECT 1 FROM deletions WHERE state = 'executed'")).length > 0) {
        // Refused by name for a row a deletion carried out has touched (07-scope-v1 «7. Deletion»).
        await expect(
          previewDeletion(s.store, { sources: [source] } as never),
        ).rejects.toMatchObject({ detail: { kind: "executed_deletion_on_row" } });
        return;
      }
      const remove = async () => {
        const { binding } = await previewDeletion(s.store, { sources: [source] } as never);
        const d: Any = await confirmDeletion(s.store, anchor, ctx(), {
          binding,
          handle: `dc_${++n}`,
        } as never);
        await same();
        return d.deletion.id as string;
      };
      await cancel(await remove());
      expect(await table()).toEqual(before);
      await same();
      await executeDeletion(s.store, anchor, {
        tenant: TENANT as never,
        id: (await remove()) as never,
        now: now(),
      } as never);
      expect(await holding([words, ...(x.days[words] as string[])])).toEqual([]);
      await same();
    },
    T,
  );
});
