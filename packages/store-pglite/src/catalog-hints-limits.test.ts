// The limits of `catalog`'s `list` hints on PGlite (04-contract §10 `catalog`, «Hints at the list level»), and
// the visible range they and `lookup`'s `text` values keep to: a table outside a scoped credential's
// range gives neither a hint nor a match; at most 8 common values; a value over 40 code points
// neither shown nor matched; only each table's latest 1,000 rows counted; the page's 6,000 code
// points, past which the slots after are counted in `hints_omitted`; at most `HINTS_WORK_MAX`
// tables worked out in one call, the slots with tables left over counted in `hints_omitted` until a
// later call works them out; a table's rows counted no further than one past the comfortable line.
// Fictional data.

import {
  appendOperation,
  applyEvents,
  catalog,
  compileNewSlot,
  createOpsContext,
  createTenant,
  eventsOf,
  loadRsql,
  write,
} from "@fluxvita/saveslot-kernel";
import { createSlotEvents, lookupInTx } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  HINT_COUNT_MAX,
  HINTS_WORK_MAX,
  hintRowsCounted,
  hintsKeptBytes,
  hintsWorkedOut,
} from "../../kernel/src/read/hints.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 240_000;
const TENANT = `tn_${"7".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const NOW = "2026-11-05T03:30:00.000Z";

type Visibility =
  | { kind: "all" }
  | { kind: "scoped"; slots: { slot: string; tables?: { table: string }[] }[] };

let s: ReusableStore;
let minute = 0;
let nextTable = 1;
const names: string[] = [];
const slotIds = new Map<string, string>();
const tableIds = new Map<string, string>();

const ctx = (visibility: Visibility = { kind: "all" }, at?: string) =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: null,
    visibility: visibility as never,
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: at ?? `2026-11-05T03:${String(++minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });

interface Listed {
  slots: { slot: string; hints?: { common?: string[]; latest?: string; rows_about: string } }[];
  hints_omitted?: number;
}
const list = async (visibility?: Visibility) =>
  (await catalog(s.store, ctx(visibility), {})) as unknown as Listed;
/** The default page once every table on it is worked out: called until a call works out none. */
async function settled(visibility?: Visibility): Promise<Listed> {
  for (;;) {
    const before = hintsWorkedOut();
    const page = await list(visibility);
    if (hintsWorkedOut() === before) return page;
  }
}
const hintsOf = async (slot: string, visibility?: Visibility) =>
  (await list(visibility)).slots.find((x) => x.slot === slot)?.hints;
const lookup = (about: string, visibility: Visibility = { kind: "all" }) =>
  s.store.read((tx) =>
    lookupInTx(tx, {
      actor: USER as never,
      task: null,
      now: NOW as never,
      visibility: visibility as never,
      params: { about },
      newRead: () => `rd_${String(++minute).padStart(16, "0")}` as never,
    }),
  );

const dated = (table: string, field: { name: string; type: string; values?: string[] }) => ({
  name: table,
  kind: "base",
  description: `one row per ${table}`,
  time: { type: "event", field: "date" },
  fields: [
    { name: "date", type: "date", required: true, description: "the day" },
    { description: "a value", ...field },
  ],
});

async function addSlot(slot: string, tables: Record<string, unknown>[]): Promise<void> {
  const document = { slot, base_version: null, timezone: "Asia/Shanghai", tables };
  const slotId = `sl_${String(names.length + 1).padStart(16, "0")}`;
  const compiled = compileNewSlot({
    document: structuredClone(document),
    slotId: slotId as never,
    nextTableNumber: nextTable,
    nextRuleNumber: 1,
    existingSlotNames: [...names],
  });
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.error));
  nextTable += tables.length;
  names.push(slot);
  slotIds.set(slot, slotId);
  for (const t of compiled.compiled.tables) tableIds.set(`${slot}.${t.name}`, t.id);
  // The fixture's events are for one slot and one draft: each slot here gets its own IDs.
  const draftId = `d_${String(names.length).padStart(16, "0")}`;
  const events = createSlotEvents({
    compiled: compiled.compiled as never,
    changes: compiled.changes as never,
  }).map((e) => {
    const blocks = structuredClone(e.blocks) as { target?: { draft_id?: string } };
    if (blocks.target?.draft_id !== undefined) blocks.target.draft_id = draftId;
    return { ...e, slot: slotId, blocks };
  }) as ReturnType<typeof createSlotEvents>;
  (events[0] as { blocks: Record<string, unknown> }).blocks["draft"] = structuredClone(document);
  await s.store.write(async (tx) => {
    const op = await appendOperation(tx, {
      actor: USER as never,
      now: "2026-11-05T00:00:30.000Z" as never,
      events,
    });
    await applyEvents(tx, eventsOf(op));
  });
}

