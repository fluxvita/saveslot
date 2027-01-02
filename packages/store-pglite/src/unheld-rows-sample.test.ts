// Stores 0.7.3 wrote in which one change dropped every field some rows had been written in
// (unheld-rows-sample-make.test.ts made packages/test-backend/fixtures/unheld-rows). `once`, and
// `added-first` (the field kept was added after the rows): no read could tell the rows' `ver`, and
// the table could not be read; `cancelled`: a deletion of one of them confirmed and cancelled since.
// Opening puts those right (02-architecture §4 `openTenant`). `twice`: a further change then left
// the rows out of the table, which opening does not put back. An event table keeps its time field,
// and is right as it is. Fictional data.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import {
  type AnchorStore,
  applyEvents,
  cancelDeletion,
  confirmDeletion,
  createOpsContext,
  executeDeletion,
  history,
  pending,
  previewDeletion,
  query,
  readEvents,
  reconcileLog,
  repairLeftovers,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { insertRows } from "./testing/copy-log.fixture.ts";
import { replaysAsLive } from "./testing/replays-as-live.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
// biome-ignore lint/suspicious/noExplicitAny: rows and results read as JSON
type Any = any;
type Kind = "state" | "event" | "none";
interface Sample {
  readonly name: string;
  readonly kind: Kind;
  readonly history: "once" | "added-first" | "twice" | "cancelled";
  readonly rows: readonly { readonly name: string; readonly id: string; readonly ver: string }[];
  readonly shown: { readonly refused?: string; readonly rows?: readonly Any[] };
  readonly tables: Readonly<Record<string, readonly Record<string, unknown>[]>>;
}
const samples = JSON.parse(
  gunzipSync(
    readFileSync(new URL("../../test-backend/fixtures/unheld-rows/0.7.3.json.gz", import.meta.url)),
  ).toString("utf8"),
) as Sample[];
const named = (of: (x: Sample) => boolean) => samples.filter(of).map((x) => [x.name, x] as const);

const TENANT = `tn_${"6".repeat(26)}`;
const TIME = {
  state: { type: "state", granularity: "date" },
  event: { type: "event", field: "on" },
  none: { type: "none" },
} as const;
let s: ReusableStore;
let a: ReusableStore;
let b: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let minute = 0;
let stores = 0;
const now = () => new Date(Date.UTC(2026, 10, 10, 9, ++minute)).toISOString();
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: `u_${"1".repeat(26)}`,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: now(),
    confirmation: null,
  });
