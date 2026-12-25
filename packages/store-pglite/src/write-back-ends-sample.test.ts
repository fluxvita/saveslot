// A revert's write-back that ends where another write makes a giver stop (09-event-format §5.7
// `deps`): the same deletions on a log a release wrote without naming that write
// (write-back-ends-sample-make.test.ts made packages/test-backend/fixtures/write-back-ends/) and on
// the same history written by this version. The states read the same after each step, pending,
// withdrawn and carried out, and once carried out the day only a deleted write stated is nowhere.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import {
  appendImportEvent,
  cancelDeletion,
  confirmDeletion,
  executeDeletion,
  importIntoStaging,
  previewDeletion,
  query,
  type ReadTx,
  type TenantStore,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, beforeAll, expect, it } from "vitest";
import { expectAsGiven } from "./testing/as-given.fixture.ts";
import { bodyOf } from "./testing/export-file.fixture.ts";
import { replaysAsLive } from "./testing/replays-as-live.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";
import {
  CASES,
  clock,
  contextOf,
  dayOf,
  type Sent,
  TENANT,
  USER,
  writeHistories,
} from "./testing/write-back-ends.fixture.ts";

const T = 240_000;
const SAMPLE = join(import.meta.dirname, "../../test-backend/fixtures/write-back-ends/v0.6.0");
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

let stores: ReusableStore[] = [];
let dir: string;
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "saveslot-write-back-ends-"));
  for (const n of ["live", "scratch", "spare"])
    stores.push(await openReusable(`saveslot-write-back-ends-${n}-`));
}, T);
afterAll(async () => {
  for (const s of stores) await s.close();
  stores = [];
  rmSync(dir, { recursive: true, force: true });
}, T);

/** A day in each stretch the history's writes cut the time into. */
const DAYS = ["01-10", "02-10", "03-10", "04-01", "05-01", "05-20", "07-25", "08-10"];

const NOW = "2026-11-12T08:00:00.000Z";
const imported = async (store: TenantStore): Promise<Sent[]> => {
  const lines = gunzipSync(readFileSync(join(SAMPLE, "log.ndjson.gz")))
    .toString("utf8")
    .split("\n")
    .filter((l) => l !== "");
  const s = await importIntoStaging({ staging: store, body: bodyOf(lines) });
  await appendImportEvent(store, {
    user: USER as never,
    tenant: TENANT as never,
    manifest: s.manifest,
    now: NOW as never,
  });
  return JSON.parse(readFileSync(join(SAMPLE, "entities.json"), "utf8")) as Sent[];
};

/** Whether the undo's stretches of existence name the write in the hole, in the log as written. */
const named = (store: TenantStore) =>
  store.read(async (tx: ReadTx) =>
    (
      await tx.query<{ n: unknown }>(
        `SELECT count(*) AS n FROM block_deps d
         WHERE d.path LIKE 'span/existence/%' AND EXISTS
           (SELECT 1 FROM log_content c WHERE c.seq = d.dep_event AND c.path LIKE 'fields/%'
              AND c.body LIKE '% b"%')`,
      )
    ).rows.map((x) => Number(x.n)),
  );

async function steps(store: TenantStore, sent: readonly Sent[], anchorName: string) {
  const now = clock(NOW);
  const ctx = () => contextOf(now());
  const anchor = openFileAnchorStore(join(dir, `${anchorName}.json`));
  const read = async () => {
    const out: Record<string, string> = {};
    for (const d of DAYS) {
      const r: Any = await query(store, ctx(), { table: "plans", valid_at: `2025-${d}` } as never);
      for (const { name, entity } of sent)
        out[`${name} ${d}`] =
          r.rows.find((x: Any) => x.entity === entity)?.values.title ?? "nothing";
    }
    return out;
  };
  let handle = 0;
  const confirm = async (name: string, words: string): Promise<string> => {
    const source = await store.read(async (tx: ReadTx) =>
      (
        await tx.query<{ id: string }>(
          `SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq
           WHERE c.path = 'text' AND c.body LIKE $1`,
          [`%"${name}: ${words}"%`],
        )
      ).rows.map((x) => x.id),
    );
    expect(source).toHaveLength(1);
    const { binding } = await previewDeletion(store, { sources: source });
    const d: Any = await confirmDeletion(store, anchor, ctx(), {
      binding,
      handle: `dc_${++handle}`,
    });
    return d.deletion.id;
  };
  const all = async () => {
    const ids: string[] = [];
    for (const { name, deleted } of CASES)
      for (const words of deleted) ids.push(await confirm(name, words));
    return ids;
  };
  const written = await read();
  const first = await all();
  const pending = await read();
  for (const id of first)
    await cancelDeletion(store, anchor, ctx(), {
      id,
      request: { content: JSON.stringify({ id, decision: "cancel" }) },
    });
  const withdrawn = await read();
  for (const id of await all())
    await executeDeletion(store, anchor, { tenant: TENANT as never, id, now: now() });
  const carriedOut = await read();
  const left: string[] = [];
  for (const { name } of CASES) {
    const n = await store.read(async (tx: ReadTx) =>
      Number(
        (
          await tx.query<{ n: unknown }>(
            "SELECT count(*) AS n FROM log_content WHERE body LIKE $1",
            [`%${dayOf(name)}%`],
          )
        ).rows[0]?.n,
      ),
    );
    if (n > 0) left.push(name);
  }
  await expectAsGiven(store, "write-back-ends-sample");
  await replaysAsLive(store, stores[1] as ReusableStore, stores[2] as ReusableStore, {
    exportedAt: now(),
  });
  return { written, pending, withdrawn, carriedOut, left };
}

it(
  "the same deletions on a log 0.6.0 wrote and on this version's leave the same states and no day",
  async () => {
    const live = stores[0] as ReusableStore;
    await live.reset();
    const old = await imported(live.store);
    expect(await named(live.store)).toEqual([0]);
    const before = await steps(live.store, old, "old");
    await live.reset();
    const own = await writeHistories(live.store, clock("2026-11-10T08:00:00.000Z"));
    // Both stretches of each entity.
    expect(await named(live.store)).toEqual([2 * CASES.length]);
    const after = await steps(live.store, own, "own");
    expect(before).toEqual(after);
    expect(after.withdrawn).toEqual(after.written);
    expect(after.carriedOut).toEqual(after.pending);
    // Existence is worked out again, never lost with the block: by the days, in order.
    const at = (name: string) => DAYS.map((d) => after.pending[`${name} ${d}`]);
    const plan = (name: string, hole: readonly string[]) => [
      "nothing",
      `${name} a`,
      ...hole,
      `${name} a`,
    ];
    const N = "nothing";
    expect(DAYS.map((d) => after.written[`one ${d}`])).toEqual(
      plan("one", [N, "one b", "one b", N, N]),
    );
    expect(at("one")).toEqual(plan("one", [N, N, N, N, N]));
    expect(at("two")).toEqual(plan("two", [N, "two b", "two b", N, N]));
    expect(at("three")).toEqual(plan("three", [N, N, N, N, N]));
    expect(at("four")).toEqual(plan("four", [N, N, N, N, N]));
    expect(at("five")).toEqual(plan("five", ["five a", "five b", "five b", "five a", "five a"]));
    // The day stays where the write that states it was not deleted.
    expect(after.left).toEqual(["two", "five"]);
  },
  T,
);