/** Inserts the rows 200 at a time, after reading the slot's tables as a write asks. */
async function insert(table: string, rows: Record<string, unknown>[]): Promise<void> {
  await catalog(s.store, ctx(), { level: "table", tables: [table] });
  for (let i = 0; i < rows.length; i += 200)
    await write(s.store, ctx(), {
      ops: rows.slice(i, i + 200).map((set) => ({ intent: "insert", table, set })),
    });
}

/** `n` distinct values of exactly `length` code points, the same letter repeated after a tag. */
const longValues = (tag: string, n: number, length: number) =>
  Array.from({ length: n }, (_, i) => `${tag}${String.fromCharCode(97 + i)}`.padEnd(length, "x"));

beforeAll(async () => {
  await loadRsql();
  s = await openReusable("saveslot-catalog-hints-limits-", { buffered: true });
  await s.reset();
  await createTenant(s.store, ctx());
}, T);
afterAll(async () => {
  await s?.close();
}, T);

describe("the visible range", () => {
  it(
    "a table outside a scoped credential's range gives no hint and no lookup match",
    async () => {
      await addSlot("shops", [
        dated("visits", { name: "shop", type: "text" }),
        dated("secret", { name: "shop", type: "text" }),
      ]);
      await insert(
        "shops.visits",
        Array.from({ length: 10 }, (_, i) => ({ date: `2026-11-0${1 + (i % 4)}`, shop: "Aldi" })),
      );
      await insert(
        "shops.secret",
        Array.from({ length: 10 }, (_, i) => ({ date: `2026-11-0${1 + (i % 4)}`, shop: "Lidl" })),
      );
      const scoped: Visibility = {
        kind: "scoped",
        slots: [
          {
            slot: slotIds.get("shops") as string,
            tables: [{ table: tableIds.get("shops.visits") as string }],
          },
        ],
      };
      // Seen whole, both tables' values count: the scoped answers below are not empty by accident.
      expect((await hintsOf("shops"))?.common).toEqual(["Aldi", "Lidl"]);
      expect((await lookup("Lidl")).result).toMatchObject({
        status: "answered",
        table: "shops.secret",
      });

      expect((await hintsOf("shops", scoped))?.common).toEqual(["Aldi"]);
      expect((await lookup("Lidl", scoped)).result.status).toBe("no_match");
      expect((await lookup("Aldi", scoped)).result).toMatchObject({
        status: "answered",
        table: "shops.visits",
      });
    },
    T,
  );
});

