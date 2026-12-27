// Rows a released version recorded where a deletion took what told a taken candidate's parts apart
// (03-data-model/03-deletion.md «The authoritative definition of reverting» step 2). Before this
// rule the day one of the cells ends on followed the order of the deletions, 05-01 or 05-02, and
// the log keeps what was recorded. The samples are the log and the table rows of nine orders, each
// written by the release itself (packages/test-backend/fixtures/taken-candidate/<release>.json.gz):
// `-B` the words of B deleted, `+B` that cancelled, `!B` carried out. Fictional data.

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
  query,
  readEvents,
  reconcileLog,
  write,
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
  readonly order: string;
  readonly table: string;
  readonly entity: string;
  /** Those still pending, by whose words. */
  readonly deletions: Readonly<Record<string, string>>;
  readonly tables: Readonly<Record<string, readonly Record<string, unknown>[]>>;
}
const FIXTURES = new URL("../../test-backend/fixtures/taken-candidate/", import.meta.url);
const releases = readdirSync(FIXTURES)
  .map((f) => f.replace(/\.json\.gz$/, ""))
  .sort();
const samples = releases.flatMap((release) =>
  (
    JSON.parse(
      gunzipSync(readFileSync(new URL(`${release}.json.gz`, FIXTURES))).toString("utf8"),
    ) as Sample[]
  ).map((x) => [`${release}, ${x.order || "nothing deleted"}`, x] as const),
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
  dir = mkdtempSync(join(tmpdir(), "saveslot-taken-old-anchor-"));
  s = await openReusable("saveslot-taken-old-");
  scratch = await openReusable("saveslot-taken-old-scratch-");
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
  rmSync(dir, { recursive: true, force: true });
}, T);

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
    await applyEvents(
      tx,
      await readEvents(tx, 1 as never, Number(events.at(-1)?.["seq"]) as never),
    );
  });
  anchor = openFileAnchorStore(join(dir, `anchor-${++n}.json`));
}
const rowsOf = async (sql: string, p: readonly unknown[] = []): Promise<Any[]> => [
  ...(await s.store.read((tx) => tx.query(sql, p as never))).rows,
];
const read = async (x: Sample) =>
  (
    (await query(s.store, ctx(), {
      table: x.table,
      valid_during: ["2025-01-01", null],
    } as never)) as Any
  ).rows;
const sound = async () => {
  await scratch.reset();
  return (await reconcileLog({ live: s.store, scratch: scratch.store })).mismatches;
};
const writeTo = async (x: Sample) => {
  const ver = (await read(x)).find((r: Any) => r.entity === x.entity)?.ver;
  expect(ver).toBeDefined();
  return write(s.store, ctx(), {
    sv: 1,
    evidence: [{ kind: "user_message", text: "AFTER-WORDS" }],
    idempotency_key: `after-${++n}`,
    ops: [
      {
        table: x.table,
        entity: x.entity,
        ver,
        intent: "update",
        valid_from: "2026-07-01",
        set: { amount: "5" },
        acknowledge: ["overwrite"],
      },
    ],
  } as never);
};
async function deleteWords(words: string): Promise<string> {
  const [so] = await rowsOf(
    `SELECT so.source_id FROM sources so JOIN log_content c ON c.seq = so.seq
     WHERE c.path = 'text' AND c.body LIKE $1`,
    [`%${words}-WORDS%`],
  );
  const { binding } = await previewDeletion(s.store, { sources: [so.source_id] } as never);
  const r = await confirmDeletion(s.store, anchor, ctx(), { binding, handle: `dc_${++n}` });
  return r.deletion.id;
}
const cancel = (id: string) =>
  cancelDeletion(s.store, anchor, ctx() as never, { id, request: { content: "cancel" } });
const carryOut = (id: string) =>
  executeDeletion(s.store, anchor, { tenant: TENANT as never, id, now: ctx().now });

