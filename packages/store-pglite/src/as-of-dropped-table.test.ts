// `history` with `as_of` on a table dropped since (05-time «The return contract»: a table dropped later is
// taken by the definition of the version covering the position; 04-write-and-read «Visible scope»:
// it is judged by its table ID), and on a name another table has now. Fictional values.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  cancelDeletion,
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  flushReads,
  history,
  previewDeletion,
  query,
  readTail,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
type Op = Record<string, unknown>;
const T = 240_000;
const TENANT = `tn_${"7".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;

let s: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let minute = 0;
let n = 0;
let sv = 0;
const now = () =>
  new Date(Date.parse("2026-11-14T09:00:00.000Z") + ++minute * 60_000).toISOString();
const ctx = (visibility: Any = { kind: "all" }, task = "w") =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task,
    visibility,
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: now(),
    confirmation: null,
  });

const text = (name: string, more: Op = {}) => ({ name, type: "text", description: name, ...more });
const TIME = {
  none: { type: "none" },
  event: { type: "event", field: "on" },
  state: { type: "state", granularity: "date" },
} as const;
type Kind = keyof typeof TIME;
const KINDS = Object.keys(TIME) as Kind[];
const notes = (kind: Kind = "none", more: readonly Op[] = []) => ({
  name: "notes",
  kind: "base",
  description: "notes",
  time: TIME[kind],
  fields: [
    ...(kind === "event" ? [{ name: "on", type: "date", required: true, description: "day" }] : []),
    text("body", { required: true }),
    ...more,
  ],
});
const RUNS = {
  name: "runs",
  kind: "base",
  description: "runs",
  time: { type: "none" },
  fields: [text("place", { required: true })],
};

/** Submits a draft; one that awaits confirmation is `decision`. */
async function draft(
  tables: readonly Op[],
  drop: readonly string[] = [],
  decision: "confirm" | "reject" = "confirm",
) {
  const d: Any = await schemaDraft(s.store, ctx(), {
    document: {
      slot: "home",
      timezone: "UTC",
      base_version: sv === 0 ? null : sv,
      tables,
      ...(drop.length > 0 ? { drop_tables: drop } : {}),
    },
  } as never);
  if (d.outcome === "pending")
    await resolve(s.store, ctx(), {
      id: d.item.id,
      decision,
      item_ver: d.item.item_ver,
    } as never);
  const q = await rows<{ current_sv: unknown }>("SELECT current_sv FROM slots");
  sv = Number(q[0]?.current_sv);
}
const w = (words: string, ops: readonly Op[]) =>
  write(s.store, ctx(), {
    sv,
    evidence: [{ kind: "user_message", text: words }],
    idempotency_key: `k-${++n}`,
    ops,
  } as never) as Promise<Any>;
const rows = <R = Any>(sql: string, p: readonly unknown[] = []) =>
  s.store.read(async (tx) => (await tx.query<R>(sql, p as never)).rows);
const source = async (words: string): Promise<string> => {
  const r = await rows<{ id: string }>(
    `SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq
     WHERE c.path = 'text' AND c.body LIKE $1`,
    [`%${words}%`],
  );
  expect(r).toHaveLength(1);
  return r[0]?.id as string;
};
const seq = async () => Number((await s.store.read((tx) => readTail(tx)))?.seq);
const slotId = async () => (await rows<{ id: string }>("SELECT id FROM slots"))[0]?.id as string;
/** The range of a caller given these tables of the slot by ID, or the whole slot. */
const range = async (tables?: readonly string[]) => ({
  kind: "scoped",
  slots: [
    {
      slot: await slotId(),
      ...(tables === undefined ? {} : { tables: tables.map((table) => ({ table })) }),
    },
  ],
});
const tableId = async (name: string) =>
  (
    await rows<{ table_id: string }>(
      "SELECT DISTINCT table_id FROM catalog WHERE structure::jsonb ->> 'name' = $1",
      [name],
    )
  ).map((x) => x.table_id);
const show = (params: Op, visibility?: Any, task?: string): Promise<Any> =>
  history(s.store, ctx(visibility, task), params as never);
const asOf = (at: unknown, on: Op, visibility?: Any, task?: string) =>
  show({ mode: "as_of", as_of: at, ...on }, visibility, task);
const bodies = (r: Any) => r.rows.map((x: Any) => x.values.body);

const added = (kind: Kind, body: string): Op => ({
  table: "notes",
  intent: "insert",
  set: { body, ...(kind === "event" ? { on: "2026-01-04" } : {}) },
  ...(kind === "state" ? { valid_from: "2026-01-04" } : {}),
});
const targetOf = (r: Any): Op => {
  const { row, entity } = r.ops[0].target;
  return { table: "notes", ...(entity === undefined ? { row } : { entity }) };
};
/** `code`, and what is said beside it. */
const refused = async (p: Promise<unknown>, code: string, more: Op = {}) =>
  expect(
    await p.then(
      () => "answered",
      (e: Any) => ({ code: e.code, ...e.detail }),
    ),
  ).toMatchObject({
    code,
    ...more,
  });

beforeAll(async () => {
  s = await openReusable("saveslot-as-of-dropped-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  sv = 0;
  dir = mkdtempSync(join(tmpdir(), "saveslot-as-of-dropped-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
}, T);
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe.each(KINDS)("as_of on a dropped table, %s", (kind) => {
  it(
    "before the drop: its rows, by the version then; after it, and with no as_of: unknown_table",
    async () => {
      await draft([RUNS, notes(kind)]);
      const on = targetOf(await w("marmalade", [added(kind, "marmalade")]));
      const at = await seq();
      const svThen = sv;
      const before = await asOf(at, on);
      expect(bodies(before)).toEqual(["marmalade"]);
      await draft([RUNS], ["notes"]);
      const after = await asOf(at, on);
      expect(after).toEqual(before);
      expect(after.sv).toBe(svThen);
      expect(after.rows[0].table).toBe("home.notes");
      expect(bodies(await asOf(at, { ...on, table: "home.NOTES" }))).toEqual(["marmalade"]);
      expect((await asOf(at, { ...on, detail: "detailed" })).rows[0].detail).toBeDefined();
      await refused(asOf(await seq(), on), "unknown_table");
      await refused(asOf("2027-01-01T00:00:00Z", on), "unknown_table");
      await refused(show(on), "unknown_table");
      await refused(show({ table: "notes", mode: "changes", since: 1 }), "unknown_table");
      await refused(query(s.store, ctx(), { table: "notes" } as never), "unknown_table");
    },
    T,
  );

  it.each(["executed", "cancelled"] as const)(
    "a source deleted after the drop, %s: what is left, and what came back",
    async (how) => {
      await draft([RUNS, notes(kind)]);
      const one = await w("firstword", [added(kind, "marmalade")]);
      const two = await w("secondword", [added(kind, "honey")]);
      const at = await seq();
      await draft([RUNS], ["notes"]);
      const p: Any = await previewDeletion(s.store, { sources: [await source("firstword")] });
      const d: Any = await confirmDeletion(s.store, anchor, ctx(), {
        binding: p.binding,
        handle: "dc_1",
      } as never);
      // A row whose every write is gone for good is not there, as in any table.
      const left = async () =>
        JSON.stringify([
          await asOf(at, targetOf(one)).catch((e: Any) => e.code),
          await asOf(at, targetOf(two)),
        ]);
      expect(await left()).not.toContain("marmalade");
      expect(await left()).toContain("honey");
      const id = d.deletion.id;
      if (how === "executed")
        await executeDeletion(s.store, anchor, { tenant: TENANT, id, now: now() } as never);
      else
        await cancelDeletion(
          s.store,
          anchor,
          ctx() as never,
          {
            id,
            request: { content: "cancel" },
          } as never,
        );
      expect((await left()).includes("marmalade")).toBe(how === "cancelled");
      expect(await left()).toContain("honey");
    },
    T,
  );
});

describe("a table rebuilt before it was dropped", () => {
  /** The table with `memo` added: a change that makes it a new physical table. */
  const rebuilt = async (first: Op, table: string, fields: readonly Op[]) =>
    draft([{ ...first, id: table, fields }]);
  const fieldIds = async () =>
    JSON.parse(
      (
        await rows<{ body: string }>(
          "SELECT structure::text AS body FROM catalog WHERE structure::jsonb ->> 'name' = 'notes'",
        )
      )[0]?.body as string,
    ).fields as { id: string; name: string }[];
  /** Each read before the drop and after it: the same answer, but for the read's own ID. */
  const alike = async (reads: readonly (readonly [unknown, Op])[], drop: () => Promise<void>) => {
    const all = async () => {
      const out: Any[] = [];
      for (const [at, on] of reads) {
        const { read: _, ...r } = await asOf(at, on);
        out.push(r);
      }
      return out;
    };
    const before = await all();
    await drop();
    expect(await all()).toEqual(before);
    return before;
  };

  it.each(KINDS)(
    "%s: rows written before and after the rebuild, at a moment before it and after: as before the drop",
    async (kind) => {
      await draft([notes(kind), RUNS]);
      const old = targetOf(await w("one", [added(kind, "one")]));
      const early = await seq();
      const [id] = await tableId("notes");
      const ids = await fieldIds();
      await rebuilt(notes(kind), id as string, [
        ...notes(kind).fields.map((f) => ({ ...f, id: ids.find((x) => x.name === f.name)?.id })),
        text("memo"),
      ]);
      const young = targetOf(await w("two", [added(kind, "two")]));
      const late = await seq();
      const r = await alike(
        [
          [early, old],
          [early, young],
          [late, old],
          [late, young],
        ],
        () => draft([], ["notes"]),
      );
      expect(r.map(bodies)).toEqual([["one"], [], ["one"], ["two"]]);
      expect(r.map((x) => x.sv)).toEqual([1, 1, 2, 2]);
    },
    T,
  );

  it(
    "located by key, the key's field renamed at the rebuild: by the name it had at the moment",
    async () => {
      const fields = [text("body", { required: true }), text("topic", { required: true })];
      const table = { ...notes("state"), fields, entity_key: ["topic"] };
      const put = (key: Op, body: string): Op => ({
        table: "notes",
        intent: "update",
        entity_key: key,
        set: { body },
        valid_from: "2026-01-04",
      });
      await draft([table, RUNS]);
      await w("one", [put({ topic: "jam" }, "one")]);
      const early = await seq();
      const [id] = await tableId("notes");
      const ids = await fieldIds();
      const known = (name: string) => ids.find((x) => x.name === name)?.id;
      await rebuilt({ ...table, entity_key: ["subject"] }, id as string, [
        { ...fields[0], id: known("body") },
        { ...fields[1], id: known("topic"), name: "subject" },
        text("memo"),
      ]);
      await w("two", [put({ subject: "tea" }, "two")]);
      const late = await seq();
      await draft([], ["notes"]);
      const key = (k: Op) => ({ table: "notes", entity_key: k });
      const one = await asOf(early, key({ topic: "jam" }));
      expect([one.sv, bodies(one)]).toEqual([1, ["one"]]);
      // Not there yet at that moment, and known all the same.
      const two = await asOf(early, key({ topic: "tea" }));
      expect([two.sv, two.rows]).toEqual([1, []]);
      expect(bodies(await asOf(late, key({ subject: "tea" })))).toEqual(["two"]);
      await refused(asOf(late, key({ topic: "tea" })), "invalid_argument");
      await refused(asOf(early, key({ topic: "salt" })), "not_found");
    },
    T,
  );
});

describe("as_of and the name", () => {
  /** `notes` with a row, dropped, and another table of the name with a row. */
  async function reused() {
    await draft([RUNS, notes()]);
    const old = targetOf(await w("marmalade", [added("none", "marmalade")]));
    const then = await seq();
    await draft([RUNS], ["notes"]);
    const between = await seq();
    await draft([RUNS, notes("none", [text("mood")])]);
    const made = targetOf(await w("honey", [added("none", "honey")]));
    return { old, made, then, between, later: await seq() };
  }

  it(
    "another table has it now: the old one before the drop, the new one once it is made",
    async () => {
      const { old, made, then, between, later } = await reused();
      expect(bodies(await asOf(then, old))).toEqual(["marmalade"]);
      expect((await asOf(then, old)).rows[0].values).not.toHaveProperty("mood");
      expect(bodies(await asOf(later, made))).toEqual(["honey"]);
      await refused(asOf(later, old), "not_found");
      // In between no table had the name: as the name names it now, which has no such row.
      await refused(asOf(between, old), "not_found");
      // The new one's row before it was there: no row, as for any row not written yet.
      expect((await asOf(then, made)).rows).toEqual([]);
    },
    T,
  );

  it(
    "a range that lists tables sees the old one only by its ID; the whole slot sees both",
    async () => {
      const { old, made, then, later } = await reused();
      const ids = await tableId("notes");
      expect(ids).toHaveLength(2);
      const idOf = async (at: number, on: Op) => {
        for (const id of ids) {
          const r = await asOf(at, on, await range([id])).catch(() => undefined);
          if (r !== undefined && r.rows.length > 0) return id;
        }
        return undefined;
      };
      const oldId = await idOf(then, old);
      const newId = await idOf(later, made);
      expect(new Set([oldId, newId])).toEqual(new Set(ids));
      await refused(asOf(then, old, await range([newId as string])), "not_found");
      await refused(asOf(later, made, await range([oldId as string])), "unknown_table");
      expect(bodies(await asOf(then, old, await range()))).toEqual(["marmalade"]);
    },
    T,
  );

  it(
    "a range without the dropped table's ID: unknown_table, and nothing says it was there",
    async () => {
      await draft([RUNS, notes()]);
      const on = targetOf(await w("marmalade", [added("none", "marmalade")]));
      const at = await seq();
      await draft([RUNS], ["notes"]);
      const runs = await range(await tableId("runs"));
      const e = await asOf(at, on, runs).catch((x: Any) => x);
      const never = await asOf(at, { ...on, table: "nones" }, runs).catch((x: Any) => x);
      expect({ code: e.code, ...e.detail, name: "" }).toEqual({
        code: never.code,
        ...never.detail,
        name: "",
      });
      expect(e.code).toBe("unknown_table");
    },
    T,
  );

  it(
    "as_of a read, and a task's last read, of the table before it was dropped",
    async () => {
      await draft([RUNS, notes("state")]);
      const on = targetOf(await w("marmalade", [added("state", "marmalade")]));
      const r: Any = await query(s.store, ctx(undefined, "look"), { table: "notes" } as never);
      expect(r.rows).toHaveLength(1);
      // Kept in the buffer until a flush in the local mode, written at once in the server mode.
      await flushReads(s.store, { ...ctx(), trigger: "flushReads" });
      const [kept] = await rows<{ read_id: string }>(
        "SELECT read_id FROM read_log WHERE task = 'look'",
      );
      const read = kept?.read_id;
      expect(read).toMatch(/^rd_/);
      await draft([RUNS], ["notes"]);
      expect(bodies(await asOf({ read }, on))).toEqual(["marmalade"]);
      expect(bodies(await asOf({ task: "look" }, on))).toEqual(["marmalade"]);
      await refused(asOf({ task: "other" }, on), "unknown_table");
      await refused(asOf({ read }, on, await range(await tableId("runs"))), "unknown_table");
    },
    T,
  );

  /** Table `name`'s document under the name `to`, the table and its fields by their IDs. */
  const renamedTo = async (doc: Any, to: string, now: string) => {
    const [r] = await rows<{ table_id: string; structure: string }>(
      `SELECT table_id, structure FROM catalog WHERE structure::jsonb ->> 'name' = $1
       ORDER BY sv DESC, table_id DESC LIMIT 1`,
      [now],
    );
    const fields = JSON.parse(r?.structure as string).fields as Any[];
    return {
      ...doc,
      id: r?.table_id,
      name: to,
      fields: doc.fields.map((f: Any) => ({ ...f, id: fields.find((x) => x.name === f.name).id })),
    };
  };

  it(
    "two tables still there that swapped names: named as now, whatever the moment",
    async () => {
      const ideas = { ...notes(), name: "ideas" };
      await draft([notes(), ideas]);
      const on = targetOf(await w("marmalade", [added("none", "marmalade")]));
      const at = await seq();
      await draft([await renamedTo(notes(), "spare", "notes"), ideas]);
      await draft([await renamedTo(ideas, "notes", "ideas")]);
      await draft([await renamedTo(notes(), "ideas", "spare")]);
      await refused(asOf(at, on), "not_found");
      expect(bodies(await asOf(at, { ...on, table: "ideas" }))).toEqual(["marmalade"]);
    },
    T,
  );

  const KEYED = (name: string) => ({
    ...notes("state", [text("topic", { required: true })]),
    name,
    entity_key: ["topic"],
  });
  const keyed = (table: string, body: string): Op => ({
    table,
    intent: "update",
    entity_key: { topic: "jam" },
    set: { body },
    valid_from: "2026-01-04",
  });

  it(
    "a table renamed to a dropped one's name: an ID says which, a key means the one then",
    async () => {
      await draft([KEYED("notes"), KEYED("ideas")]);
      const a = targetOf(await w("one", [keyed("notes", "marmalade")]));
      const b = targetOf(await w("two", [keyed("ideas", "honey")]));
      const at = await seq();
      await draft([RUNS], ["notes"]);
      // The operation the drop's last event belongs to.
      const [last] = await rows<{ op: unknown }>("SELECT max(op) AS op FROM log_events");
      const dropped = Number(last?.op);
      await draft([await renamedTo(KEYED("ideas"), "notes", "ideas")]);
      expect(bodies(await asOf(at, a))).toEqual(["marmalade"]);
      expect(bodies(await asOf(at, b))).toEqual(["honey"]);
      const key = { table: "notes", entity_key: { topic: "jam" } };
      expect(bodies(await asOf(at, key))).toEqual(["marmalade"]);
      expect(bodies(await asOf(await seq(), key))).toEqual(["honey"]);
      // A key the dropped table never held: not looked for in the other.
      await w("three", [{ ...keyed("notes", "syrup"), entity_key: { topic: "tea" } }]);
      await refused(asOf(at, { ...key, entity_key: { topic: "tea" } }), "not_found");
      // The drop's own operation is of the version without the table.
      expect(bodies(await asOf(dropped - 1, a))).toEqual(["marmalade"]);
      await refused(asOf(dropped, a), "not_found");
    },
    T,
  );

  it(
    "`dropped`: the operation that dropped the table last so named; one before it reads it",
    async () => {
      await draft([notes(), RUNS]);
      const on = targetOf(await w("marmalade", [added("none", "marmalade")]));
      const early = await seq();
      await draft([await renamedTo(notes(), "papers", "notes")]);
      const mid = await seq();
      await draft([RUNS], ["papers"]);
      const papers = { ...on, table: "papers" };
      const e: Any = await show(papers).catch((x) => x);
      expect(e.code).toBe("unknown_table");
      expect(e.detail.nearest).not.toContain("papers");
      const by = e.detail.dropped.seq;
      expect(bodies(await asOf(by - 1, papers))).toEqual(["marmalade"]);
      for (const p of [
        () => asOf(by, papers),
        () => show({ table: "papers", mode: "changes", since: 1 }),
        () => asOf(by, { ...papers, table: "home.papers" }),
      ])
        await refused(p(), "unknown_table", { dropped: { seq: by } });
      // By the name it had at the moment only; under the name before, nothing says it was dropped.
      expect(bodies(await asOf(early, on))).toEqual(["marmalade"]);
      expect(bodies(await asOf(mid, papers))).toEqual(["marmalade"]);
      await refused(asOf(mid, on), "unknown_table");
      expect(((await show(on).catch((x) => x)) as Any).detail).not.toHaveProperty("dropped");
      expect(
        ((await query(s.store, ctx(), { table: "papers" } as never).catch((x) => x)) as Any).detail,
      ).not.toHaveProperty("dropped");
    },
    T,
  );

  it(
    "a ref to a row of a table dropped too, revoked by then: dangling_ref, as before the drop",
    async () => {
      const links = {
        ...notes(),
        name: "links",
        fields: [
          text("body", { required: true }),
          {
            name: "note",
            type: "ref",
            description: "note",
            ref: { table: "notes", target: "row" },
          },
        ],
      };
      await draft([RUNS, notes(), links]);
      const a = await w("one", [added("none", "marmalade")]);
      const row = a.ops[0].target.row;
      const l = await w("two", [
        { table: "links", intent: "insert", set: { body: "see", note: row } },
      ]);
      const r = await w("three", [{ table: "notes", row, intent: "revoke", ver: a.ops[0].ver }]);
      for (const item of r.pending ?? [])
        await resolve(s.store, ctx(), {
          id: item.id,
          decision: "confirm",
          item_ver: item.item_ver,
        } as never);
      const at = await seq();
      const on = { table: "links", row: l.ops[0].target.row, detail: "detailed" };
      const before = await asOf(at, on);
      expect(before.rows[0].marks).toMatchObject({
        dangling_ref: [{ field: "note", state: "revoked" }],
      });
      await draft([RUNS], ["notes", "links"]);
      expect(await asOf(at, on)).toEqual(before);
    },
    T,
  );

  it(
    "a derived table dropped: refused as one still there is",
    async () => {
      const derived = {
        name: "bodies",
        kind: "derived",
        description: "each body once",
        rule: {
          sql: "SELECT body, count(*) AS n FROM notes GROUP BY body",
          time_dependency: "none",
        },
        fields: [
          { name: "body", description: "body" },
          { name: "n", description: "how many" },
        ],
      };
      await draft([RUNS, notes(), derived]);
      const on = { table: "bodies", row: `r_${"0".repeat(26)}` };
      const at = await seq();
      const said = async () => {
        const e: Any = await asOf(at, on).catch((x) => x);
        return { code: e.code, ...e.detail };
      };
      const there = await said();
      expect(there.code).not.toBe("unknown_table");
      await draft([RUNS], ["bodies"]);
      expect(await said()).toEqual(there);
    },
    T,
  );

  it(
    "a bare name another slot's table has: the ID says which, else ambiguous_table",
    async () => {
      await draft([RUNS, KEYED("notes")]);
      const a = targetOf(await w("one", [keyed("notes", "marmalade")]));
      const at = await seq();
      await draft([RUNS], ["notes"]);
      await schemaDraft(s.store, ctx(), {
        document: { slot: "work", timezone: "UTC", base_version: null, tables: [KEYED("notes")] },
      } as never);
      expect(bodies(await asOf(at, a))).toEqual(["marmalade"]);
      const key = { table: "notes", entity_key: { topic: "jam" } };
      await refused(asOf(at, key), "invalid_argument", {
        reason: "ambiguous_table",
        candidates: ["home.notes", "work.notes"],
      });
      expect(bodies(await asOf(at, { ...key, table: "home.notes" }))).toEqual(["marmalade"]);
    },
    T,
  );

  it(
    "a later page after the drop goes on from the first page's moment",
    async () => {
      await draft([RUNS, notes("state")]);
      const a = await w("marmalade", [added("state", "marmalade")]);
      const on = targetOf(a);
      await w("honey", [
        {
          ...on,
          intent: "update",
          ver: a.ops[0].ver,
          set: { body: "honey" },
          valid_from: "2026-03-01",
        },
      ]);
      const future = "2027-01-01T00:00:00Z";
      const first = await asOf(future, { ...on, limit: 1 });
      expect(bodies(first)).toEqual(["marmalade"]);
      await draft([RUNS], ["notes"]);
      const next = await asOf(future, { ...on, limit: 1, position: first.next_position });
      expect(bodies(next)).toEqual(["honey"]);
    },
    T,
  );
});