describe("the caps of one slot's hints", () => {
  it(
    "at most 8 common values: of 9, the least common is left out",
    async () => {
      const kinds = Array.from({ length: 9 }, (_, i) => `k${i + 1}`);
      await addSlot("tally", [dated("marks", { name: "kind", type: "enum", values: kinds })]);
      // k1 9 times, k2 8 times … k9 once.
      await insert(
        "tally.marks",
        kinds.flatMap((kind, i) =>
          Array.from({ length: 9 - i }, () => ({ date: "2026-11-01", kind })),
        ),
      );
      expect((await hintsOf("tally"))?.common).toEqual(kinds.slice(0, 8));
    },
    T,
  );

  it(
    "a value of 40 code points is shown and matched, one of 41 neither",
    async () => {
      const [ok, over] = [
        "Forty".padEnd(40, "o"), // 40
        "Fortyone".padEnd(41, "o"), // 41
      ];
      await addSlot("places", [dated("trips", { name: "place", type: "text" })]);
      await insert("places.trips", [
        ...Array.from({ length: 10 }, () => ({ date: "2026-11-01", place: ok })),
        ...Array.from({ length: 10 }, () => ({ date: "2026-11-02", place: over })),
      ]);
      expect((await hintsOf("places"))?.common).toEqual([ok]);
      expect((await lookup(ok)).result).toMatchObject({
        status: "answered",
        table: "places.trips",
      });
      expect((await lookup(over)).result.status).toBe("no_match");
    },
    T,
  );

  it(
    "a value over 40 code points is not kept: a table of long values keeps less than one of short",
    async () => {
      // Two values of 1,000 code points, ten rows each: the field counts, and the values alone
      // would take 4,000 estimated bytes. A twin table of two short values keeps them, so it
      // keeps more: the comparison does not depend on what an entry's fixed part costs.
      const [a, b] = longValues("memo", 2, 1_000);
      await addSlot("memos", [dated("notes", { name: "body", type: "text" })]);
      await insert("memos.notes", [
        ...Array.from({ length: 10 }, () => ({ date: "2026-11-01", body: a })),
        ...Array.from({ length: 10 }, () => ({ date: "2026-11-02", body: b })),
      ]);
      const beforeLong = hintsKeptBytes();
      expect((await settled()).slots.find((x) => x.slot === "memos")?.hints).toEqual({
        latest: "2026-11-02",
        rows_about: "10+",
      });
      const long = hintsKeptBytes() - beforeLong;

      await addSlot("short", [dated("notes", { name: "body", type: "text" })]);
      await insert("short.notes", [
        ...Array.from({ length: 10 }, () => ({ date: "2026-11-01", body: "ma" })),
        ...Array.from({ length: 10 }, () => ({ date: "2026-11-02", body: "mb" })),
      ]);
      const beforeShort = hintsKeptBytes();
      const common = (await settled()).slots.find((x) => x.slot === "short")?.hints?.common;
      expect([...(common ?? [])].sort()).toEqual(["ma", "mb"]);
      const short = hintsKeptBytes() - beforeShort;

      expect(long).toBeGreaterThan(0);
      expect(long).toBeLessThan(short);
    },
    T,
  );

  it(
    "whether a field counts is decided with its long values: 51 distinct, two of them long, do not",
    async () => {
      // 49 short values and 2 of 41 code points, three rows each: 51 distinct of 153 filled, one
      // over the 50. Without the long ones it would be 49 of 147, and the field would count.
      const short = Array.from({ length: 49 }, (_, i) => `tag${String(i).padStart(2, "0")}`);
      const long = longValues("tag", 2, 41);
      await addSlot("labels", [dated("tags", { name: "tag", type: "text" })]);
      await insert(
        "labels.tags",
        [...short, ...long].flatMap((tag) =>
          Array.from({ length: 3 }, () => ({ date: "2026-11-01", tag })),
        ),
      );
      expect((await hintsOf("labels"))?.common).toBeUndefined();
      expect((await lookup(short[0] as string)).result.status).toBe("no_match");
    },
    T,
  );

  it(
    "only a table's latest 1,000 rows count: a value only in older rows is not common",
    async () => {
      await addSlot("history", [
        dated("events", { name: "era", type: "enum", values: ["old", "new"] }),
      ]);
      await insert("history.events", [
        ...Array.from({ length: 5 }, () => ({ date: "2025-01-01", era: "old" })),
        ...Array.from({ length: 1_000 }, (_, i) => ({
          date: `2026-10-${String(1 + (i % 28)).padStart(2, "0")}`,
          era: "new",
        })),
      ]);
      expect(await hintsOf("history")).toEqual({
        common: ["new"],
        latest: "2026-10-28",
        rows_about: "1k+",
      });
    },
    T,
  );
});

