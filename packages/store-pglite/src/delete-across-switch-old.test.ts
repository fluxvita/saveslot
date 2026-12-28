// A log of an earlier release in which deletions were cancelled after a schema switch that changed
// a field's unit (09-event-format.md «The `v` of a per-source deletion»): what those cancellations
// gave is in the unit written in. The log replays to what the release stored, and a deletion on
// such a row gives the converted value. 0.4.0, 0.5.4 and 0.6.0 write the same events there, IDs and
// times apart, so one release's sample stands for them. It is an export the release wrote
// (packages/test-backend/fixtures/unit-switch/<release>.ndjson.gz). Also a deletion that release
// left pending over such a switch (`<release>-pending.json.gz`), which later releases do not let
// happen: cancelled or carried out after the upgrade. Fictional data.

import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import {
  type AnchorStore,
  appendImportEvent,
  applyEvents,
  cancelDeletion,
  confirmDeletion,
  createOpsContext,
  executeDeletion,
  history,
  importIntoStaging,
  previewDeletion,
  query,
  readEvents,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { insertRows } from "./testing/copy-log.fixture.ts";
import { bodyOf } from "./testing/export-file.fixture.ts";
import { replaysAsLive } from "./testing/replays-as-live.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const T = 240_000;
const TENANT = `tn_${"6".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const FIXTURES = new URL("../../test-backend/fixtures/unit-switch/", import.meta.url);
const of = (end: string) =>
  readdirSync(FIXTURES)
    .filter((f) => f.endsWith(end))
    .map((f) => f.slice(0, -end.length));
const releases = of(".ndjson.gz");
/** The log of a store with a deletion pending over the switch, as the release's tables had it. */
interface Pending {
  readonly kind: string;
  readonly deletion: string;
  readonly tables: Readonly<
    Record<"log_events" | "log_content", readonly Record<string, unknown>[]>
  >;
}
const pending = of("-pending.json.gz").flatMap((release) =>
  (
    JSON.parse(
      gunzipSync(readFileSync(new URL(`${release}-pending.json.gz`, FIXTURES))).toString("utf8"),
    ) as Pending[]
  ).map((x) => [`${release}, ${x.kind}`, x] as const),
);

let s: ReusableStore;
let ra: ReusableStore;
let rb: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let minute = 0;
let n = 0;
const now = () =>
  new Date(Date.parse("2026-11-20T08:00:00.000Z") + ++minute * 60_000).toISOString();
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
  dir = mkdtempSync(join(tmpdir(), "saveslot-switch-old-anchor-"));
  s = await openReusable("saveslot-switch-old-");
  ra = await openReusable("saveslot-switch-old-ra-");
  rb = await openReusable("saveslot-switch-old-rb-");
}, T);
afterAll(async () => {
  for (const x of [s, ra, rb]) await x?.close();
  rmSync(dir, { recursive: true, force: true });
}, T);

/** The release's log, imported. */
async function load(release: string) {
  await s.reset();
  const lines = gunzipSync(readFileSync(new URL(`${release}.ndjson.gz`, FIXTURES)))
    .toString("utf8")
    .split("\n")
    .filter((l) => l !== "");
  const staged = await importIntoStaging({ staging: s.store, body: bodyOf(lines) });
  await appendImportEvent(s.store, {
    user: USER as never,
    tenant: TENANT as never,
    manifest: staged.manifest,
    placeholders: staged.placeholders,
    now: now() as never,
  });
  anchor = openFileAnchorStore(join(dir, `anchor-${++n}.json`));
}
const read = async (table: string, title: string): Promise<Any> =>
  ((await query(s.store, ctx(), { table } as never)) as Any).rows.find(
    (r: Any) => r.values.title === title,
  );
const amount = async (table: string, title: string) => {
  const x = (await read(table, title))?.values.amount;
  return x === undefined || x === null ? null : `${x.value} ${x.unit}`;
};
/** What the timeline gives of the undo of the row whose title is "undo". */
async function undone(kind: string): Promise<string[]> {
  const row = await read(kind, "undo");
  const target = kind === "state" ? { entity: row.entity } : { row: row.row };
  const r: Any = await history(s.store, ctx(), { table: kind, ...target } as never);
  return r.entries
    .filter((e: Any) => e.via?.undo !== undefined)
    .flatMap((e: Any) => [e.fields.amount].flat())
    .map((x: Any) => `${x.result} ${x.after?.value} ${x.after?.unit}`);
}
async function remove(words: string): Promise<string> {
  const r = await rows<{ id: string }>(
    `SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq
     WHERE c.path = 'text' AND c.body LIKE $1`,
    [`%"${words}"%`],
  );
  const { binding } = await previewDeletion(s.store, { sources: [r[0]?.id] } as never);
  const c: Any = await confirmDeletion(s.store, anchor, ctx(), {
    binding,
    handle: `dc_${++n}`,
  } as never);
  return c.deletion.id;
}
const cancel = (id: string) =>
  cancelDeletion(s.store, anchor, ctx(), { id, request: { content: "cancel" } } as never);
const lastV = async () =>
  Number(
    (
      await rows(
        "SELECT header::jsonb->>'v' AS v FROM log_events WHERE type LIKE 'deletion.%' ORDER BY seq DESC LIMIT 1",
      )
    )[0]?.v,
  );
const sound = () => replaysAsLive(s.store, ra, rb, { exportedAt: now() });

/** A correction of the row whose title is "undo": the result of each field it gives. */
async function says(kind: string, set: Record<string, unknown>) {
  const row = await read(kind, "undo");
  const r: Any = await write(s.store, ctx(), {
    sv: 2,
    evidence: [{ kind: "user_message", text: `it is ${JSON.stringify(set)}` }],
    ops: [
      {
        table: kind,
        intent: "correct",
        ...(kind === "state" ? { entity: row.entity, valid_from: "2026-01-04" } : { row: row.row }),
        ver: row.ver,
        set,
      },
    ],
  } as never);
  const op = r.ops[0];
  if (op.fields === undefined) return [op.result];
  return Object.values(op.fields as Record<string, Any>).flatMap((x) =>
    [x].flat().map((y) => y.result),
  );
}

describe.each(releases)("a log of %s with deletions cancelled after a unit change", (release) => {
  for (const kind of ["none", "event", "state"]) {
    // 6 kg, corrected to 5 kg, the correction undone; the three deleted together, the unit changed
    // to g, the deletion cancelled: the undo's write-back was given again as 6.
    it(
      `${kind}: a write-back given with its value`,
      async () => {
        await load(release);
        // The timeline gives the write-back in the version now, whichever version the deletion event
        // that gave it last wrote it in.
        expect(await undone(kind)).toEqual(["applied 6000 g"]);
        expect(await amount(kind, "undo")).toBe("6 g");
        await sound();
        // Judged on the write-back in its own version: 6000 g is the value the row has.
        expect(await says(kind, { amount: { value: "6000", unit: "g" } })).toEqual(["noop"]);

        const d = await remove(`${kind} undo two`);
        expect([await lastV(), await amount(kind, "undo")]).toEqual([3, "6000 g"]);
        await sound();
        // What it undid is deleted: nothing of the undo is left.
        expect(await undone(kind)).toEqual(["removed undefined undefined"]);
        await cancel(d);
        expect(await undone(kind)).toEqual(["applied 6000 g"]);
        expect([await lastV(), await amount(kind, "undo")]).toEqual([2, "6000 g"]);
        await sound();
        // What this cancellation gave is read as it gave it, converted once.
        const again = await remove(`${kind} undo two`);
        expect([await lastV(), await amount(kind, "undo")]).toEqual([3, "6000 g"]);
        await sound();
        await cancel(again);
        expect([await lastV(), await amount(kind, "undo")]).toEqual([2, "6000 g"]);
        await sound();
      },
      T,
    );

    // A row written again since is read by what the log last gave, no longer replayed: what the old
    // cancellation gave is in kg, what one that converted gave is in g.
    it.each(["the old cancellation", "one that converted"])(
      `${kind}: a write-back given by %s, the row written again`,
      async (by) => {
        await load(release);
        if (by === "one that converted") await cancel(await remove(`${kind} undo two`));
        expect(await says(kind, { rate: "9.9" })).not.toEqual(["noop"]);
        expect(await says(kind, { amount: { value: "6000", unit: "g" } })).toEqual(["noop"]);
        await sound();
      },
      T,
    );

    it(
      `${kind}: the values of the row's own writes`,
      async () => {
        await load(release);
        expect(await amount(kind, "both")).toBe("5 g");
        const d = await remove(`${kind} both two`);
        expect([await lastV(), await amount(kind, "both")]).toEqual([3, "6000 g"]);
        await sound();
        await cancel(d);
        expect([await lastV(), await amount(kind, "both")]).toEqual([2, "5000 g"]);
        await sound();
        // What this cancellation gave is read as it gave it, converted once.
        const again = await remove(`${kind} both two`);
        expect([await lastV(), await amount(kind, "both")]).toEqual([3, "6000 g"]);
        await sound();
        await cancel(again);
        expect([await lastV(), await amount(kind, "both")]).toEqual([2, "5000 g"]);
        await sound();
      },
      T,
    );
  }
});

