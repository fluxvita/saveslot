// The check every test here runs under (packages/test-backend/src/interval-ends.fixture.ts): each
// block that keeps a stretch of days names what its ends come from (09-event-format §3.5). That it
// would notice: for each kind of block it knows, a real one written by this version passes, and with
// its `deps` taken out it is reported. And that it reads the log a store has, not one it had before.
// Fictional data.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AppendListener,
  cancelDeletion,
  confirmDeletion,
  createOpsContext,
  createTenant,
  previewDeletion,
  resolve,
  schemaDraft,
  type TenantStore,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { KINDS, ReadLog, readInto, watch } from "../../test-backend/src/interval-ends.fixture.ts";
import { insertRows } from "./testing/copy-log.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const T = 180_000;
const TENANT = `tn_${"4".repeat(26)}`;
let s: ReusableStore;
let dir: string;
let minute = 0;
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
    now: new Date(Date.parse("2026-11-10T08:00:00.000Z") + ++minute * 60_000).toISOString(),
    confirmation: null,
  });

const text = (name: string, more: object = {}) => ({
  name,
  type: "text",
  description: name,
  ...more,
});
async function schema(base: number | null, extra: readonly object[]) {
  const r: Any = await schemaDraft(s.store, ctx(), {
    document: {
      slot: "home",
      base_version: base,
      timezone: "UTC",
      tables: [
        {
          name: "plans",
          kind: "base",
          description: "a plan over time",
          time: { type: "state", granularity: "date" },
          fields: [text("x", { required: true }), text("y"), ...extra],
        },
        {
          name: "notes",
          kind: "base",
          description: "one a day",
          time: { type: "event", field: "on" },
          fields: [
            { name: "on", type: "date", required: true, description: "the day" },
            text("said"),
          ],
        },
      ],
    },
  } as never);
  if (r.item !== undefined && r.item !== null)
    await resolve(s.store, ctx(), {
      id: r.item.id,
      decision: "confirm",
      item_ver: r.item.item_ver,
    } as never);
}
let sv = 1;
const w = async (words: string, op: object): Promise<Any> =>
  (
    (await write(s.store, ctx(), {
      sv,
      evidence: [{ kind: "user_message", text: words }],
      idempotency_key: `k-${++n}`,
      ops: [op],
    } as never)) as Any
  ).ops[0];

/**
 * a from 01-04; b from 03-08; then c over both, acknowledged; on b's version, a write to the next
 * change, a candidate, and one over a change point, awaiting; b's words deleted, and that withdrawn;
 * a required field added with a constant; a note restated with a premise on its own day.
 */
async function history() {
  await s.reset();
  sv = 1;
  await createTenant(s.store, ctx());
  await schema(null, []);
  const plans = { table: "plans" };
  const a = await w("a", {
    ...plans,
    intent: "insert",
    valid_from: "2026-01-04",
    set: { x: "a", y: "a" },
  });
  const on = { ...plans, intent: "update", entity: a.target.entity };
  const b = await w("b", { ...on, ver: a.ver, valid_from: "2026-03-08", set: { x: "b" } });
  const c = await w("c", {
    ...on,
    ver: b.ver,
    valid_from: "2026-02-10",
    valid_to: "2026-05-20",
    set: { x: "c" },
    acknowledge: ["overwrite"],
  });
  await w("candidate", { ...on, ver: b.ver, valid_from: "2026-01-25", set: { x: "d" } });
  await w("awaiting", {
    ...on,
    ver: c.ver,
    valid_from: "2026-05-01",
    valid_to: "2026-06-15",
    set: { x: "e" },
  });
  const source = await s.store.read(
    async (tx) =>
      (
        await tx.query<{ id: string }>(
          `SELECT so.source_id AS id FROM sources so JOIN log_content c ON c.seq = so.seq
           WHERE c.path = 'text' AND c.body LIKE '%"b"%'`,
        )
      ).rows[0]?.id,
  );
  const anchor = openFileAnchorStore(join(dir, `anchor-${++n}.json`));
  const { binding } = await previewDeletion(s.store, { sources: [source] } as never);
  const { deletion } = await confirmDeletion(s.store, anchor, ctx(), {
    binding,
    handle: `dc_${n}`,
  });
  await cancelDeletion(s.store, anchor, ctx() as never, {
    id: deletion.id,
    request: { content: "cancel" },
  });
  // On a plan of its own: a deletion on a row a premise names is not implemented.
  const base = await w("base", { ...plans, intent: "insert", set: { x: "base" } });
  const note = await w("note", {
    table: "notes",
    intent: "insert",
    set: { on: "2026-04-02", said: "hello" },
  });
  await w("note again", {
    table: "notes",
    intent: "update",
    row: note.target.row,
    ver: note.ver,
    premises: [{ table: "plans", entity: base.target.entity, ver: base.ver }],
  });
  await schema(1, [text("z", { required: true, backfill: { const: "z0" } })]);
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "saveslot-interval-ends-"));
  s = await openReusable("saveslot-interval-ends-");
}, T);
afterAll(async () => {
  await s?.close();
  rmSync(dir, { recursive: true, force: true });
}, T);