describe("the latest record of a state table", () => {
  it(
    "a segment starting later today counts, as an event later today does",
    async () => {
      await addSlot("meter", [
        {
          name: "level",
          kind: "base",
          description: "a level over time",
          time: { type: "state", granularity: "instant" },
          fields: [
            { name: "name", type: "text", required: true, description: "its name" },
            { name: "amount", type: "integer", description: "how much" },
          ],
          entity_key: ["name"],
        },
      ]);
      await catalog(s.store, ctx(), { level: "table", tables: ["meter.level"] });
      // Now is 11:30 on 2026-11-05 in Shanghai; the second segment starts at 22:00 that day.
      for (const [valid_from, amount] of [
        ["2026-11-01T00:00:00.000Z", 1],
        ["2026-11-05T14:00:00.000Z", 2],
      ] as const)
        await write(s.store, ctx(), {
          ops: [
            {
              intent: "update",
              table: "meter.level",
              entity_key: { name: "tank" },
              set: { amount },
              valid_from,
            },
          ],
        });
      expect((await hintsOf("meter"))?.latest).toBe("2026-11-05");
    },
    T,
  );
});

describe("the work of one call", () => {
  it(
    "with more tables to work out than the bound, a call works out the bound and the next the rest",
    async () => {
      await settled();
      // 5 slots of 4 tables, 20 to work out, past the bound of 16.
      const slots = ["work1", "work2", "work3", "work4", "work5"];
      expect(slots.length * 4).toBeGreaterThan(HINTS_WORK_MAX);
      for (const slot of slots) {
        await addSlot(
          slot,
          ["a", "b", "c", "d"].map((t) => dated(t, { name: "kind", type: "enum", values: ["x"] })),
        );
        for (const t of ["a", "b", "c", "d"])
          await insert(`${slot}.${t}`, [{ date: "2026-11-01", kind: "x" }]);
      }
      const hinted = (page: Listed) =>
        page.slots.filter((x) => slots.includes(x.slot) && x.hints !== undefined).length;

      const before = hintsWorkedOut();
      const first = await list();
      expect(hintsWorkedOut() - before).toBe(HINTS_WORK_MAX);
      // 16 tables are the first 4 slots whole; the 5th waits, with nothing else left to work out.
      expect(hinted(first)).toBe(4);
      expect(first.hints_omitted).toBe(1);
      expect(first.slots.find((x) => x.slot === "work5")).not.toHaveProperty("hints");

      const second = await list();
      expect(hintsWorkedOut() - before).toBe(slots.length * 4);
      expect(hinted(second)).toBe(5);
      expect(second).not.toHaveProperty("hints_omitted");

      // Kept now: a third call works nothing out.
      await list();
      expect(hintsWorkedOut() - before).toBe(slots.length * 4);
    },
    T,
  );

  it(
    "a slot with more tables than the bound gets its hints over several calls",
    async () => {
      await settled();
      const tables = Array.from({ length: HINTS_WORK_MAX + 2 }, (_, i) => `t${i}`);
      await addSlot(
        "wide",
        tables.map((t) => dated(t, { name: "kind", type: "enum", values: ["y"] })),
      );
      await insert("wide.t0", [{ date: "2026-11-01", kind: "y" }]);
      const wide = (page: Listed) => page.slots.find((x) => x.slot === "wide");
      const before = hintsWorkedOut();
      const first = await catalog(s.store, ctx(), { slot: "wide" });
      expect(hintsWorkedOut() - before).toBe(HINTS_WORK_MAX);
      expect(wide(first as unknown as Listed)).not.toHaveProperty("hints");
      expect((first as unknown as Listed).hints_omitted).toBe(1);
      const second = (await catalog(s.store, ctx(), { slot: "wide" })) as unknown as Listed;
      expect(hintsWorkedOut() - before).toBe(tables.length);
      expect(wide(second)?.hints?.common).toEqual(["y"]);
    },
    T,
  );

  it(
    "a list cut by the result's fit is read again in the call, and both readings share the bound",
    async () => {
      await settled();
      // 6 slots of 4 tables, 24 to work out; named to come first on the default page.
      const slots = ["aa1", "aa2", "aa3", "aa4", "aa5", "aa6"];
      expect(slots.length * 4).toBeGreaterThan(HINTS_WORK_MAX);
      for (const slot of slots) {
        await addSlot(
          slot,
          ["a", "b", "c", "d"].map((t) => dated(t, { name: "kind", type: "enum", values: ["z"] })),
        );
        for (const t of ["a", "b", "c", "d"])
          await insert(`${slot}.${t}`, [{ date: "2026-11-01", kind: "z" }]);
      }
      // The fit keeps one table fewer than the page holds, so the list is read a second time.
      let fits = 0;
      const fit = (r: unknown) => {
        fits++;
        if (fits > 1) return undefined;
        const page = r as { slots: { tables: unknown[] }[] };
        return page.slots.reduce((n, x) => n + x.tables.length, 0) - 1;
      };
      const before = hintsWorkedOut();
      const cut = (await catalog(s.store, ctx(), {}, fit)) as unknown as Listed;
      expect(fits).toBe(1);
      expect(hintsWorkedOut() - before).toBe(HINTS_WORK_MAX);
      const hinted = cut.slots.filter((x) => slots.includes(x.slot) && x.hints !== undefined);
      expect(hinted.map((x) => x.slot)).toEqual(["aa1", "aa2", "aa3", "aa4"]);
      // The rest are worked out by the next call.
      await list();
      expect(hintsWorkedOut() - before).toBe(slots.length * 4);
    },
    T,
  );
});