describe.each(pending)("a deletion %s pending over a unit change and a field removed", (_, x) => {
  /** A row's hashes as bytes again: the sample has them as PostgreSQL's JSON writes them. */
  const bytes = (r: Record<string, unknown>) =>
    Object.fromEntries(
      Object.entries(r).map(([k, v]) => [
        k,
        typeof v === "string" && /^\\x([0-9a-f]{2})*$/.test(v) ? Buffer.from(v.slice(2), "hex") : v,
      ]),
    );
  const loadPending = async () => {
    await s.reset();
    const { log_events: events, log_content: content } = x.tables;
    await s.store.write(async (tx) => {
      await insertRows(tx, "log_events", events.map(bytes));
      await insertRows(tx, "log_content", content.map(bytes));
      const end = Number(events.at(-1)?.["seq"]);
      await applyEvents(tx, await readEvents(tx, 1 as never, end as never));
    });
    anchor = openFileAnchorStore(join(dir, `anchor-${++n}.json`));
  };
  const loads = async () =>
    ((await query(s.store, ctx(), { table: "lifts" } as never)) as Any).rows.map(
      (r: Any) => `${r.values.load.value} ${r.values.load.unit}`,
    );
  const conflict = async () =>
    (await rows("SELECT state FROM pending_items WHERE type = 'conflict'")).map((r) => r.state);

  it(
    "cancelled: at v = 2, the correction again, converted; the superseded conflict stays so",
    async () => {
      await loadPending();
      expect(await loads()).toEqual(["1240 g"]);
      await cancel(x.deletion);
      expect([await lastV(), await loads()]).toEqual([2, ["1510 g"]]);
      expect(await conflict()).toEqual(["superseded"]);
      await sound();
      await remove("we said secretword");
      expect([await lastV(), await loads()]).toEqual([3, ["1240 g"]]);
      await sound();
    },
    T,
  );

  it(
    "carried out: nothing of it is left",
    async () => {
      await loadPending();
      await executeDeletion(s.store, anchor, {
        tenant: TENANT as never,
        id: x.deletion as never,
        now: new Date(Date.parse("2026-12-20T08:00:00.000Z")).toISOString(),
      } as never);
      expect(await loads()).toEqual(["1240 g"]);
      expect(await conflict()).toEqual(["superseded"]);
      expect(await rows("SELECT 1 FROM log_content WHERE body LIKE '%secretword%'")).toEqual([]);
      await sound();
    },
    T,
  );
});