const readLog = async () => {
  const log = new ReadLog();
  await s.store.read((tx) => readInto(tx, log));
  return log;
};
const everyOp = (log: ReadLog) => new Set([...log.events.values()].map((e) => e.op));
const strip = (x: Any): Any =>
  Array.isArray(x)
    ? x.map(strip)
    : x !== null && typeof x === "object"
      ? Object.fromEntries(
          Object.entries(x)
            .filter(([k]) => k !== "deps")
            .map(([k, v]) => [k, strip(v)]),
        )
      : x;

describe("the check notices", () => {
  beforeAll(history, T);

  it("nothing in what this version writes", async () => {
    const log = await readLog();
    expect(log.unnamed(everyOp(log))).toEqual([]);
  });

  it.each([...KINDS])("a block of kind %s without its deps", async (kind) => {
    const re = new RegExp(`^${kind.replaceAll("*", "[^/]+")}$`);
    const reported: string[] = [];
    const paths: string[] = [];
    const whole = await readLog();
    for (const [seq, e] of whole.events)
      for (const [path, body] of e.blocks) {
        if (!re.test(path) || JSON.stringify(body) === JSON.stringify(strip(body))) continue;
        paths.push(`${seq} ${path}`);
        e.blocks.set(path, strip(body));
        if (whole.unnamed(new Set([e.op])).some((u) => u.seq === seq && u.path === path))
          reported.push(`${seq} ${path}`);
        e.blocks.set(path, body);
      }
    expect(paths).not.toEqual([]);
    expect(reported).not.toEqual([]);
  });

  /** The ends reported in a log of one operation, whose head and whose event 2 have these blocks. */
  const reported = (head: Any, two: Any) => {
    const log = new ReadLog();
    log.add(1, 1, "write.head");
    log.add(2, 1, "write.base");
    for (const [path, body] of Object.entries(head)) log.set(1, path, body);
    for (const [path, body] of Object.entries(two)) log.set(2, path, body);
    return log.unnamed(new Set([1])).map((x) => `${x.path} ${x.end}`);
  };
  const target = { table: "t1", entity: "e_1", op_index: 0 };
  const days = { from: "2026-01-04", to: "2026-03-08" };

  it("deps that name an event the log does not have, or one that writes no row; not one whose blocks were cleared", () => {
    const entry = (event: number) => ({
      "current/0": { field: "f1", valid: days, deps: [{ event, field: "f1", k: 0 }] },
    });
    const both = ["current/0 2026-01-04", "current/0 2026-03-08"];
    expect(reported(entry(99), { target })).toEqual(both);
    expect(reported(entry(2), {})).toEqual(both);
    expect(reported(entry(2), { target })).toEqual(both);
    expect(reported(entry(2), { target: undefined })).toEqual([]);
  });

  it("an interval from now that starts on another day than the operation's", () => {
    const head = (from: string) => ({
      ctx: { now: "2026-01-04T09:00:00.000Z", today: "2026-01-04" },
      "ops/0/valid": { from: { mode: "now" }, to: null },
      "ops/0/premise_valid/0": { during: { from } },
    });
    const two = (from: string) => ({ target, "span/f1/0": { valid: { from } } });
    expect(reported(head("2026-01-04"), two("2026-01-04"))).toEqual([]);
    expect(reported(head("2026-01-04T09:00:00.000Z"), two("2026-01-04"))).toEqual([]);
    expect(reported(head("2026-01-05"), two("2026-01-05"))).toEqual([
      "ops/0/premise_valid/0 2026-01-05",
      "span/f1/0 2026-01-05",
    ]);
  });

  it("a premise's day that is not the one its op writes, by the slot's time zone", () => {
    const head = (at: string, on: unknown, field = "f1") => ({
      compiled: {
        timezone: "Asia/Shanghai",
        tables: [{ id: "t1", time: { type: "event", field: "f1" } }],
      },
      "ops/0/target": { table: "t1", row: "r_1" },
      [`ops/0/set/${field}`]: on,
      "ops/0/premise_valid/0": { at },
    });
    const late = { instant: "2026-01-04T16:01:00.000Z" };
    expect(reported(head("2026-01-04", "2026-01-04"), {})).toEqual([]);
    expect(reported(head("2026-01-05", late), {})).toEqual([]);
    expect(reported(head("2026-01-04T16:01:00.000Z", late), {})).toEqual([]);
    expect(reported(head("2026-01-05", "2026-01-04"), {})).toHaveLength(1);
    expect(reported(head("2026-01-04", late), {})).toHaveLength(1);
    // The same day in a field that is not the row's time: not what gave it.
    expect(reported(head("2026-01-04", "2026-01-04", "f2"), {})).toHaveLength(1);
    expect(reported(head("2026-01-05", late, "f2"), {})).toHaveLength(1);
  });

  it("a block of a kind it does not know that keeps a stretch", async () => {
    const log = await readLog();
    const [seq, e] = [...log.events].at(-1) as [number, { op: number }];
    log.set(seq, "something/0", { valid: { from: "2026-01-04" } });
    expect(log.unnamed(new Set([e.op]))).toMatchObject([
      { path: "something/0", end: "2026-01-04", unlisted: true },
    ]);
  });
});