/** The days the cell the resolution gives ends on, as the version table has it now. */
const ends = async () => {
  const [t] = await rowsOf(
    "SELECT table_name AS t FROM information_schema.tables WHERE table_name LIKE 't\\_%\\_\\_ver'",
  );
  const [r] = await rowsOf(
    "SELECT seq FROM log_events WHERE type = 'write.base' ORDER BY seq DESC",
  );
  return (
    await rowsOf(
      `SELECT valid_to::text AS b FROM "${t.t}" WHERE rec_to IS NULL AND src_event = $1 ORDER BY 1`,
      [r.seq],
    )
  ).map((x) => x.b);
};

const permutations = (xs: readonly string[]): string[][] =>
  xs.length === 0
    ? [[]]
    : xs.flatMap((x) => permutations(xs.filter((y) => y !== x)).map((rest) => [x, ...rest]));

describe.each(samples)("%s", (_, x) => {
  const pending = Object.values(x.deletions);
  it(
    "replayed as it was recorded; with every deletion carried out the row takes writes",
    async () => {
      await load(x);
      expect(await sound()).toEqual([]);
      const before = (await read(x)).map((r: Any) => [r.valid_from, r.valid_to, r.amount]);
      for (const id of pending) await carryOut(id);
      expect((await read(x)).map((r: Any) => [r.valid_from, r.valid_to, r.amount])).toEqual(before);
      await writeTo(x);
      expect(await sound()).toEqual([]);
    },
    T,
  );
});

it("three releases' samples, nine orders each", () => {
  expect(releases).toHaveLength(3);
  expect(samples).toHaveLength(27);
});

describe.each(releases)("%s", (release) => {
  const of = (order: string) => samples.find(([l]) => l === `${release}, ${order}`)?.[1] as Sample;

  it("the samples have the two days the order gave", async () => {
    const at = async (order: string) => {
      await load(of(order));
      return ends();
    };
    expect(await at("-S20 !S20")).toEqual(["2026-05-01"]);
    expect(await at("-S30 -S20 +S30 !S20")).toEqual(["2026-05-02"]);
  });

  // Recorded by the earlier rule and still pending: the row waits, and the answer says for which
  // deletion and until when. Nothing else does, and no one has to do anything: once the deletion
  // is carried out or cancelled the row takes writes.
  it("still pending at the upgrade: the row waits, by name; cancelling and carrying out lift it", async () => {
    const x = of("-S20");
    const id = x.deletions["S20"] as string;
    const waits = {
      code: "invalid_argument",
      detail: { reason: "pending_deletion_target", deletions: [id], expires_at: expect.anything() },
    };
    await load(x);
    await expect(writeTo(x)).rejects.toMatchObject(waits);
    await expect(deleteWords("S40")).rejects.toMatchObject(waits);
    const other = (await write(s.store, ctx(), {
      sv: 1,
      evidence: [{ kind: "user_message", text: "OTHER-WORDS" }],
      idempotency_key: `other-${++n}`,
      ops: [{ table: x.table, intent: "insert", valid_from: "2026-07-01", set: { amount: "7" } }],
    } as never)) as Any;
    expect(other.status).toBe("saved");
    await cancel(await deleteWords("OTHER"));
    await cancel(id);
    await writeTo(x);
    expect(await sound()).toEqual([]);
    await load(x);
    await carryOut(id);
    await writeTo(x);
    expect(await sound()).toEqual([]);
  });

  // Every order loads its store again: 7 to 26 s measured on a developer's machine under load, once
  // over the default 30 s.
  it(
    "every deletion pending at the upgrade can be cancelled, in every order",
    async () => {
      for (const [l, x] of samples.filter(([l]) => l.startsWith(`${release}, `))) {
        const ids = Object.values(x.deletions);
        for (const order of permutations(ids)) {
          await load(x);
          for (const id of order) await cancel(id);
          expect([l, await sound()]).toEqual([l, []]);
          await writeTo(x);
        }
      }
    },
    T,
  );
});
