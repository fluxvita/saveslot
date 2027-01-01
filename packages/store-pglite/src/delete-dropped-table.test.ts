// Deleting by source what was written to a table dropped since, and cancelling that deletion
// (03-data-model/03-deletion.md «Rows of a table dropped since»), on each kind of table: the words
// and days go, the log replays from empty and imports to the same tables before and after, nothing
// is opened or put back among the items, whether the table was dropped before the deletion was
// confirmed or in its grace period, and the events' `v` says which release replays them
// (09-event-format.md «The `v` of a per-source deletion»). Fictional values.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  appendOperation,
  applyEvents,
  cancelDeletion,
  confirmDeletion,
  createOpsContext,
  createTenant,
  eventsOf,
  executeDeletion,
  pending,
  policySet,
  previewDeletion,
  readBufferOf,
  readEvents,
  readTail,
  resolve,
  restoreTenant,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { registerActors } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { asOfInTx, historyTarget } from "../../kernel/src/read/history.ts";
import { insertRows } from "./testing/copy-log.fixture.ts";
import { replaysAsLive } from "./testing/replays-as-live.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
type Op = Record<string, unknown>;
const T = 240_000;
const TENANT = `tn_${"7".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const A = `ci_${"2".repeat(26)}`;
const B = `ci_${"3".repeat(26)}`;

let s: ReusableStore;
let ra: ReusableStore;
let rb: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let minute = 0;
let n = 0;
let sv = 0;
const now = () =>
  new Date(Date.parse("2026-11-14T09:00:00.000Z") + ++minute * 60_000).toISOString();
const ctx = (actor = USER) =>
  createOpsContext({
    tenant: TENANT,
    actor,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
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
const base = (name: string, fields: readonly Op[], kind: Kind = "none") => ({
  name,
  kind: "base",
  description: name,
  time: TIME[kind],
  fields: [
    ...(kind === "event"
      ? [{ name: "on", type: "date", required: true, description: "the day" }]
      : []),
    ...fields,
  ],
});
const RUNS = base("runs", [text("route")]);
const notes = (kind: Kind) => base("notes", [text("body"), text("extra")], kind);
const MEALS = base("meals", [text("name", { required: true }), text("note")]);
const DISHES = base("dishes", [
  text("dish", { required: true }),
  { name: "meal", type: "ref", description: "with", ref: { table: "meals", target: "row" } },
]);
const ROOMS = base("rooms", [text("name", { required: true }), text("note")], "state");
const BOOKINGS = base("bookings", [
  text("who", { required: true }),
  { name: "room", type: "ref", description: "where", ref: { table: "rooms", target: "entity" } },
]);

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
const w = (words: string, ops: readonly Op[], actor = USER, evidence?: readonly Op[]) =>
  write(s.store, ctx(actor), {
    sv,
    evidence: evidence ?? [{ kind: "user_message", text: words }],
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
const items = async () =>
  (
    await rows(
      "SELECT type, state FROM pending_items WHERE type NOT IN ('schema_change', 'deletion') ORDER BY type",
    )
  ).map((x) => `${x.type} ${x.state}`);
/** The tables of the database holding any of `marks` in any column. */
async function holding(marks: readonly string[]) {
  const out: string[] = [];
  const tables = await rows<{ t: string }>(
    "SELECT table_name AS t FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE'",
  );
  for (const { t } of tables)
    for (const m of marks) {
      const r = await rows(`SELECT 1 FROM "${t}" x WHERE x::text LIKE $1 LIMIT 1`, [`%${m}%`]);
      if (r.length > 0) out.push(`${t} ${m}`);
    }
  return out.sort();
}
const same = () => replaysAsLive(s.store, ra, rb, { exportedAt: now() });
const versionsOf = async (type: string) =>
  (
    await rows<{ v: unknown }>(
      `SELECT header::jsonb ->> 'v' AS v FROM log_events WHERE type = $1 ORDER BY seq`,
      [type],
    )
  ).map((x) => Number(x.v));
const preview = async (...words: string[]): Promise<Any> =>
  previewDeletion(s.store, { sources: await Promise.all(words.map(source)) });
const confirm = (p: Any, handle = "dc_1"): Promise<Any> =>
  confirmDeletion(s.store, anchor, ctx(), { binding: p.binding, handle } as never);
/** Carries the deletion out, or cancels it. */
const end = (how: "executed" | "cancelled", id: string): Promise<Any> =>
  how === "executed"
    ? executeDeletion(s.store, anchor, {
        tenant: TENANT as never,
        id: id as never,
        now: now(),
      } as never)
    : cancelDeletion(
        s.store,
        anchor,
        ctx() as never,
        {
          id,
          request: { content: "cancel" },
        } as never,
      );
const tableId = async (name: string) =>
  (
    await rows<{ body: string }>(
      "SELECT body FROM log_content WHERE path = 'compiled' ORDER BY seq",
    )
  )
    .flatMap((x) => JSON.parse(x.body).tables as Any[])
    .find((t) => t.name === name)?.id as string;

beforeAll(async () => {
  s = await openReusable("saveslot-delete-dropped-");
  ra = await openReusable("saveslot-delete-dropped-a-");
  rb = await openReusable("saveslot-delete-dropped-b-");
}, T);
afterAll(async () => {
  await s?.close();
  await ra?.close();
  await rb?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  sv = 0;
  dir = mkdtempSync(join(tmpdir(), "saveslot-delete-dropped-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await registerActors(s.store, [A, B]);
}, T);
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const DAY = "2026-04-05";
const added = (kind: Kind, body: string, day = DAY): Op => ({
  table: "notes",
  intent: "insert",
  ...(kind === "state" ? { valid_from: day } : {}),
  set: { body, ...(kind === "event" ? { on: day } : {}) },
});
/** A later write to what `r` wrote. */
const changed = (kind: Kind, r: Any, body: string, day = "2026-06-07"): Op => {
  const t = r.ops[0].target;
  return {
    table: "notes",
    intent: "update",
    ...(kind === "state" ? { entity: t.entity, valid_from: day } : { row: t.row }),
    ver: r.ops[0].ver,
    set: { body },
  };
};

describe.each(KINDS)("a table of kind %s, dropped", (kind) => {
  describe.each(["executed", "cancelled"] as const)("the deletion %s", (how) => {
    it(
      "its source deleted whole, another table's row with it; the results give the table's ID",
      async () => {
        await draft([RUNS, notes(kind)]);
        const said = await w("we said secretword", [
          added(kind, "marmalade"),
          { table: "runs", intent: "insert", set: { route: "marmalade lane" } },
        ]);
        await w("we said otherword", [changed(kind, said, "honey")]);
        const id = await tableId("notes");
        await draft([RUNS], ["notes"]);

        const p = await preview("secretword");
        const t = said.ops[0].target;
        const target = {
          table: "notes",
          dropped_table: id,
          ...(kind === "state" ? { entity: t.entity } : { row: t.row }),
        };
        const live = { table: "runs", row: said.ops[1].target.row };
        const targets = (r: Any) =>
          [...r.map((x: Any) => x.target)].sort((a, b) => (a.table < b.table ? -1 : 1));
        expect(targets(p.preview.rows)).toEqual([target, live]);
        const d = await confirm(p);
        expect(targets(d.rows)).toEqual([target, live]);
        // The same confirmation again: the same targets.
        expect(targets((await confirm(p)).rows)).toEqual([target, live]);
        const item: Any = await pending(s.store, ctx(), { id: d.deletion.id } as never);
        const inSlot = (x: Any) => ({ ...x, table: `home.${x.table}` });
        expect([...item.rows].sort((a: Any, b: Any) => (a.table < b.table ? -1 : 1))).toEqual([
          inSlot(target),
          inSlot(live),
        ]);
        expect(await versionsOf("deletion.confirmed")).toEqual([3]);
        await same();

        const r = await end(how, d.deletion.id);
        if (how === "executed") {
          expect(
            await holding(["marmalade", "secretword", ...(kind === "none" ? [] : [DAY])]),
          ).toEqual([]);
        } else {
          expect(targets(r.cancelled.rows)).toEqual([target, live]);
          expect(await versionsOf("deletion.cancelled")).toEqual([2]);
          expect((await holding(["marmalade"])).length).toBeGreaterThan(1);
        }
        await same();
      },
      T,
    );

    it(
      "a new table of the same name: each table's rows by its ID, and what others wrote stays",
      async () => {
        await draft([RUNS, notes(kind)]);
        const old = await w("we said secretword", [added(kind, "marmalade")]);
        const id = await tableId("notes");
        await draft([RUNS], ["notes"]);
        await draft([RUNS, notes(kind)]);
        const again = await w("", [added(kind, "marmalade two")], USER, [
          { kind: "source_ref", id: await source("secretword") },
        ]);
        await w("we said keepword", [added(kind, "kept", "2026-05-06")]);
        const p = await preview("secretword");
        const by = (r: Any) => (kind === "state" ? r.ops[0].target.entity : r.ops[0].target.row);
        expect(
          p.preview.rows
            .map((x: Any) => [x.target.dropped_table, x.target.entity ?? x.target.row])
            .sort((a: Any, b: Any) => (a[0] === undefined ? 1 : b[0] === undefined ? -1 : 0)),
        ).toEqual([
          [id, by(old)],
          [undefined, by(again)],
        ]);
        const d = await confirm(p);
        await end(how, d.deletion.id);
        if (how === "executed")
          expect(await holding(["marmalade", ...(kind === "none" ? [] : [DAY])])).toEqual([]);
        expect((await holding(["kept"])).length).toBeGreaterThan(0);
        await same();
      },
      T,
    );

    it(
      "a field added and written to before the drop: the table as in its last version",
      async () => {
        await draft([RUNS, notes(kind)]);
        const said = await w("we said secretword", [added(kind, "marmalade")]);
        await draft([RUNS, base("notes", [text("body"), text("extra"), text("more")], kind)]);
        await w("we said otherword", [
          { ...changed(kind, said, "honey"), set: { more: "elderflower" } },
        ]);
        await draft([RUNS], ["notes"]);
        const d = await confirm(await preview("secretword"));
        await same();
        await end(how, d.deletion.id);
        if (how === "executed") expect(await holding(["marmalade", "secretword"])).toEqual([]);
        expect((await holding(["elderflower"])).length).toBeGreaterThan(0);
        await same();
      },
      T,
    );

    it(
      "a conflict open after a cancelled deletion, closed by the drop: deleted again",
      async () => {
        await draft([RUNS, notes(kind)]);
        const a = await w("we said first", [added(kind, "plain")]);
        await w("we said winner", [changed(kind, a, "honey", DAY)]);
        await w("we said later", [changed(kind, a, "treacle", DAY)]);
        const first = await confirm(await preview("winner"));
        await end("cancelled", first.deletion.id);
        const before = await items();
        expect(before).toContain("conflict open");
        // The switch closes the item: an event on the row after its first deletion.
        await draft([RUNS], ["notes"]);
        expect(await items()).not.toContain("conflict open");
        const second = await confirm(await preview("winner"), "dc_2");
        await same();
        await end(how, second.deletion.id);
        expect(await items()).not.toContain("conflict open");
        if (how === "executed") expect(await holding(["honey", "winner"])).toEqual([]);
        await same();
      },
      T,
    );

    it(
      "ended before the drop, the same confirmation sent after it: the table named as at first",
      async () => {
        await draft([RUNS, notes(kind)]);
        await w("we said secretword", [added(kind, "marmalade")]);
        const p = await preview("secretword");
        const d = await confirm(p);
        expect(d.rows[0].target).not.toHaveProperty("dropped_table");
        await end(how, d.deletion.id);
        await draft([RUNS], ["notes"]);
        const again = await confirm(p);
        expect(again.deletion.id).toBe(d.deletion.id);
        const targets = (r: Any) => r.rows.map((x: Any) => x.target);
        expect(targets(again)).toEqual(targets(d));
      },
      T,
    );

    it(
      "a conflict open at the drop: the value it was against deleted, no item opened or put back",
      async () => {
        await draft([RUNS, notes(kind)]);
        const a = await w("we said first", [added(kind, "plain")]);
        await w("we said winner", [changed(kind, a, "honey", DAY)]);
        await w("we said later", [changed(kind, a, "treacle", DAY)]);
        expect(await items()).toEqual(["conflict open"]);
        await draft([RUNS], ["notes"]);
        expect(await items()).toEqual(["conflict superseded"]);
        const d = await confirm(await preview("winner"));
        expect(await items()).toEqual(["conflict superseded"]);
        await same();
        await end(how, d.deletion.id);
        expect(await items()).toEqual(["conflict superseded"]);
        if (how === "executed") expect(await holding(["honey", "winner"])).toEqual([]);
        await same();
      },
      T,
    );
  });
});

describe.each(["executed", "cancelled"] as const)("on a dropped table, the deletion %s", (how) => {
  it.each(["low", "mid", "top", "new"])(
    "a write awaiting confirmation at the drop, %s's words deleted: it awaits in no item",
    async (which) => {
      await draft([RUNS, notes("state")]);
      const low = await w("we said lowword", [added("state", "marmalade", "2026-01-04")]);
      const mid = await w("we said midword", [changed("state", low, "honey", "2026-03-08")]);
      const at = (body: string, to: string): Op => ({
        ...changed("state", low, body, "2026-02-10"),
        ver: mid.ops[0].ver,
        valid_to: to,
      });
      // A conflict with `top`; its words gone, still of high impact: it would await.
      if (which === "top") await w("we said topword", [at("syrup", "2026-02-20")]);
      await w("we said newword", [at("treacle", "2026-05-20")]);
      expect(await items()).toHaveLength(1);
      await draft([RUNS], ["notes"]);
      const was = await items();
      const p = await preview(`${which}word`);
      expect(p.preview.now_awaiting).toEqual([]);
      const d = await confirm(p);
      expect(await items()).toEqual(was);
      await same();
      await end(how, d.deletion.id);
      expect(await items()).toEqual(was);
      if (how === "executed") {
        const marks = {
          low: ["marmalade", "2026-01-04"],
          mid: ["honey", "2026-03-08"],
          top: ["syrup", "2026-02-20"],
          new: ["treacle", "2026-02-10", "2026-05-20"],
        }[which] as string[];
        expect(await holding([`${which}word`, ...marks])).toEqual([]);
      }
      await same();
    },
    T,
  );

  it(
    "a value taken before the drop lands anew, with another deletion of the row pending",
    async () => {
      // The words of B alone state 06-01, where what D repeated ends: without them the value taken
      // runs over what E said (`now_overridden`). E says what B did, so the conflict stays open.
      await draft([RUNS, notes("state")]);
      const a = await w("we said firstword", [added("state", "plain", "2026-01-01")]);
      const on = (r: Any, body: string, from: string, to: string): Op => ({
        ...changed("state", a, body, from),
        ver: r.ops[0].ver,
        valid_to: to,
        evidence_by_field: { body: [0] },
      });
      const over = { acknowledge: ["overwrite"] };
      const b = await w("we said secondword", [
        { ...on(a, "honey", "2026-06-01", "2026-12-01"), ...over },
      ]);
      const d = await w("we said takenword", [on(a, "plain", "2026-02-01", "2026-12-01")]);
      const e = await w("we said overword", [
        { ...on(d, "honey", "2026-04-01", "2026-07-01"), ...over },
      ]);
      const [open] = await rows<{ id: string }>(
        "SELECT id FROM pending_items WHERE state = 'open'",
      );
      const item: Any = await pending(s.store, ctx(), { id: open?.id } as never);
      await resolve(s.store, ctx(), {
        id: open?.id,
        item_ver: item.item_ver,
        decision: "take_candidate",
        candidate: 0,
      } as never);
      await w("we said lastword", [{ ...on(e, "treacle", "2026-12-10", "2026-12-20"), ...over }]);
      const id = await tableId("notes");
      await draft([RUNS], ["notes"]);

      const first = await confirm(await preview("lastword"), "dc_1");
      const p = await preview("secondword");
      expect(p.preview.now_overridden).toMatchObject([
        {
          decision: "take_candidate",
          target: { table: "notes", dropped_table: id, entity: b.ops[0].target.entity },
          field: "body",
          before: "honey",
          after: "plain",
        },
      ]);
      const second = await confirm(p, "dc_2");
      expect(second.now_overridden).toEqual(p.preview.now_overridden);
      await same();
      await end(how, second.deletion.id);
      await same();
      await end(how, first.deletion.id);
      if (how === "executed")
        expect(await holding(["secondword", "lastword", "treacle", "2026-12-10"])).toEqual([]);
      await same();
    },
    T,
  );

  it.each(["row", "referrer", "revoke", "later"])(
    "a revoke that awaited its referrers' confirmation: the %s's words deleted, refused before the drop only",
    async (which) => {
      await draft([RUNS, MEALS, DISHES]);
      const a = await w("we said rowword", [
        { table: "meals", intent: "insert", set: { name: "lunch", note: "plain" } },
      ]);
      const on = { table: "meals", row: a.ops[0].target.row };
      const b = await w("we said laterword", [
        { ...on, intent: "update", ver: a.ops[0].ver, set: { note: "honey" } },
      ]);
      await w("we said referrerword", [
        { table: "dishes", intent: "insert", set: { dish: "soup", meal: on.row } },
      ]);
      const r = await w("we said revokeword", [{ ...on, intent: "revoke", ver: b.ops[0].ver }]);
      expect(r.pending[0].reason).toBe("referenced_row");
      if (which !== "revoke")
        await expect(preview(`${which}word`)).rejects.toMatchObject({
          detail: { kind: "referenced_revoke_awaiting" },
        });
      await draft([RUNS], ["meals", "dishes"]);
      const d = await confirm(await preview(`${which}word`));
      await same();
      await end(how, d.deletion.id);
      expect(await items()).toEqual(["awaiting_confirmation superseded"]);
      if (how === "executed") expect(await holding([`${which}word`])).toEqual([]);
      await same();
    },
    T,
  );

  it(
    "a revoke that awaited for another's values: theirs deleted, refused before the drop only",
    async () => {
      await draft([RUNS, ROOMS, BOOKINGS]);
      await policySet(s.store, ctx(), { slot: "home", undo_revoke_others: "user_confirms" });
      const a = await w(
        "we said roomword",
        [
          {
            table: "rooms",
            intent: "insert",
            valid_from: "2026-10-01",
            set: { name: "blue", note: "plain" },
          },
        ],
        A,
      );
      const on = { table: "rooms", entity: a.ops[0].target.entity };
      const week = { valid_from: "2026-10-05", valid_to: "2026-10-10" };
      const b = await w(
        "we said weekword",
        [{ ...on, intent: "update", ver: a.ops[0].ver, ...week, set: { note: "honey" } }],
        B,
      );
      const r = await w(
        "we said revokeword",
        [{ ...on, intent: "revoke", ver: b.ops[0].ver, ...week }],
        A,
      );
      expect(r.pending[0].reason).toBe("other_writer");
      await expect(preview("weekword")).rejects.toMatchObject({
        detail: { kind: "revoke_awaiting_now_effective" },
      });
      await draft([RUNS], ["rooms", "bookings"]);
      const d = await confirm(await preview("weekword"));
      await same();
      await end(how, d.deletion.id);
      expect(await items()).toEqual(["awaiting_confirmation superseded"]);
      if (how === "executed") expect(await holding(["weekword", "honey"])).toEqual([]);
      await same();
    },
    T,
  );

  it(
    "a draft with the table in it rejected before the drop: the table as in its last version in effect",
    async () => {
      await draft([RUNS, notes("none")]);
      await w("we said secretword", [added("none", "marmalade")]);
      // Would rebuild the table, `body` a required field with a constant: it never takes effect.
      await draft(
        [
          RUNS,
          base("notes", [
            text("body", { required: true, backfill: { const: "none" } }),
            text("extra"),
          ]),
        ],
        [],
        "reject",
      );
      expect(sv).toBe(1);
      await draft([RUNS], ["notes"]);
      const d = await confirm(await preview("secretword"));
      await same();
      await end(how, d.deletion.id);
      if (how === "executed") expect(await holding(["marmalade", "secretword"])).toEqual([]);
      await same();
    },
    T,
  );
});

describe.each(KINDS)("a table of kind %s, dropped in the grace period of a deletion", (kind) => {
  const gone = (words: string, value: string, day?: string) => [
    words,
    value,
    ...(kind === "none" || day === undefined ? [] : [day]),
  ];
  describe.each(["executed", "cancelled"] as const)("the deletion %s", (how) => {
    it(
      "no item open: its words and days go, or come back; another table's row with them",
      async () => {
        await draft([RUNS, notes(kind)]);
        const said = await w("we said secretword", [
          added(kind, "marmalade"),
          { table: "runs", intent: "insert", set: { route: "marmalade lane" } },
        ]);
        await w("we said otherword", [changed(kind, said, "honey")]);
        const d = await confirm(await preview("secretword"));
        const id = await tableId("notes");
        await draft([RUNS], ["notes"]);
        await same();
        // Deletions still wait for their time with the table gone, and say so.
        const item: Any = await pending(s.store, ctx(), { id: d.deletion.id } as never);
        expect(item.status).toBe("open");
        const r = await end(how, d.deletion.id);
        await same();
        expect(await versionsOf("deletion.confirmed")).toEqual([1]);
        if (how === "executed") {
          expect(await holding(gone("secretword", "marmalade", DAY))).toEqual([]);
        } else {
          expect(await versionsOf("deletion.cancelled")).toEqual([2]);
          const t = said.ops[0].target;
          expect(r.cancelled.rows.map((x: Any) => x.target)).toContainEqual({
            table: "notes",
            dropped_table: id,
            ...(kind === "state" ? { entity: t.entity } : { row: t.row }),
          });
          expect((await holding(["marmalade"])).length).toBeGreaterThan(1);
        }
        expect((await holding(["honey"])).length).toBeGreaterThan(0);
        // Free for a deletion of its own afterwards, the source still there or not.
        if (how === "cancelled") {
          const again = await confirm(await preview("secretword"), "dc_2");
          await end("executed", again.deletion.id);
          expect(await holding(gone("secretword", "marmalade", DAY))).toEqual([]);
          await same();
        }
      },
      T,
    );

    // The value a conflict stands against, one of its two candidates, or its only candidate.
    it.each(["winner", "later", "both"] as const)(
      "a conflict open at the confirmation, %s deleted: the drop closes it, and nothing opens it again",
      async (which) => {
        await draft([RUNS, notes(kind)]);
        const a = await w("we said first", [added(kind, "plain")]);
        await w("we said winner", [changed(kind, a, "honey", DAY)]);
        await w("we said later", [changed(kind, a, "treacle", DAY)]);
        if (which !== "both") await w("we said third", [changed(kind, a, "syrup", DAY)]);
        const open = (await items()).filter((x) => x === "conflict open");
        expect(open.length).toBeGreaterThan(0);
        const words = which === "both" ? ["winner", "later"] : [which];
        const d = await confirm(await preview(...words));
        await draft([RUNS], ["notes"]);
        const closed = await items();
        expect(closed.filter((x) => x.endsWith(" open"))).toEqual([]);
        await same();
        await end(how, d.deletion.id);
        expect(await items()).toEqual(closed);
        if (how === "executed") {
          const marks = words.flatMap((x) => [x, x === "winner" ? "honey" : "treacle"]);
          expect(await holding(marks)).toEqual([]);
        }
        await same();
      },
      T,
    );

    it(
      "two deletions of the row, the table dropped between them",
      async () => {
        await draft([RUNS, notes(kind)]);
        const said = await w("we said secretword", [added(kind, "marmalade")]);
        await w("we said otherword", [changed(kind, said, "honey")]);
        const first = await confirm(await preview("secretword"));
        await draft([RUNS], ["notes"]);
        const second = await confirm(await preview("otherword"), "dc_2");
        await same();
        await end(how, second.deletion.id);
        await same();
        await end(how, first.deletion.id);
        if (how === "executed")
          expect(await holding(["secretword", "marmalade", "otherword", "honey"])).toEqual([]);
        await same();
      },
      T,
    );
  });
});

describe.each(["executed", "cancelled"] as const)(
  "a state table dropped in the grace period, the deletion %s",
  (how) => {
    // `new`'s write awaits confirmation; one of the others' words deleted, it is judged again.
    it.each(["low", "mid", "new"])(
      "a write awaiting confirmation when %s's words were deleted: no item after the drop",
      async (which) => {
        await draft([RUNS, notes("state")]);
        const low = await w("we said lowword", [added("state", "marmalade", "2026-01-04")]);
        const mid = await w("we said midword", [changed("state", low, "honey", "2026-03-08")]);
        await w("we said newword", [
          {
            ...changed("state", low, "treacle", "2026-02-10"),
            ver: mid.ops[0].ver,
            valid_to: "2026-05-20",
          },
        ]);
        expect(await items()).toHaveLength(1);
        const d = await confirm(await preview(`${which}word`));
        await draft([RUNS], ["notes"]);
        const closed = await items();
        expect(closed.filter((x) => x.endsWith(" open"))).toEqual([]);
        await same();
        await end(how, d.deletion.id);
        expect(await items()).toEqual(closed);
        if (how === "executed") {
          const marks = {
            low: ["marmalade", "2026-01-04"],
            mid: ["honey", "2026-03-08"],
            new: ["treacle", "2026-02-10", "2026-05-20"],
          }[which] as string[];
          expect(await holding([`${which}word`, ...marks])).toEqual([]);
        }
        await same();
      },
      T,
    );
  },
);

// Only a revoke of the whole row awaits its referrers' confirmation, and its words are an operation
// source: without them it still awaits (03-deletion «Operation source»), and the drop closes its item.
it.each(["executed", "cancelled"] as const)(
  "a revoke awaiting its referrers' confirmation, its own words deleted, then both tables dropped: the deletion %s",
  async (how) => {
    await draft([RUNS, MEALS, DISHES]);
    const a = await w("we said rowword", [
      { table: "meals", intent: "insert", set: { name: "lunch", note: "plain" } },
    ]);
    const on = { table: "meals", row: a.ops[0].target.row };
    await w("we said referrerword", [
      { table: "dishes", intent: "insert", set: { dish: "soup", meal: on.row } },
    ]);
    const r = await w("we said revokeword", [{ ...on, intent: "revoke", ver: a.ops[0].ver }]);
    expect(r.pending[0].reason).toBe("referenced_row");
    const d = await confirm(await preview("revokeword"));
    expect(await items()).toEqual(["awaiting_confirmation open"]);
    await same();
    await draft([RUNS], ["meals", "dishes"]);
    const closed = await items();
    expect(closed).toEqual(["awaiting_confirmation superseded"]);
    await same();
    await end(how, d.deletion.id);
    expect(await items()).toEqual(closed);
    if (how === "executed") expect(await holding(["revokeword"])).toEqual([]);
    else expect((await holding(["revokeword"])).length).toBeGreaterThan(0);
    expect((await holding(["rowword"])).length).toBeGreaterThan(0);
    await same();
  },
  T,
);

describe("the v of the events", () => {
  const minimal = async (table: string, row: string, v: number) => {
    const self = Number((await rows("SELECT max(seq) AS s FROM log_events"))[0].s) + 1;
    const [slot] = await rows<{ id: string }>("SELECT id FROM slots");
    const [said] = await rows<{ seq: unknown }>("SELECT max(seq) AS seq FROM sources");
    const at = now();
    return s.store.write(async (tx) => {
      const op = await appendOperation(tx, {
        actor: USER as never,
        now: at as never,
        events: [
          {
            type: "deletion.confirmed",
            v,
            slot: slot?.id,
            blocks: {
              ctx: { now: at, today: at.slice(0, 10), ruleset_version: 1, policy_version: 1 },
              target: {
                deletion: `pi_${"7".repeat(16)}`,
                kind: "privacy",
                due_at: "2026-12-31T00:00:00.000Z",
                sources: [Number(said?.seq)],
                origin: "request",
              },
              positions: [{ seq: self, path: "summary" }],
              summary: { hash: "c".repeat(64) },
              "results/0/target": { table, row, outcome: "sources_changed" },
            },
          },
        ] as never,
      });
      await applyEvents(tx, eventsOf(op));
    });
  };

  it(
    "a deletion that touches no dropped table keeps v = 1, also where the slot has one",
    async () => {
      await draft([RUNS, notes("none")]);
      const r = await w("we said secretword", [
        { table: "runs", intent: "insert", set: { route: "marmalade" } },
      ]);
      await draft([RUNS], ["notes"]);
      const p = await preview("secretword");
      expect(p.preview.rows[0].target).toEqual({ table: "runs", row: r.ops[0].target.row });
      const d = await confirm(p);
      await end("cancelled", d.deletion.id);
      expect(await versionsOf("deletion.confirmed")).toEqual([1]);
      expect(await versionsOf("deletion.cancelled")).toEqual([1]);
    },
    T,
  );

  it(
    "a confirmation or cancellation whose v does not fit its case stops apply",
    async () => {
      await draft([RUNS, notes("none")]);
      const r = await w("we said secretword", [
        added("none", "marmalade"),
        { table: "runs", intent: "insert", set: { route: "marmalade" } },
      ]);
      const [dropped, live] = [await tableId("notes"), await tableId("runs")];
      await draft([RUNS], ["notes"]);
      await expect(minimal(live, r.ops[1].target.row, 3)).rejects.toThrow("at v = 3, not 1");
      await expect(minimal(dropped, r.ops[0].target.row, 1)).rejects.toThrow("at v = 1, not 3");
      const d = await confirm(await preview("secretword"));
      const [slot] = await rows<{ id: string }>("SELECT id FROM slots");
      const at = now();
      await expect(
        s.store.write(async (tx) => {
          const op = await appendOperation(tx, {
            actor: USER as never,
            now: at as never,
            events: [
              {
                type: "deletion.cancelled",
                slot: slot?.id,
                blocks: {
                  ctx: { now: at, today: at.slice(0, 10), ruleset_version: 1, policy_version: 1 },
                  target: { deletion: d.deletion.id, origin: "request" },
                },
              },
            ] as never,
          });
          await applyEvents(tx, eventsOf(op));
        }),
      ).rejects.toThrow("at v = 1, not 2");
    },
    T,
  );
});

it.each(KINDS)(
  "kind %s: deleted, cancelled, deleted again and carried out, the log replayed from empty at each step",
  async (kind) => {
    await draft([RUNS, notes(kind)]);
    const said = await w("we said secretword", [added(kind, "marmalade")]);
    await w("we said otherword", [changed(kind, said, "honey")]);
    await draft([RUNS], ["notes"]);
    const first = await confirm(await preview("secretword"));
    await end("cancelled", first.deletion.id);
    await same();
    // Over the same blocks: what the cancellation restated is cleared with the rest.
    const p = await preview("secretword");
    const second = await confirm(p, "dc_2");
    await same();
    await end("executed", second.deletion.id);
    expect(await versionsOf("deletion.confirmed")).toEqual([3, 3]);
    expect(await versionsOf("deletion.cancelled")).toEqual([2]);
    expect(await holding(["marmalade", "secretword", ...(kind === "none" ? [] : [DAY])])).toEqual(
      [],
    );
    expect((await holding(["honey"])).length).toBeGreaterThan(0);
    await same();
  },
  T,
);

describe.each(KINDS)("a tenant put back from a backup, a table of kind %s dropped", (kind) => {
  type Row = Record<string, unknown>;
  const backup = async () => ({
    events: await rows<Row>("SELECT * FROM log_events ORDER BY seq"),
    content: await rows<Row>("SELECT * FROM log_content ORDER BY seq, path"),
  });
  /** The database as `taken` has it, the live tenant having gone on; then the restore. */
  const restored = async (taken: Awaited<ReturnType<typeof backup>>) => {
    const tail = await s.store.read((tx) => readTail(tx));
    await s.reset();
    await s.store.write(async (tx) => {
      await insertRows(tx, "log_events", taken.events);
      await insertRows(tx, "log_content", taken.content);
      await applyEvents(tx, await readEvents(tx, 1, taken.events.length));
    });
    await anchor.advanceHighWater(TENANT as never, tail?.seq ?? 0);
    const at = new Date(Date.parse("2026-11-18T09:00:00.000Z")).toISOString();
    await restoreTenant({ store: s.store, anchor, tenant: TENANT as never, now: at as never });
    minute = 6 * 24 * 60;
  };
  const start = async () => {
    await draft([RUNS, notes(kind)]);
    const said = await w("we said secretword", [added(kind, "marmalade")]);
    await w("we said otherword", [changed(kind, said, "honey")]);
  };

  it.each(["after the drop", "before the drop"] as const)(
    "the backup from %s, the deletion pending: confirmed again, its v by the log put back",
    async (when) => {
      await start();
      let taken = await backup();
      await draft([RUNS], ["notes"]);
      if (when === "after the drop") taken = await backup();
      await confirm(await preview("secretword"));
      await restored(taken);
      expect(await versionsOf("deletion.confirmed")).toEqual([when === "after the drop" ? 3 : 1]);
      await same();
    },
    T,
  );

  it.each(["after", "before"] as const)(
    "the backup from %s the confirmation, the deletion carried out: carried out again",
    async (when) => {
      await start();
      await draft([RUNS], ["notes"]);
      let taken = await backup();
      const d = await confirm(await preview("secretword"));
      if (when === "after") taken = await backup();
      await end("executed", d.deletion.id);
      await restored(taken);
      expect(await versionsOf("deletion.confirmed")).toEqual([3]);
      expect(await versionsOf("deletion.executed")).toEqual([1]);
      expect(await holding(["marmalade", "secretword", ...(kind === "none" ? [] : [DAY])])).toEqual(
        [],
      );
      await same();
    },
    T,
  );

  it(
    "the backup from after the confirmation, the deletion cancelled: cancelled again",
    async () => {
      await start();
      await draft([RUNS], ["notes"]);
      const d = await confirm(await preview("secretword"));
      const taken = await backup();
      await end("cancelled", d.deletion.id);
      await restored(taken);
      expect(await versionsOf("deletion.cancelled")).toEqual([2]);
      expect((await holding(["marmalade"])).length).toBeGreaterThan(1);
      await same();
    },
    T,
  );
});

describe.each(["executed", "cancelled"] as const)(
  "read as of before the drop, the deletion %s",
  (how) => {
    const VISIBILITY = { kind: "all" } as const;
    /**
     * Reads a row as of now, now and later: `history` does not take a dropped table by its name yet,
     * so its target is found while the table is there, and the reading itself is `history`'s own.
     */
    const reader = async (on: Op) => {
      const params = { mode: "as_of", ...on };
      const target = await s.store.read((tx) => historyTarget(tx, params as never, VISIBILITY));
      const at = (await s.store.read((tx) => readTail(tx)))?.seq as number;
      return async () => {
        const input = {
          actor: USER,
          task: null,
          now: now(),
          visibility: VISIBILITY,
          params,
          read: `rd_${"1".repeat(26)}`,
          reads: readBufferOf(s.store),
        };
        const r = await s.store.read((tx) =>
          asOfInTx(tx, input as never, { ...params, as_of: at } as never, target),
        );
        return r.result.rows.map((x: Any) => ({
          ...(x.valid_from === undefined ? {} : { from: x.valid_from }),
          ...x.values,
        }));
      };
    };

    it(
      "a revoke that awaited its referrers' confirmation: the row is there, not revoked",
      async () => {
        await draft([RUNS, MEALS, DISHES]);
        const a = await w("we said rowword", [
          { table: "meals", intent: "insert", set: { name: "lunch", note: "plain" } },
        ]);
        const on = { table: "meals", row: a.ops[0].target.row };
        await w("we said referrerword", [
          { table: "dishes", intent: "insert", set: { dish: "soup", meal: on.row } },
        ]);
        const r = await w("we said revokeword", [{ ...on, intent: "revoke", ver: a.ops[0].ver }]);
        expect(r.pending[0].reason).toBe("referenced_row");
        const read = await reader(on);
        expect(await read()).toEqual([{ name: "lunch", note: "plain" }]);
        await draft([RUNS], ["meals", "dishes"]);
        const d = await confirm(await preview("referrerword"));
        expect(await read()).toEqual([{ name: "lunch", note: "plain" }]);
        await end(how, d.deletion.id);
        expect(await read()).toEqual([{ name: "lunch", note: "plain" }]);
      },
      T,
    );

    it(
      "a write that awaited confirmation: its value is not given as in effect",
      async () => {
        await draft([RUNS, notes("state")]);
        const low = await w("we said lowword", [added("state", "marmalade", "2026-01-04")]);
        const mid = await w("we said midword", [changed("state", low, "honey", "2026-03-08")]);
        await w("we said newword", [
          {
            ...changed("state", low, "treacle", "2026-02-10"),
            ver: mid.ops[0].ver,
            valid_to: "2026-05-20",
          },
        ]);
        expect(await items()).toHaveLength(1);
        const read = await reader({ table: "notes", entity: low.ops[0].target.entity });
        const before = await read();
        expect(before.map((x: Any) => x.body)).toEqual(["marmalade", "honey"]);
        await draft([RUNS], ["notes"]);
        const d = await confirm(await preview("midword"));
        const given = async () => {
          const got = JSON.stringify(await read());
          return ["marmalade", "honey", "treacle"].filter((x) => got.includes(x));
        };
        expect(await given()).toEqual(["marmalade"]);
        await end(how, d.deletion.id);
        // Carried out, the row's history is removed over a stretch of record time, whole, as on a table
        // still there (03-deletion «The version table when a deletion is executed»).
        expect(await given()).toEqual(how === "executed" ? [] : ["marmalade", "honey"]);
        if (how === "cancelled") expect(await read()).toEqual(before);
      },
      T,
    );
  },
);

describe.each(KINDS)("two people, a table of kind %s dropped", (kind) => {
  describe.each(["executed", "cancelled"] as const)("the deletion %s", (how) => {
    it(
      "one's words deleted, the row changed by the other: the other's stay",
      async () => {
        await draft([RUNS, notes(kind)]);
        const a = await w("we said annword", [added(kind, "marmalade")], A);
        await w("we said benword", [changed(kind, a, "honey")], B);
        await draft([RUNS], ["notes"]);
        const d = await confirm(await preview("annword"));
        await same();
        await end(how, d.deletion.id);
        if (how === "executed")
          expect(
            await holding(["marmalade", "annword", ...(kind === "none" ? [] : [DAY])]),
          ).toEqual([]);
        // An event's day was the first one's to give: without it the row is gone, and the other's
        // words are in the log only.
        const gone = kind === "event" && how === "executed";
        expect((await holding(["honey"])).length > 1).toBe(!gone);
        expect(await holding(["benword"])).not.toEqual([]);
        await same();
      },
      T,
    );

    it(
      "a row the other wrote on one's words goes with them, the other's own row stays",
      async () => {
        await draft([RUNS, notes(kind)]);
        await w("we said annword", [added(kind, "marmalade")], A);
        const cited = await w("", [added(kind, "syrup")], B, [
          { kind: "source_ref", id: await source("annword") },
        ]);
        await w("we said benword", [added(kind, "honey", "2026-05-06")], B);
        await draft([RUNS], ["notes"]);
        const p = await preview("annword");
        expect(p.preview.rows).toHaveLength(2);
        const t = cited.ops[0].target;
        expect(p.preview.rows.map((x: Any) => x.target.entity ?? x.target.row)).toContain(
          t.entity ?? t.row,
        );
        const d = await confirm(p);
        await same();
        await end(how, d.deletion.id);
        if (how === "executed")
          expect(
            await holding(["marmalade", "syrup", "annword", ...(kind === "none" ? [] : [DAY])]),
          ).toEqual([]);
        expect((await holding(["honey"])).length).toBeGreaterThan(1);
        await same();
      },
      T,
    );
  });
});

it.each(["executed", "cancelled"] as const)(
  "a row of a dropped table a premise names: deleted, the mark still the switch's, %s",
  async (how) => {
    await draft([RUNS, notes("none")]);
    const a = await w("we said secretword", [added("none", "marmalade")]);
    await w("we said planword", [
      {
        table: "runs",
        intent: "insert",
        set: { route: "lane" },
        premises: [{ table: "notes", row: a.ops[0].target.row, ver: a.ops[0].ver }],
      },
    ]);
    await draft([RUNS], ["notes"]);
    const decl = () => rows("SELECT state, reason, since::int FROM premise_decls");
    const was = await decl();
    expect(was).toMatchObject([{ state: "changed", reason: "schema_switched" }]);
    const d = await confirm(await preview("secretword"));
    expect(await decl()).toEqual(was);
    await same();
    await end(how, d.deletion.id);
    expect(await decl()).toEqual(was);
    if (how === "executed") expect(await holding(["marmalade", "secretword"])).toEqual([]);
    await same();
  },
  T,
);

describe.each(KINDS)("a table of kind %s with a constant filled in, then dropped", (kind) => {
  it.each(["executed", "cancelled"] as const)(
    "a row deleted: nothing of it left, %s",
    async (how) => {
      await draft([RUNS, notes(kind)]);
      await w("we said openword", [added(kind, "honey", "2026-01-02")]);
      const a = await w("we said secretword", [added(kind, "marmalade")]);
      await w("we said laterword", [changed(kind, a, "syrup")]);
      const filled = text("z", { required: true, backfill: { const: "z" } });
      await draft([RUNS, base("notes", [text("body"), text("extra"), filled], kind)]);
      await draft([RUNS], ["notes"]);
      const d = await confirm(await preview("secretword", "laterword"));
      await same();
      await end(how, d.deletion.id);
      const words = ["marmalade", "syrup", ...(kind === "none" ? [] : [DAY])];
      if (how === "executed") expect(await holding(words)).toEqual([]);
      else expect((await holding(["marmalade"])).length).toBeGreaterThan(0);
      expect((await holding(["honey"])).length).toBeGreaterThan(0);
      await same();
    },
    T,
  );
});