/** A check told by hand, so that the first one after a change is of the whole log. */
function byHand() {
  const to = { found: [], running: new Set<Promise<void>>() };
  let tell: AppendListener = () => {};
  const store = {
    read: s.store.read.bind(s.store),
    write: s.store.write.bind(s.store),
    listen: (fn: AppendListener) => {
      tell = fn;
      return () => {};
    },
  };
  watch(store as unknown as TenantStore, to);
  const checked = async () => {
    const ops = [...everyOp(await readLog())];
    tell(ops.map((seq) => ({ seq })) as unknown as Parameters<AppendListener>[0]);
    await Promise.all(to.running);
    return ops.length;
  };
  return { to, checked };
}

it("runs a store's checks one after another, and a write asked for meanwhile after them", async () => {
  // A read-only connection beside the store's own would otherwise run two checks at once (they share
  // the log read), or let the next write commit before a check read the state its write left.
  const order: string[] = [];
  const ends: (() => void)[] = [];
  let tell: AppendListener = () => {};
  const store = {
    read: async () => {
      order.push("check");
      await new Promise<void>((r) => ends.push(r));
      order.push("checked");
      // As a store closed under it: nothing is read, nothing found.
      throw Object.assign(new Error("closed"), { code: "store_closed" });
    },
    write: async () => {
      order.push("write");
    },
    listen: (fn: AppendListener) => {
      tell = fn;
      return () => {};
    },
  };
  const to = { found: [], running: new Set<Promise<void>>() };
  watch(store as unknown as TenantStore, to);
  const heads = (seq: number) => [{ seq }] as unknown as Parameters<AppendListener>[0];
  // With no check queued, a write is asked for at once.
  void store.write();
  expect(order).toEqual(["write"]);
  tell(heads(1));
  tell(heads(2));
  const written = store.write();
  const settle = () => new Promise((r) => setTimeout(r, 20));
  await settle();
  expect(order).toEqual(["write", "check"]);
  ends.shift()?.();
  await settle();
  expect(order).toEqual(["write", "check", "checked", "check"]);
  ends.shift()?.();
  await written;
  expect(order).toEqual(["write", "check", "checked", "check", "checked", "write"]);
  await Promise.all(to.running);
  expect(to.found).toEqual([]);
});

/** a from 2025-01-05, b from 03-09, then c from 02-11 to b's day. */
async function threeWrites() {
  await s.reset();
  sv = 1;
  await createTenant(s.store, ctx());
  await schema(null, []);
  const first = await w("a", {
    table: "plans",
    intent: "insert",
    valid_from: "2025-01-05",
    set: { x: "a" },
  });
  const on = { table: "plans", intent: "update", entity: first.target.entity };
  const later = await w("b", { ...on, ver: first.ver, valid_from: "2025-03-09", set: { x: "b" } });
  await w("c", { ...on, ver: later.ver, valid_from: "2025-02-11", set: { x: "c" } });
}

it(
  "the log is read again from the start when a test puts another in its place",
  async () => {
    const { to, checked } = byHand();
    // A short history, then a longer one of other days whose events have the same numbers: kept, the
    // first would stand for the start of the second, and ends in the rest would have no source.
    await threeWrites();
    const short = await checked();
    expect(to.found).toEqual([]);
    await history();
    expect(await checked()).toBeGreaterThan(short);
    expect(to.found).toEqual([]);
  },
  T,
);

it(
  "and when the events of the one before have the same headers, their content other days",
  async () => {
    const { to, checked } = byHand();
    await threeWrites();
    type Row = Record<string, unknown>;
    const rows = (table: string) =>
      s.store.read(async (tx) => (await tx.query<Row>(`SELECT * FROM ${table} ORDER BY seq`)).rows);
    const events = await rows("log_events");
    const content = await rows("log_content");
    const last = Number(events.at(-1)?.["op"]);
    const put = async (keep: (seq: number) => boolean, body: (x: unknown) => unknown) => {
      await s.reset();
      await s.store.write(async (tx) => {
        await insertRows(
          tx,
          "log_events",
          events.filter((x) => keep(Number(x["seq"]))),
        );
        await insertRows(
          tx,
          "log_content",
          content
            .filter((x) => keep(Number(x["seq"])))
            .map((x) => ({ ...x, body: body(x["body"]) })),
        );
      });
    };
    // Up to c, with b on another day; then the log as written, where c ends on b's day.
    await put(
      (seq) => seq < last,
      (x) => (typeof x === "string" ? x.replaceAll("2025-03-09", "2025-03-10") : x),
    );
    await checked();
    expect(to.found).toEqual([]);
    await put(
      () => true,
      (x) => x,
    );
    await checked();
    expect(to.found).toEqual([]);
  },
  T,
);