describe("the page's limit", () => {
  it(
    "past 6,000 code points of values, the slots after get no hints and are counted",
    async () => {
      // 20 slots of 8 values of 40 code points: 320 each, 18 fit (5,760), the 19th would not.
      for (let n = 1; n <= 20; n++) {
        const slot = `cap${String(n).padStart(2, "0")}`;
        const values = longValues(slot, 8, 40);
        await addSlot(slot, [dated("t", { name: "v", type: "enum", values })]);
        await insert(
          `${slot}.t`,
          values.map((v) => ({ date: "2026-11-01", v })),
        );
      }
      const page = await settled();
      const order = page.slots.map((x) => x.slot);
      const at = (slot: string) => page.slots[order.indexOf(slot)];
      for (let n = 1; n <= 18; n++)
        expect(at(`cap${String(n).padStart(2, "0")}`)?.hints?.common).toHaveLength(8);
      expect(at("cap19")).not.toHaveProperty("hints");
      // Every slot after the first left out is left out too, rows or not.
      const after = order.slice(order.indexOf("cap19"));
      expect(after.every((x) => at(x)?.hints === undefined)).toBe(true);
      expect(page.hints_omitted).toBe(after.length);
    },
    T,
  );
});

/**
 * Copies a table's one row until it holds `rows`, each copy with its own row ID, in one statement:
 * rows a test needs only counted, not written through operations.
 */
