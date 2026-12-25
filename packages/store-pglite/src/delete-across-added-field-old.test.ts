// Stores whose tables an earlier release had added a field to (03-data-model/03-deletion.md «The
// version table when a deletion is executed», a retired table): the replay of their logs is what
// the release stored, row by row, and the rows written before the field can be deleted now, or the
// deletion pending over the switch cancelled. The samples are the log and the table rows of twelve
// stores each, written by the release itself
// (packages/test-backend/fixtures/added-field/<release>.json.gz). Fictional data.

import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import {
  applyEvents,
  cancelDeletion,
  confirmDeletion,
  createOpsContext,
  executeDeletion,
  previewDeletion,
  readEvents,
  reconcileLog,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { insertRows } from "./testing/copy-log.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const T = 120_000;
const TENANT = `tn_${"4".repeat(26)}`;
interface Sample {
  readonly kind: string;
  readonly how: string;
  /** The deletion still pending, of the second write's words. */
  readonly pending: string | null;
  readonly tables: Readonly<Record<string, readonly Record<string, unknown>[]>>;
}
const FIXTURES = new URL("../../test-backend/fixtures/added-field/", import.meta.url);
const releases = readdirSync(FIXTURES)
  .map((f) => f.replace(/\.json\.gz$/, ""))
  .sort();
const samples = releases.flatMap((release) =>
  (
    JSON.parse(
      gunzipSync(readFileSync(new URL(`${release}.json.gz`, FIXTURES))).toString("utf8"),
    ) as Sample[]
  ).map((x) => [`${release}, ${x.kind}, ${x.how}`, x] as const),
);

let s: ReusableStore;
let scratch: ReusableStore;
let dir: string;
let anchor: ReturnType<typeof openFileAnchorStore>;
let second = 0;
let n = 0;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: `u_${"1".repeat(26)}`,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: new Date(Date.parse("2026-11-10T09:00:00.000Z") + ++second * 1000).toISOString(),
    confirmation: null,
  });
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "saveslot-added-old-anchor-"));
  s = await openReusable("saveslot-added-old-");
  scratch = await openReusable("saveslot-added-old-scratch-");
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
  rmSync(dir, { recursive: true, force: true });
}, T);

const rowsOf = async (sql: string, p: readonly unknown[] = []): Promise<Any[]> => [
  ...(await s.store.read((tx) => tx.query(sql, p as never))).rows,
];
/** A row's hashes as bytes again: the samples have them as PostgreSQL's JSON writes them. */
const bytes = (r: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(r).map(([k, v]) => [
      k,
      typeof v === "string" && /^\\x([0-9a-f]{2})*$/.test(v) ? Buffer.from(v.slice(2), "hex") : v,
    ]),
  );
/** The store with the release's log, and the tables this version's replay of it gives. */
async function load(x: Sample) {
  await s.reset();
  const { log_events: events = [], log_content: content = [] } = x.tables;
  await s.store.write(async (tx) => {
    await insertRows(tx, "log_events", events.map(bytes));
    await insertRows(tx, "log_content", content.map(bytes));
    const end = Number(events.at(-1)?.["seq"]);
    await applyEvents(tx, await readEvents(tx, 1 as never, end as never));
  });
  anchor = openFileAnchorStore(join(dir, `anchor-${++n}.json`));
}
const sound = async () => {
  await scratch.reset();
  return (await reconcileLog({ live: s.store, scratch: scratch.store })).mismatches;
};
async function confirm(words: string): Promise<string> {
  const [so] = await rowsOf(
    `SELECT so.source_id FROM sources so JOIN log_content c ON c.seq = so.seq
     WHERE c.path = 'text' AND c.body LIKE $1`,
    [`%${words}-WORDS%`],
  );
  const { binding } = await previewDeletion(s.store, { sources: [so.source_id] } as never);
  return (await confirmDeletion(s.store, anchor, ctx(), { binding, handle: `dc_${++n}` })).deletion
    .id;
}
const cancel = (id: string) =>
  cancelDeletion(s.store, anchor, ctx() as never, { id, request: { content: "cancel" } });
const carryOut = (id: string) =>
  executeDeletion(s.store, anchor, { tenant: TENANT as never, id, now: ctx().now });
async function left(text: string): Promise<string[]> {
  const out: string[] = [];
  for (const { t } of await rowsOf(
    "SELECT tablename AS t FROM pg_tables WHERE schemaname = current_schema()",
  )) {
    const [c] = await rowsOf(
      `SELECT count(*)::int AS n FROM "${t}" x WHERE to_jsonb(x)::text LIKE $1`,
      [`%${text}%`],
    );
    if (c.n > 0) out.push(t);
  }
  return out;
}
const sorted = (xs: readonly unknown[]) => xs.map((x) => JSON.stringify(x)).sort();

it("three releases' samples, twelve stores each", () => {
  expect(releases).toHaveLength(3);
  expect(samples).toHaveLength(36);
});

describe.each(samples)("%s", (_, x) => {
  it(
    "its log's replay is what the release stored, retired tables too",
    async () => {
      await load(x);
      for (const [t, rows] of Object.entries(x.tables)) {
        if (!t.startsWith("t_")) continue;
        const now = await rowsOf(`SELECT to_jsonb(x) AS r FROM "${t}" x`);
        expect({ t, rows: sorted(now.map((r) => r.r)) }).toEqual({ t, rows: sorted(rows) });
      }
    },
    T,
  );
});

describe.each(samples.filter(([, x]) => x.how.startsWith("added")))("%s", (_, x) => {
  it.each([
    ["W1", "ONEQ"],
    ["W2", "TWOQ"],
  ])(
    "%s deleted: cancelled, and carried out",
    async (words, text) => {
      await load(x);
      await cancel(await confirm(words));
      expect(await sound()).toEqual([]);
      await load(x);
      await carryOut(await confirm(words));
      expect(await left(text)).toEqual([]);
      expect(await sound()).toEqual([]);
    },
    T,
  );
});

describe.each(samples.filter(([, x]) => x.pending !== null))("%s", (_, x) => {
  it(
    "cancelled now, and carried out",
    async () => {
      await load(x);
      await cancel(x.pending as string);
      expect(await sound()).toEqual([]);
      await load(x);
      await carryOut(x.pending as string);
      expect(await left("TWOQ")).toEqual([]);
      expect(await sound()).toEqual([]);
    },
    T,
  );
});