beforeAll(async () => {
  s = await openReusable("saveslot-unheld-");
  a = await openReusable("saveslot-unheld-a-");
  b = await openReusable("saveslot-unheld-b-");
  dir = mkdtempSync(join(tmpdir(), "saveslot-unheld-"));
}, T);
afterAll(async () => {
  for (const x of [s, a, b]) await x?.close();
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
/** The store as 0.7.3 left it. */
async function load(x: Sample) {
  await s.reset();
  minute = 0;
  anchor = openFileAnchorStore(join(dir, `anchor-${++stores}.json`));
  const { log_events: events = [], log_content: content = [], ...left } = x.tables;
  await s.store.write(async (tx) => {
    await insertRows(tx, "log_events", events.map(bytes));
    await insertRows(tx, "log_content", content.map(bytes));
    const end = Number(events.at(-1)?.["seq"]);
    await applyEvents(tx, await readEvents(tx, 1 as never, end as never));
  });
  await s.store.write(async (tx) => {
    for (const [t, rows] of Object.entries(left)) {
      if (!/^(t_t|counts|entity_keys)/.test(t)) continue;
      await tx.query(`DELETE FROM "${t}"`);
      await insertRows(tx, t, rows.map(bytes));
    }
  });
}
const tables = async () => {
  const names = await s.store.read((tx) =>
    tx.query<{ t: string }>(
      "SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' ORDER BY 1",
    ),
  );
  const out: Record<string, string[]> = {};
  for (const { t } of names.rows)
    out[t] = (
      await s.store.read((tx) => tx.query<Any>(`SELECT to_jsonb(x) AS r FROM "${t}" x`))
    ).rows
      .map((x) => JSON.stringify(x.r))
      .sort();
  return out;
};
const rows = async (): Promise<Any[]> =>
  ((await query(s.store, ctx(), { table: "plans" } as never)) as Any).rows;
const shown = async () =>
  (await rows())
    .map((r) => ({ id: r.row ?? r.entity, ver: r.ver, y: r.values.y }))
    .sort((x, y) => (x.id < y.id ? -1 : 1));
const expected = (x: Sample, of: (name: string) => boolean) =>
  x.rows
    .filter((r) => of(r.name))
    .map((r) => ({ id: r.id, ver: r.ver, y: r.name === "K" ? "kept" : null }))
    .sort((p, q) => (p.id < q.id ? -1 : 1));
const same = () => replaysAsLive(s.store, a, b, { exportedAt: now() });
const on = (x: Sample, name: string) => ({
  table: "plans",
  [x.kind === "state" ? "entity" : "row"]: x.rows.find((r) => r.name === name)?.id,
});
const from = (x: Sample) => (x.kind === "state" ? { valid_from: "2026-01-01" } : {});
const svOf = (x: Sample) => (x.history === "once" || x.history === "cancelled" ? 2 : 3);
/** The table with one more field. */
async function another(x: Sample) {
  const text = (name: string) => ({ name, type: "text", description: name });
  const day = { name: "on", type: "date", required: true, description: "the day" };
  await schemaDraft(s.store, ctx(), {
    document: {
      slot: "home",
      base_version: svOf(x),
      timezone: "UTC",
      tables: [
        {
          name: "plans",
          kind: "base",
          description: "a plan",
          time: TIME[x.kind],
          fields: [
            ...(x.kind === "event" ? [day] : []),
            ...["y", ...(x.history === "twice" ? ["z"] : []), "more"].map(text),
          ],
        },
      ],
    },
  } as never);
  const open: Any = await pending(s.store, ctx(), { type: "schema_change" } as never);
  for (const { id } of open.items) {
    const d: Any = await pending(s.store, ctx(), { id } as never);
    await resolve(s.store, ctx(), { id, decision: "confirm", item_ver: d.item_ver } as never);
  }
}
/** What was said of `name`, deleted; carried out, or cancelled. */
async function remove(name: string, how: "executed" | "cancelled") {
  const like = `%words ${name}%`;
  const source = await s.store.read((tx) =>
    tx.query<{ id: string }>(
      `SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq
       WHERE c.path = 'text' AND c.body LIKE $1`,
      [like],
    ),
  );
  const sources = [source.rows[0]?.id as string];
  const { binding } = await previewDeletion(s.store, { sources } as never);
  const d: Any = await confirmDeletion(s.store, anchor, ctx(), {
    binding,
    handle: "dc_9",
  } as never);
  const { id } = d.deletion;
  if (how === "cancelled") {
    const request = { content: "cancel" };
    await cancelDeletion(s.store, anchor, ctx() as never, { id, request } as never);
    return;
  }
  const at = "2026-12-24T00:00:00.000Z";
  await executeDeletion(s.store, anchor, { tenant: TENANT, id, now: at } as never);
  const left = await s.store.read((tx) =>
    tx.query("SELECT 1 FROM log_content WHERE body LIKE $1", [like]),
  );
  expect(left.rows).toEqual([]);
}

it("twelve stores; a table that could not be read where its rows had no cell", () => {
  expect(samples).toHaveLength(12);
  for (const x of samples)
    if (x.kind !== "event" && x.history !== "twice")
      expect([x.name, x.shown.refused]).toEqual([x.name, "internal"]);
    else expect([x.name, x.shown.refused]).toEqual([x.name, undefined]);
});

describe.each(named((x) => x.history !== "twice"))("%s, opened", (_, x) => {
  const unread = x.kind !== "event";

  it(
    "is read, with no value changed, as a replay gives it; opened again, nothing changes",
    async () => {
      await load(x);
      if (unread) await expect(rows()).rejects.toMatchObject({ code: "internal" });
      const events = (await tables())["log_events"];
      const r = await repairLeftovers(s.store);
      expect(r.failed).toEqual([]);
      const ids = x.rows.map((y) => y.id).sort();
      if (x.history !== "cancelled") expect([...r.repaired].sort()).toEqual(unread ? ids : []);
      if (x.history === "cancelled")
        expect((await shown()).map((y) => [y.id, y.y])).toEqual(ids.map((id) => [id, null]));
      else expect(await shown()).toEqual(expected(x, () => true));
      const once = await tables();
      expect(once["log_events"]).toEqual(events);
      expect(await repairLeftovers(s.store)).toEqual({ repaired: [], failed: [] });
      expect(await tables()).toEqual(once);
      await same();
    },
    T,
  );

  it(
    "takes a write, a further change, and a deletion",
    async () => {
      await load(x);
      await repairLeftovers(s.store);
      const { ver } = (await shown()).find((y) => y.id === x.rows[0]?.id) as { ver: string };
      await write(s.store, ctx(), {
        sv: svOf(x),
        ops: [{ ...on(x, "A"), intent: "update", ver, ...from(x), set: { y: "5" } }],
      } as never);
      await another(x);
      expect((await shown()).map((y) => y.y).sort()).toEqual(["5", null].sort());
      await remove("B", "executed");
      expect((await shown()).map((y) => y.y)).toEqual(["5"]);
      await same();
    },
    T,
  );
});

it(
  "the repair stopped on the way leaves the store as it was",
  async () => {
    const x = samples.find((y) => y.name === "state, once") as Sample;
    await load(x);
    const before = await tables();
    let writes = 0;
    const stopped = new Proxy(s.store as Any, {
      get: (t, k) => {
        const v = Reflect.get(t, k, t);
        if (typeof v !== "function") return v;
        if (k !== "write") return v.bind(t);
        return (fn: (tx: Any) => unknown) =>
          v.call(t, async (tx: Any) => {
            await fn(tx);
            writes += 1;
            throw new Error("stopped");
          });
      },
    });
    const r = await repairLeftovers(stopped);
    expect(writes).toBeGreaterThan(0);
    expect(r.failed.length).toBeGreaterThan(0);
    expect(await tables()).toEqual(before);
  },
  T,
);

describe.each(named((x) => x.history === "twice" && x.kind !== "event"))(
  "%s: rows a further change left out",
  (_, x) => {
    /** Replayed from empty, or imported, the log gives every row the table lacks. */
    const lacks = async (names: readonly string[], sv = svOf(x)) => {
      await a.reset();
      const r = await reconcileLog({ live: s.store, scratch: a.store });
      const current = (r.mismatches as Any[]).filter((m) => m.table === `t_t1_v${sv}`);
      const ids = names.map((n) => x.rows.find((y) => y.name === n)?.id);
      expect([...new Set(current.map((m) => m.row))].sort()).toEqual(ids.sort());
    };

    it(
      "are not put back by opening; the rest is read, written to and changed",
      async () => {
        await load(x);
        expect(await repairLeftovers(s.store)).toEqual({ repaired: [], failed: [] });
        expect(await shown()).toEqual(expected(x, (n) => n === "K"));
        await expect(
          history(s.store, ctx(), { ...on(x, "A"), mode: "timeline" } as never),
        ).rejects.toMatchObject({ code: "not_found" });
        await another(x);
        expect(await shown()).toEqual(expected(x, (n) => n === "K"));
        await lacks(["A", "B"], svOf(x) + 1);
      },
      T,
    );

    it(
      "one written to by its ID and the ver kept of it is there again",
      async () => {
        await load(x);
        const ver = x.rows[0]?.ver;
        await write(s.store, ctx(), {
          sv: svOf(x),
          ops: [{ ...on(x, "A"), intent: "update", ver, ...from(x), set: { y: "5" } }],
        } as never);
        expect((await shown()).map((y) => y.y).sort()).toEqual(["5", "kept"]);
        await lacks(["B"]);
      },
      T,
    );

    it.each(["executed", "cancelled"] as const)(
      "what one was written from is deleted, and nothing of it left; or the deletion cancelled (%s)",
      async (how) => {
        await load(x);
        await remove("A", how);
        expect((await shown()).map((y) => y.y).sort()).toEqual(
          how === "executed" ? ["kept"] : ["kept", null].sort(),
        );
        await lacks(["B"]);
      },
      T,
    );
  },
);