async function fill(table: string, rows: number): Promise<void> {
  const id = tableIds.get(table) as string;
  await s.store.write(async (tx) => {
    const name = (
      await tx.query<{ table_name: string }>(
        `SELECT table_name FROM information_schema.tables WHERE table_name ~ $1 AND table_name !~ '__ver$'`,
        [`^t_${id}_v[0-9]+$`] as never,
      )
    ).rows[0]?.table_name as string;
    const cols = (
      await tx.query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns WHERE table_name = $1 AND column_name <> 'row_id'`,
        [name] as never,
      )
    ).rows.map((r) => `"${r.column_name}"`);
    await tx.query(
      `INSERT INTO "${name}" (row_id, ${cols.join(", ")}) SELECT row_id || '_' || g, ${cols.join(", ")} FROM "${name}", generate_series(1, ${rows - 1}) AS g`,
    );
  });
}

describe("the rows counted", () => {
  const one = async (slot: string) =>
    ((await catalog(s.store, ctx(), { slot })) as unknown as Listed).slots[0]?.hints;

  it(
    "a table past the comfortable line reads 100k+, its count stopping one past the line; a smaller one is counted whole",
    async () => {
      const past = HINT_COUNT_MAX + 499;
      await addSlot("huge", [dated("log", { name: "kind", type: "enum", values: ["x"] })]);
      await insert("huge.log", [{ date: "2026-11-01", kind: "x" }]);
      await fill("huge.log", past);
      await addSlot("small", [dated("log", { name: "kind", type: "enum", values: ["x"] })]);
      await insert("small.log", [{ date: "2026-11-01", kind: "x" }]);
      await fill("small.log", 2_000);

      const before = hintRowsCounted();
      const huge = await one("huge");
      expect(huge?.rows_about).toBe("100k+");
      expect(huge?.common).toEqual(["x"]);
      // A whole count would have read all of them: it stopped one past the line.
      expect(hintRowsCounted() - before).toBe(HINT_COUNT_MAX);

      const mid = hintRowsCounted();
      expect((await one("small"))?.rows_about).toBe("1k+");
      expect(hintRowsCounted() - mid).toBe(2_000);
    },
    T,
  );
});

describe("hints kept until the slot is written", () => {
  const one = async (slot: string) =>
    ((await catalog(s.store, ctx(), { slot })) as unknown as Listed).slots[0]?.hints;

  it(
    "a call after one with no write works nothing out again; a write changes its slot's next hints only",
    async () => {
      await one("tally");
      await one("places");
      const warm = hintsWorkedOut();
      expect((await one("tally"))?.common?.[0]).toBe("k1");
      await one("places");
      expect(hintsWorkedOut()).toBe(warm);

      // k9 had 1 row: 9 more make it the most common.
      await insert(
        "tally.marks",
        Array.from({ length: 9 }, () => ({ date: "2026-11-02", kind: "k9" })),
      );
      const written = hintsWorkedOut();
      expect((await one("tally"))?.common?.[0]).toBe("k9");
      expect(hintsWorkedOut()).toBe(written + 1);
      await one("places");
      expect(hintsWorkedOut()).toBe(written + 1);
    },
    T,
  );

  it(
    "kept until the day changes: with no write, the next day's call works the latest out again",
    async () => {
      await addSlot("diary", [dated("days", { name: "mood", type: "enum", values: ["calm"] })]);
      // Now is 2026-11-05 in Shanghai: the row of the 6th is not before today, the 1st's is.
      await insert("diary.days", [
        { date: "2026-11-01", mood: "calm" },
        { date: "2026-11-06", mood: "calm" },
      ]);
      const on = async (at?: string) =>
        ((await catalog(s.store, ctx(undefined, at), { slot: "diary" })) as unknown as Listed)
          .slots[0]?.hints?.latest;
      expect(await on()).toBe("2026-11-01");
      const kept = hintsWorkedOut();
      expect(await on()).toBe("2026-11-01");
      expect(hintsWorkedOut()).toBe(kept);
      expect(await on("2026-11-06T03:00:00.000Z")).toBe("2026-11-06");
      expect(hintsWorkedOut()).toBe(kept + 1);
    },
    T,
  );

  it(
    "a state table at instant granularity: kept until one of its segments starts or ends",
    async () => {
      await addSlot("pump", [
        {
          name: "mode",
          kind: "base",
          description: "a pump's mode over time",
          time: { type: "state", granularity: "instant" },
          fields: [
            { name: "name", type: "text", required: true, description: "its name" },
            { name: "mode", type: "enum", values: ["alpha", "beta"], description: "its mode" },
          ],
          entity_key: ["name"],
        },
      ]);
      await catalog(s.store, ctx(), { level: "table", tables: ["pump.mode"] });
      // alpha from the 1st; beta from 05:00 UTC on the 5th, 13:00 in Shanghai, the same day.
      for (const [valid_from, mode] of [
        ["2026-11-01T00:00:00.000Z", "alpha"],
        ["2026-11-05T05:00:00.000Z", "beta"],
      ] as const)
        await write(s.store, ctx(), {
          ops: [
            {
              intent: "update",
              table: "pump.mode",
              entity_key: { name: "tank" },
              set: { mode },
              valid_from,
            },
          ],
        });
      const on = async (at?: string) =>
        ((await catalog(s.store, ctx(undefined, at), { slot: "pump" })) as unknown as Listed)
          .slots[0]?.hints?.common;
      expect(await on("2026-11-05T04:00:00.000Z")).toEqual(["alpha"]);
      const kept = hintsWorkedOut();
      expect(await on("2026-11-05T04:30:00.000Z")).toEqual(["alpha"]);
      expect(hintsWorkedOut()).toBe(kept);
      // Past the start of beta, with no write: the rows in effect are worked out again.
      expect(await on("2026-11-05T06:00:00.000Z")).toEqual(["beta"]);
      expect(hintsWorkedOut()).toBe(kept + 1);
      expect(await on("2026-11-05T07:00:00.000Z")).toEqual(["beta"]);
      expect(hintsWorkedOut()).toBe(kept + 1);
    },
    T,
  );
});
