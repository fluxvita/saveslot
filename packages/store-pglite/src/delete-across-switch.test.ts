// Deleting by source, and cancelling it, on rows written before a schema switch that rebuilt their
// table (03-data-model/03-deletion.md «Replay rules»): judged in the version written in, on the
// values as written, the result converted; the events' `v` (09-event-format.md «The `v` of a
// per-source deletion»). Each log replays from empty and imports to the same tables. Fictional values.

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
  policySet,
  previewDeletion,
  query,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { registerActors, valuesLeftBehind } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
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
const kg = {
  name: "load",
  type: "quantity",
  unit: "kg",
  scale: 2,
  description: "x",
};
const lifts = (kind: Kind, fields: readonly Op[]) => ({
  name: "lifts",
  kind: "base",
  description: "lifts",
  time: TIME[kind],
  fields: [
    ...(kind === "event"
      ? [{ name: "on", type: "date", required: true, description: "the day" }]
      : []),
    ...fields,
  ],
});
/** The switches a row is taken through, and what 1.24 and 1.21 kg read as after each. */
const TO = {
  unit: { load: { ...kg, unit: "g" }, old: "1240", mid: "1210" },
  scale: { load: { ...kg, scale: 1 }, old: "1.2", mid: "1.2" },
} as const;
const FIRST = [kg, text("note"), text("extra")];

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
const end = async (how: "executed" | "cancelled", id: string): Promise<Any> => {
  if (how === "cancelled")
    return cancelDeletion(
      s.store,
      anchor,
      ctx() as never,
      {
        id,
        request: { content: "cancel" },
      } as never,
    );
  const r = await executeDeletion(s.store, anchor, {
    tenant: TENANT as never,
    id: id as never,
    now: now(),
  } as never);
  // No copy left behind (04-contract-types §8.4): one across the switch may be past telling.
  expect((await s.store.read((tx) => valuesLeftBehind(tx))).left).toEqual([]);
  return r;
};
beforeAll(async () => {
  s = await openReusable("saveslot-delete-switched-");
  ra = await openReusable("saveslot-delete-switched-a-");
  rb = await openReusable("saveslot-delete-switched-b-");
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
  dir = mkdtempSync(join(tmpdir(), "saveslot-delete-switched-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await registerActors(s.store, [A, B]);
}, T);
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const DAY = "2026-04-05";
/** A write's values: a load in kilograms, whatever unit the table has now. */
const given = (set: Op): Op =>
  typeof set["load"] === "string" ? { ...set, load: { value: set["load"], unit: "kg" } } : set;
const added = (kind: Kind, set: Op, day = DAY): Op => ({
  table: "lifts",
  intent: "insert",
  ...(kind === "state" ? { valid_from: day } : {}),
  set: { ...given(set), ...(kind === "event" ? { on: day } : {}) },
});
/** A later write to what `r` wrote, seeing `seen` (the last write when not given). */
const changed = (kind: Kind, r: Any, set: Op, seen: Any = r, day = DAY): Op => {
  const t = r.ops[0].target;
  return {
    table: "lifts",
    intent: "correct",
    ...(kind === "state" ? { entity: t.entity, valid_from: day } : { row: t.row }),
    ver: seen.ops[0].ver,
    set: given(set),
  };
};
/** The version mark of what `r` wrote, as read now. */
const verOf = async (r: Any, actor = USER): Promise<string> => {
  const t = r.ops[0].target;
  const read: Any = await query(s.store, ctx(actor), { table: "lifts" } as never);
  return read.rows.find(
    (x: Any) => x[t.row === undefined ? "entity" : "row"] === (t.row ?? t.entity),
  ).ver;
};
const undoing = (r: Any, of: Any): Op => {
  const t = r.ops[0].target;
  return {
    table: "lifts",
    ...(t.row !== undefined ? { row: t.row } : { entity: t.entity }),
    revert: { undo: of.seq },
  };
};
/** The business rows as they read now, without IDs. */
const shown = async (): Promise<Any[]> => {
  const t = (
    await rows<{ body: string }>(
      "SELECT body FROM log_content WHERE path = 'compiled' ORDER BY seq",
    )
  )
    .map((x) => JSON.parse(x.body).tables.find((y: Any) => y.name === "lifts"))
    .at(-1);
  const col = (name: string) => t.fields.find((f: Any) => f.name === name)?.id;
  const out = await rows<{ r: Any }>(`SELECT to_jsonb(x) AS r FROM "${t.physical.table}" x`);
  return out
    .map(({ r }) => (typeof r === "string" ? JSON.parse(r) : r))
    .filter((r) => r.revoked !== true)
    .map((r) =>
      Object.fromEntries(
        ["load", "reps", "note", "extra", "place"].flatMap((f) => {
          const id = col(f);
          const c = Object.keys(r).find((k) => k === `f_${id}` || k === id || k === `f_${id}_v`);
          return c === undefined ? [] : [[f, r[c] === null ? null : String(r[c])]];
        }),
      ),
    );
};

describe.each(KINDS)("a table of kind %s", (kind) => {
  describe.each(["unit", "scale"] as const)("its %s changed", (to) => {
    it(
      "the correction before the switch deleted: the value before it, converted; the cancellation puts it back",
      async () => {
        await draft([lifts(kind, FIRST)]);
        const a = await w("we said keepword", [added(kind, { load: "1.24", note: "first" })]);
        await w("we said secretword", [changed(kind, a, { load: "1.51" })]);
        await draft([lifts(kind, [TO[to].load, text("note"), text("extra")])]);
        const before = await shown();
        const d = await confirm(await preview("secretword"));
        expect(await shown()).toMatchObject([{ load: TO[to].old, note: "first" }]);
        expect(await versionsOf("deletion.confirmed")).toEqual([3]);
        await same();
        await end("cancelled", d.deletion.id);
        expect(await shown()).toEqual(before);
        expect(await versionsOf("deletion.cancelled")).toEqual([2]);
        await same();
      },
      T,
    );

    it(
      "every source of the row deleted, then cancelled: the converted value again",
      async () => {
        await draft([lifts(kind, FIRST)]);
        await w("we said secretword", [added(kind, { load: "1.24" })]);
        await draft([lifts(kind, [TO[to].load, text("note"), text("extra")])]);
        const d = await confirm(await preview("secretword"));
        expect(await shown()).toEqual([]);
        await same();
        await end("cancelled", d.deletion.id);
        expect(await shown()).toMatchObject([{ load: TO[to].old }]);
        await same();
      },
      T,
    );

    it(
      "a row corrected again after the switch: the later value stays, and is there without the first",
      async () => {
        await draft([lifts(kind, FIRST)]);
        const a = await w("we said secretword", [added(kind, { load: "1.24", note: "marmalade" })]);
        await draft([lifts(kind, [TO[to].load, text("note"), text("extra")])]);
        await w("we said keepword", [changed(kind, a, { load: "7" })]);
        const d = await confirm(await preview("secretword"));
        const r = await shown();
        if (kind === "event") {
          // Its day, required, was that source's too.
          expect(r).toEqual([]);
          await same();
          return;
        }
        expect(r).toHaveLength(1);
        expect(Number(r[0].load)).toBe(to === "unit" ? 7000 : 7);
        expect(r[0].note).toBeNull();
        await same();
        await end("executed", d.deletion.id);
        expect(await holding(["marmalade", "secretword"])).toEqual([]);
        await same();
      },
      T,
    );
  });

  it(
    "two values made equal by the switch are two for the writes before it, in either order",
    async () => {
      await draft([lifts(kind, FIRST)]);
      const a = await w("we said keepword", [added(kind, { load: "1.24" })]);
      await w("we said secretword", [changed(kind, a, { load: "1.21" })]);
      // Written on the version before that correction: it corroborates it.
      await w("we said thirdword", [changed(kind, a, { load: "1.21" })], A);
      await draft([lifts(kind, [TO.unit.load, text("note"), text("extra")])]);
      const d = await confirm(await preview("secretword"));
      expect(await shown()).toMatchObject([{ load: TO.unit.mid }]);
      const second = await confirm(await preview("thirdword"), "dc_2");
      expect(await shown()).toMatchObject([{ load: TO.unit.old }]);
      await same();
      await end("cancelled", d.deletion.id);
      expect(await shown()).toMatchObject([{ load: TO.unit.mid }]);
      await same();
      await end("cancelled", second.deletion.id);
      expect(await shown()).toMatchObject([{ load: TO.unit.mid }]);
      await same();
    },
    T,
  );

  it(
    "a field removed: a source that wrote only it can be deleted; it counted for existence",
    async () => {
      await draft([lifts(kind, FIRST)]);
      const a = await w("we said keepword", [added(kind, { note: "honey" })]);
      await w("we said secretword", [changed(kind, a, { extra: "marmalade" })]);
      await draft([{ ...lifts(kind, [kg, text("note")]), drop_fields: ["extra"] }]);
      const d = await confirm(await preview("secretword"));
      expect(await shown()).toMatchObject([{ note: "honey" }]);
      await same();
      await end("executed", d.deletion.id);
      expect(await holding(["marmalade", "secretword"])).toEqual([]);
      await same();
    },
    T,
  );

  it(
    "two switches, then the deletion: converted through both, and nothing left in any version's table",
    async () => {
      await draft([lifts(kind, FIRST)]);
      const a = await w("we said keepword", [added(kind, { load: "1.24", note: "honey" })]);
      await w("we said secretword", [changed(kind, a, { load: "1.51", note: "marmalade" })]);
      await draft([lifts(kind, [TO.unit.load, text("note"), text("extra")])]);
      await draft([{ ...lifts(kind, [TO.unit.load, text("note")]), drop_fields: ["extra"] }]);
      const d = await confirm(await preview("secretword"));
      expect(await shown()).toMatchObject([{ load: "1240", note: "honey" }]);
      await same();
      await end("executed", d.deletion.id);
      expect(await holding(["marmalade", "secretword"])).toEqual([]);
      await same();
    },
    T,
  );

  // The last rebuild is not the last version: what follows is judged in the shape it was written in.
  it.each(["executed", "cancelled"] as const)(
    "an optional field added after the switch, and written: that write deleted, the deletion %s",
    async (how) => {
      await draft([lifts(kind, FIRST)]);
      const a = await w("we said keepword", [added(kind, { load: "1.24" })]);
      await draft([lifts(kind, [TO.unit.load, text("note"), text("extra")])]);
      const last = [TO.unit.load, text("note"), text("extra"), text("place")];
      await draft([lifts(kind, last)]);
      await w("we said secretword", [
        changed(kind, a, { place: "marmalade" }, { ops: [{ ver: await verOf(a) }] }),
      ]);
      const before = await shown();
      const d = await confirm(await preview("secretword"));
      await same();
      await end(how, d.deletion.id);
      await same();
      expect(await shown()).toMatchObject([
        { load: "1240", place: how === "executed" ? null : "marmalade" },
      ]);
      if (how === "cancelled") expect(await shown()).toEqual(before);
      else expect(await holding(["marmalade", "secretword"])).toEqual([]);
    },
    T,
  );

  // A `v` stays in the log for good: by the row touched, and by the last rebuild.
  it(
    "the version mark goes by the row: higher when written between two rebuilds, not when only after the last",
    async () => {
      await draft([lifts(kind, FIRST)]);
      await w("we said oldword", [added(kind, { load: "1.24" }, "2026-06-05")]);
      await draft([lifts(kind, [TO.unit.load, text("note"), text("extra")])]);
      await w("we said midword", [added(kind, { load: "1300" }, "2026-06-06")]);
      await draft([lifts(kind, FIRST)]);
      await w("we said newword", [added(kind, { load: "1.4" }, "2026-06-07")]);
      const before = await shown();
      expect(before).toHaveLength(3);
      for (const words of ["newword", "midword", "oldword"]) {
        const d = await confirm(await preview(words), `dc_${words}`);
        expect(await shown()).toHaveLength(2);
        await same();
        await end("cancelled", d.deletion.id);
        await same();
      }
      expect(await versionsOf("deletion.confirmed")).toEqual([1, 3, 3]);
      expect(await versionsOf("deletion.cancelled")).toEqual([1, 2, 2]);
      expect(await shown()).toEqual(expect.arrayContaining(before));
    },
    T,
  );

  it(
    "an optional field added after the switch, written twice: the later write deleted, and cancelled",
    async () => {
      const last = [TO.unit.load, text("note"), text("extra"), text("place")];
      await draft([lifts(kind, FIRST)]);
      const a = await w("we said keepword", [added(kind, { load: "1.24" })]);
      await draft([lifts(kind, last.slice(0, 3))]);
      await draft([lifts(kind, last)]);
      const seen = async () => ({ ops: [{ ver: await verOf(a) }] });
      await w("we said thirdword", [changed(kind, a, { place: "honey" }, await seen())]);
      await w("we said secretword", [changed(kind, a, { place: "marmalade" }, await seen())]);
      const p = await preview("secretword");
      expect(p.preview.rows).toHaveLength(1);
      const d = await confirm(p);
      expect(await shown()).toMatchObject([{ load: "1240", place: "honey" }]);
      await same();
      await end("cancelled", d.deletion.id);
      expect(await shown()).toMatchObject([{ load: "1240", place: "marmalade" }]);
      await same();
    },
    T,
  );

  it.each([
    ["the last rebuild", false],
    ["one rebuild, before the next", true],
  ] as const)(
    "two fields grouped after %s, a conflict on one of them: an unrelated source after the switch deleted leaves it open",
    async (_, again) => {
      const g = [TO.unit.load, text("note"), text("extra")];
      const both = { together: [["note", "extra"]] };
      await draft([lifts(kind, FIRST)]);
      const a = await w("we said keepword", [
        added(kind, { load: "1.24", note: "honey", extra: "one" }),
      ]);
      await w("we said secretword", [changed(kind, a, { load: "1.51" })]);
      await draft([lifts(kind, g)]);
      await draft([{ ...lifts(kind, g), ...both }]);
      const seen = { ops: [{ ver: await verOf(a) }] };
      await w("we said thirdword", [changed(kind, a, { note: "tea" }, seen)]);
      await w("we said fourthword", [changed(kind, a, { extra: "two" }, seen)], A);
      expect(await items()).toEqual(["conflict open"]);
      if (again) await draft([{ ...lifts(kind, [kg, text("note"), text("extra")]), ...both }]);
      const before = await shown();
      expect(before).toMatchObject([{ note: "tea", extra: "one" }]);
      const d = await confirm(await preview("secretword"));
      expect(await items()).toEqual(["conflict open"]);
      expect(await shown()).toMatchObject([
        { load: again ? "1.24" : "1240", note: "tea", extra: "one" },
      ]);
      await same();
      await end("cancelled", d.deletion.id);
      expect(await items()).toEqual(["conflict open"]);
      expect(await shown()).toEqual(before);
      await same();
    },
    T,
  );

  it.each(["executed", "cancelled"] as const)(
    "a required field made optional after the switch: the source that gave it deleted, the deletion %s",
    async (how) => {
      const note = text("note", { required: true });
      await draft([lifts(kind, [kg, note, text("extra")])]);
      const a = await w("we said keepword", [added(kind, { load: "1.24", note: "plain" })]);
      await w("we said secretword", [changed(kind, a, { note: "marmalade" })]);
      await draft([lifts(kind, [TO.unit.load, note, text("extra")])]);
      await draft([lifts(kind, [TO.unit.load, text("note"), text("extra")])]);
      const b = await w("we said thirdword", [
        added(kind, { load: "2", note: "treacle" }, "2026-06-07"),
      ]);
      await w("we said fourthword", [changed(kind, b, { extra: "x" }, b, "2026-06-07")]);
      const before = await shown();
      for (const words of ["secretword", "thirdword"]) {
        const d = await confirm(await preview(words), `dc_${words}`);
        await same();
        await end(how, d.deletion.id);
        await same();
        if (how === "executed") expect(await holding([words])).toEqual([]);
        else expect(await shown()).toHaveLength(before.length);
        if (how === "cancelled") expect(await shown()).toEqual(expect.arrayContaining(before));
      }
      if (how === "executed") expect(await holding(["marmalade", "treacle"])).toEqual([]);
    },
    T,
  );

  it(
    "the sources before the switch, then those after it: both confirmations at v = 3",
    async () => {
      await draft([lifts(kind, FIRST)]);
      const a = await w("we said secretword", [added(kind, { load: "1.24" })]);
      await draft([lifts(kind, [TO.unit.load, text("note"), text("extra")])]);
      await w("we said otherword", [changed(kind, a, { note: "honey" })]);
      const first = await confirm(await preview("secretword"));
      await same();
      const second = await confirm(await preview("otherword"), "dc_2");
      expect(await shown()).toEqual([]);
      expect(await versionsOf("deletion.confirmed")).toEqual([3, 3]);
      await same();
      await end("executed", first.deletion.id);
      await end("executed", second.deletion.id);
      await same();
    },
    T,
  );

  it(
    "a candidate superseded at the switch stays so when the other side of its conflict is deleted",
    async () => {
      await draft([lifts(kind, FIRST)]);
      const a = await w("we said keepword", [added(kind, { extra: "one", note: "honey" })]);
      await w("we said secretword", [changed(kind, a, { extra: "marmalade" })]);
      const c = await w("we said thirdword", [changed(kind, a, { extra: "three" })], A);
      expect(c.ops[0].conflicts ?? c.items ?? c).toBeDefined();
      expect(await items()).toEqual(["conflict open"]);
      await draft([{ ...lifts(kind, [kg, text("note")]), drop_fields: ["extra"] }]);
      expect(await items()).toEqual(["conflict superseded"]);
      const d = await confirm(await preview("secretword"));
      expect(await items()).toEqual(["conflict superseded"]);
      expect(await shown()).toMatchObject([{ note: "honey" }]);
      await same();
      await end("cancelled", d.deletion.id);
      expect(await items()).toEqual(["conflict superseded"]);
      await same();
    },
    T,
  );

  // The item is on the unit it was opened with, whatever is grouped since: at the switch as in a replay.
  it.each([
    { was: "grouped", since: "no longer", at: "superseded", left: "honey" },
    { was: "alone", since: "grouped", at: "open", left: "three" },
  ])(
    "a candidate on a field $was when written, $since when the other field is removed: $at, and the other side deleted",
    async ({ was, at, left }) => {
      const both = { together: [["note", "extra"]] };
      const one = lifts(kind, FIRST);
      await draft([was === "grouped" ? { ...one, ...both } : one]);
      const a = await w("we said keepword", [added(kind, { extra: "one", note: "honey" })]);
      await w("we said secretword", [changed(kind, a, { note: "marmalade" })]);
      await w("we said thirdword", [changed(kind, a, { note: "three" })], A);
      expect(await items()).toEqual(["conflict open"]);
      await draft([was === "grouped" ? one : { ...one, ...both }]);
      await draft([{ ...lifts(kind, [kg, text("note")]), drop_fields: ["extra"] }]);
      expect(await items()).toEqual([`conflict ${at}`]);
      const d = await confirm(await preview("secretword"));
      expect(await shown()).toMatchObject([{ note: left }]);
      expect(await items()).toEqual(["conflict superseded"]);
      await same();
      await end("cancelled", d.deletion.id);
      expect(await shown()).toMatchObject([{ note: "marmalade" }]);
      expect(await items()).toEqual([`conflict ${at}`]);
      await same();
    },
    T,
  );

  // Closed by a later write of its own writer, before the switch: the switch superseded nothing.
  it.each([
    ["a field grouped with it removed", true, "both"],
    ["a field grouped with it removed", true, "the first"],
    ["the unit of another changed", false, "both"],
    ["the unit of another changed", false, "the first"],
  ] as const)(
    "a conflict overwritten before a switch, %s (%s), and %s of the other sides deleted: the candidate takes effect",
    async (_, drops, which) => {
      const both = { together: [["note", "extra"]] };
      await draft([{ ...lifts(kind, FIRST), ...both }]);
      const a = await w("we said keepword", [
        added(kind, { load: "1.24", note: "honey", extra: "one" }),
      ]);
      await w("we said secretword", [changed(kind, a, { note: "mint" })]);
      await w("we said jamword", [changed(kind, a, { note: "jam" })], A);
      expect(await items()).toEqual(["conflict open"]);
      const seen = { ops: [{ ver: await verOf(a, A) }] };
      const c = await w("we said jellyword", [changed(kind, a, { note: "jelly" }, seen)], A);
      const reasons = async () =>
        (
          await rows<{ r: string }>(
            `SELECT c.body::jsonb ->> 'reason' AS r FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path = 'target'
             WHERE e.type = 'item.superseded' ORDER BY e.seq`,
          )
        ).map((x) => x.r);
      expect(await reasons()).toEqual(["overwritten"]);
      await draft([
        drops
          ? { ...lifts(kind, [kg, text("note")]), drop_fields: ["extra"] }
          : { ...lifts(kind, [TO.unit.load, text("note"), text("extra")]), ...both },
      ]);
      expect(await reasons()).toEqual(["overwritten"]);
      const before = await shown();
      const p = await preview(...(which === "both" ? ["secretword", "jellyword"] : ["secretword"]));
      // A field removed since is not told of, by its ID least of all.
      expect(JSON.stringify(p.preview)).toContain(which === "both" ? '"note":"jam"' : '"rows"');
      expect(JSON.stringify(p.preview)).not.toMatch(drops ? /"f\d+"|"one"/ : /"f\d+"/);
      const d = await confirm(p);
      expect(await shown()).toMatchObject([{ note: which === "both" ? "jam" : "jelly" }]);
      await same();
      if (which === "both") {
        await end("cancelled", d.deletion.id);
        expect(await shown()).toEqual(before);
      } else {
        await end("executed", d.deletion.id);
        await w("take it back", [undoing(a, c)]);
        expect(await shown()).toMatchObject([{ note: "jam" }]);
      }
      expect(await items()).toEqual(["conflict superseded"]);
      await same();
    },
    T,
  );

  // Closed by a write that had read it, the item is not opened again, a switch or not.
  it.each([
    ["grouped", "both", "both"],
    ["grouped", "both", "one"],
    ["alone", "one", "both"],
    ["alone", "one", "one"],
  ] as const)(
    "a conflict overwritten on a field %s when written (%s, then %s), and only what overwrote it deleted: the other side reads, and no item opens",
    async (_, first, then) => {
      const one = lifts(kind, FIRST);
      const both = { ...one, together: [["note", "extra"]] };
      await draft([first === "both" ? both : one]);
      const a = await w("we said keepword", [
        added(kind, { load: "1.24", note: "honey", extra: "one" }),
      ]);
      await w("we said mintword", [changed(kind, a, { note: "mint" })]);
      await w("we said jamword", [changed(kind, a, { note: "jam" })], A);
      const seen = { ops: [{ ver: await verOf(a, A) }] };
      await w("we said jellyword", [changed(kind, a, { note: "jelly" }, seen)], A);
      expect(await items()).toEqual(["conflict superseded"]);
      if (then !== first) await draft([then === "both" ? both : one]);
      await draft([{ ...lifts(kind, [kg, text("note")]), drop_fields: ["extra"] }]);
      const before = await shown();
      const d = await confirm(await preview("jellyword"));
      expect(await shown()).toMatchObject([{ note: "mint" }]);
      expect(await items()).toEqual(["conflict superseded"]);
      await same();
      await end("cancelled", d.deletion.id);
      expect(await shown()).toEqual(before);
      expect(await items()).toEqual(["conflict superseded"]);
      await same();
    },
    T,
  );

  it.each(kind === "state" ? ["a field it gave removed", "a unit changed"] : [])(
    "a write awaiting confirmation overwritten before a switch, %s, and what it was over deleted: it takes effect",
    async (what) => {
      await draft([lifts(kind, FIRST)]);
      const low = await w("we said lowword", [
        added(kind, { load: "1.24", note: "marmalade", extra: "one" }, "2026-01-04"),
      ]);
      const mid = await w("we said secretword", [
        changed(kind, low, { note: "honey" }, low, "2026-03-08"),
      ]);
      const over = (set: Op, seen: Any) => ({
        ...changed(kind, low, set, seen, "2026-02-10"),
        valid_to: "2026-05-20",
      });
      // Over the change of 03-08: of high impact.
      await w("we said treacleword", [over({ note: "treacle", extra: "two" }, mid)], A);
      expect(await items()).toEqual(["awaiting_confirmation open"]);
      // Its writer, having read it, writes the same days again.
      const seen = { ops: [{ ver: await verOf(low, A) }] };
      await w(
        "we said jellyword",
        [
          {
            ...over({ note: "jelly" }, seen),
            valid_to: "2026-02-20",
          },
        ],
        A,
      );
      expect(await items()).toEqual(["awaiting_confirmation superseded"]);
      await draft([
        what === "a unit changed"
          ? lifts(kind, [TO.unit.load, text("note"), text("extra")])
          : { ...lifts(kind, [kg, text("note")]), drop_fields: ["extra"] },
      ]);
      const before = await shown();
      const d = await confirm(await preview("secretword", "jellyword"));
      expect((await shown()).map((x) => x.note)).toEqual(["marmalade", "treacle", "marmalade"]);
      await same();
      await end("cancelled", d.deletion.id);
      expect(await shown()).toEqual(before);
      await same();
    },
    T,
  );

  // One item for the whole write, on the fields it gave, or on existence: not on one grouped with them.
  it.each(["a change", "the row"])(
    "taking back %s of another's awaits confirmation: open after a field grouped with it is removed, and in a replay",
    async (what) => {
      await draft([{ ...lifts(kind, FIRST), together: [["note", "extra"]] }]);
      await policySet(s.store, ctx(), { slot: "home", undo_revoke_others: "user_confirms" });
      const a = await w(
        "we said keepword",
        [added(kind, { load: "1.24", extra: "one", note: "honey" })],
        B,
      );
      await w("we said secretword", [changed(kind, a, { load: "1.51" })], B);
      const b = await w(
        "we said thirdword",
        [changed(kind, a, { note: "tea" }, { ops: [{ ver: await verOf(a) }] })],
        B,
      );
      const { revert, ...on } = undoing(a, b);
      const r = await w(
        "take it back",
        [
          what === "the row"
            ? {
                ...on,
                intent: "revoke",
                ver: await verOf(a),
                ...(kind === "state" ? { valid_from: DAY } : {}),
              }
            : { ...on, revert },
        ],
        A,
      );
      expect(r.pending[0].reason).toBe("other_writer");
      const open = ["awaiting_confirmation open"];
      await draft([{ ...lifts(kind, [kg, text("note")]), drop_fields: ["extra"] }]);
      expect(await items()).toEqual(open);
      const before = await shown();
      // The words of what is taken back, gone: nothing left to confirm of the change, the row still.
      for (const [words, then, row] of [
        ["secretword", "open", { load: "1.24", note: "tea" }],
        ["thirdword", what === "the row" ? "open" : "superseded", { load: "1.51", note: "honey" }],
      ] as const) {
        const d = await confirm(await preview(words), `dc_${words}`);
        expect(await items()).toEqual([`awaiting_confirmation ${then}`]);
        expect(await shown()).toMatchObject([row]);
        await same();
        await end("cancelled", d.deletion.id);
        expect(await items()).toEqual(open);
        expect(await shown()).toEqual(before);
        await same();
      }
    },
    T,
  );

  it.each(kind === "state" ? ["grouped", "alone"] : [])(
    "a conflict on a field %s when written that would await confirmation once the other side is deleted: by the unit of its item",
    async (was) => {
      const one = lifts(kind, FIRST);
      const both = { ...one, together: [["note", "extra"]] };
      await draft([was === "grouped" ? both : one]);
      const low = await w("we said lowword", [
        added(kind, { note: "marmalade", extra: "one" }, "2026-01-04"),
      ]);
      const mid = await w("we said midword", [
        changed(kind, low, { note: "honey" }, low, "2026-03-08"),
      ]);
      const at = (note: string, to: string) => ({
        ...changed(kind, low, { note }, mid, "2026-02-10"),
        valid_to: to,
      });
      await w("we said topword", [at("syrup", "2026-02-20")]);
      // Over the change of 03-08: of high impact, had `topword` not made it a conflict.
      await w("we said newword", [at("treacle", "2026-05-20")], A);
      expect(await items()).toEqual(["conflict open"]);
      await draft([was === "grouped" ? one : both]);
      await draft([{ ...lifts(kind, [kg, text("note")]), drop_fields: ["extra"] }]);
      const then = was === "grouped" ? ["conflict superseded"] : ["conflict open"];
      expect(await items()).toEqual(then);
      const p = await preview("topword");
      const d = await confirm(p);
      expect(await items()).toEqual(
        was === "grouped"
          ? ["conflict superseded"]
          : ["awaiting_confirmation open", "conflict superseded"],
      );
      await same();
      await end("cancelled", d.deletion.id);
      expect((await items()).filter((x) => x.endsWith("open"))).toEqual(
        was === "grouped" ? [] : ["conflict open"],
      );
      await same();
    },
    T,
  );

  it(
    "an old value outside the bounds tightened since shows again as it was written, and stays on later writes",
    async () => {
      const reps = (more: Op = {}) => ({
        name: "reps",
        type: "integer",
        description: "how many",
        ...more,
      });
      await draft([lifts(kind, [reps(), text("note")])]);
      const a = await w("we said keepword", [added(kind, { reps: 90 })]);
      await w("we said secretword", [changed(kind, a, { reps: 5 })]);
      await draft([lifts(kind, [reps({ max: 10, backfill: { const: 0 } }), text("note")])]);
      const d = await confirm(await preview("secretword"));
      expect(await shown()).toMatchObject([{ reps: "90" }]);
      await same();
      await end("executed", d.deletion.id);
      await same();
      const seen = { ops: [{ ver: await verOf(a) }] };
      await w("we said fourthword", [changed(kind, a, { note: "tea" }, seen)]);
      expect(await shown()).toMatchObject([{ reps: "90", note: "tea" }]);
      const last = { ops: [{ ver: await verOf(a) }] };
      await expect(
        w("we said fifthword", [changed(kind, a, { reps: 91 }, last)]),
      ).rejects.toMatchObject({ code: "validation_failed" });
      await same();
    },
    T,
  );

  it(
    "a write-back restated with its value, cancelled, then another switch: converted once each",
    async () => {
      const unit = async (load: Op) => draft([lifts(kind, [load, text("note"), text("extra")])]);
      await draft([lifts(kind, FIRST)]);
      const a = await w("we said keepword", [added(kind, { load: "6" })]);
      const b = await w("we said secretword", [changed(kind, a, { load: "7" })]);
      const c = await w("we said thirdword", [changed(kind, a, { load: "5" }, b)]);
      const { row, entity } = a.ops[0].target;
      await w("undo that", [
        {
          table: "lifts",
          ...(entity === undefined ? { row } : { entity }),
          ver: c.ops[0].ver,
          revert: { undo: c.seq },
        },
      ]);
      await unit(TO.unit.load);
      expect(await shown()).toMatchObject([{ load: "7000" }]);
      // The undo put 7 back; without it, 6.
      const d = await confirm(await preview("secretword"));
      expect(await shown()).toMatchObject([{ load: "6000" }]);
      await same();
      await end("cancelled", d.deletion.id);
      expect(await shown()).toMatchObject([{ load: "7000" }]);
      await same();
      await unit(kg);
      expect((await shown()).map((x) => Number(x["load"]))).toEqual([7]);
      const again = await confirm(await preview("secretword"), "dc_2");
      expect((await shown()).map((x) => Number(x["load"]))).toEqual([6]);
      await same();
      await end("executed", again.deletion.id);
      await same();
    },
    T,
  );

  it(
    "an old value whose option was removed since shows again as it was written",
    async () => {
      const mood = (...values: string[]) => ({
        name: "mood",
        type: "enum",
        description: "how it felt",
        values,
      });
      await draft([lifts(kind, [mood("good", "bad"), text("note")])]);
      const a = await w("we said keepword", [added(kind, { mood: "bad" })]);
      await w("we said secretword", [changed(kind, a, { mood: "good" })]);
      await draft([lifts(kind, [mood("good"), text("note")])]);
      const d = await confirm(await preview("secretword"));
      const read = async () =>
        ((await query(s.store, ctx(), { table: "lifts" } as never)) as Any).rows.map(
          (x: Any) => x.values.mood,
        );
      expect(await read()).toEqual(["bad"]);
      await same();
      await end("executed", d.deletion.id);
      const seen = { ops: [{ ver: await verOf(a) }] };
      await w("we said fourthword", [changed(kind, a, { note: "tea" }, seen)]);
      expect(await read()).toEqual(["bad"]);
      await same();
    },
    T,
  );

  it(
    "a conflict the switch superseded on a row a cancelled deletion touched: deleted again",
    async () => {
      await draft([lifts(kind, FIRST)]);
      const a = await w("we said keepword", [added(kind, { load: "1.24", extra: "one" })]);
      const b = await w("we said secretword", [changed(kind, a, { load: "1.51" })]);
      await w("we said otherword", [changed(kind, a, { extra: "two" }, b)]);
      await w("we said thirdword", [changed(kind, a, { extra: "three" }, b)], A);
      const d = await confirm(await preview("secretword"));
      await end("cancelled", d.deletion.id);
      expect(await items()).toEqual(["conflict open"]);
      await draft([{ ...lifts(kind, [TO.unit.load, text("note")]), drop_fields: ["extra"] }]);
      expect(await items()).toEqual(["conflict superseded"]);
      const again = await confirm(await preview("secretword"), "dc_2");
      expect(await shown()).toMatchObject([{ load: "1240" }]);
      await same();
      await end("executed", again.deletion.id);
      expect(await items()).toEqual(["conflict superseded"]);
      await same();
    },
    T,
  );
});

describe("a value carried twice, across the switch", () => {
  /** The blocks of the log holding the deleted load, in either unit. */
  const loads = () =>
    rows(
      `SELECT c.path FROM log_content c
       WHERE c.body LIKE '%"73.19"%' OR c.body LIKE '%"73190"%' ORDER BY c.seq, c.path`,
    );
  it.each(
    KINDS.flatMap((kind) => (["between", "after"] as const).map((at) => [kind, at] as const)),
  )(
    "%s: the switch %s the two undos, the value's source deleted",
    async (kind, at) => {
      await draft([lifts(kind, FIRST)]);
      const switched = () => draft([lifts(kind, [TO.unit.load, text("note"), text("extra")])]);
      const first = await w("firstword", [added(kind, { extra: "kept" })]);
      let last = await w("secretword", [
        changed(kind, first, { load: "73.19", note: "marmalade" }),
      ]);
      const there = async (words: string, load: string) => {
        const x = await w(words, [changed(kind, last, { load, note: words })]);
        last = await w(`${words} back`, [undoing(x, x)]);
      };
      await there("treacle", "2.5");
      if (at === "between") await switched();
      await there("honey", "3.5");
      if (at === "after") await switched();
      expect(await shown()).toMatchObject([{ load: "73190", note: "marmalade" }]);
      expect((await loads()).length).toBeGreaterThan(2);
      const d = await confirm(await preview("secretword"));
      expect(await shown()).toEqual([expect.not.objectContaining({ note: "marmalade" })]);
      await same();
      await end("executed", d.deletion.id);
      expect(await loads()).toEqual([]);
      expect(await holding(["marmalade", "secretword"])).toEqual([]);
      await same();
    },
    T,
  );

  // The entries an earlier deletion gave have the value in kilograms, the row's items in grams since:
  // an entry is followed to the items giving its value all the same (09-event-format §3.5).
  it.each([TO.unit, TO.scale])(
    "an item open on a narrower stretch, an earlier deletion cancelled, then the switch ($load.unit, $load.scale)",
    async ({ load }) => {
      await draft([lifts("state", FIRST)]);
      const a = await w("we said keepword", [added("state", { extra: "kept" })]);
      const b = await w("we said secretword", [changed("state", a, { load: "73.19" })]);
      const c = await w("we said midword", [changed("state", a, { load: "4" }, b)]);
      const narrow = { valid_from: "2026-05-01", valid_to: "2026-06-01" };
      const there = async (words: string, set: string, ver: string) => {
        const x = await w(words, [{ ...changed("state", a, { load: set }), ver, ...narrow }]);
        const back = await w(`${words} back`, [undoing(a, x)]);
        const item = back.pending[0];
        await resolve(s.store, ctx(), {
          id: item.id,
          decision: "confirm",
          item_ver: item.item_ver,
        } as never);
        return verOf(a);
      };
      const seen = await there("treacle", "2.5", c.ops[0].ver);
      await there("honey", "3.5", seen);
      await w("we said lateword", [
        { ...changed("state", a, { load: "9" }), ver: seen, ...narrow },
      ]);
      const mid = await confirm(await preview("midword"));
      expect((await loads()).map((x) => x.path)).toEqual(
        expect.arrayContaining(["current/0", "previous/0"]),
      );
      await end("cancelled", mid.deletion.id);
      await draft([lifts("state", [load, text("note"), text("extra")])]);
      const d = await confirm(await preview("secretword"), "dc_2");
      await same();
      await end("executed", d.deletion.id);
      expect(await loads()).toEqual([]);
      await same();
    },
    T,
  );
});
