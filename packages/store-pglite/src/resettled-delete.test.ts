// A deletion by source after a `values.resettled` (09-event-format §5.14): the block the event
// gave an item by is listed, hidden while the deletion is pending, and cleared with it, like the
// `restated/<k>` of a deletion event. On each of the three kinds of table. Fictional data.
//
// The log: 5 ("one"), corrected to 7 ("mid"), corrected to 9 ("two"), and the last undone. The
// deletion of "two" and "three" is confirmed, then that of "mid", and both are cancelled: the second
// cancellation gives the write-back the value of "mid" itself. The event gives it again; from then
// on the value's only copy in effect is the event's. Nothing is pending on the row then: the event
// does not list a row a pending deletion affects.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  appendOperation,
  applyEvents,
  cancelDeletion,
  confirmDeletion,
  createOpsContext,
  createTenant,
  eventsOf,
  executeDeletion,
  history,
  pending,
  previewDeletion,
  query,
  reconcileLog,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { replaysAsLive } from "./testing/replays-as-live.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

vi.setConfig({ testTimeout: 180_000 });
const TENANT = `tn_${"6".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const KINDS = ["none", "event", "state"] as const;
const TIME = {
  none: { type: "none" },
  event: { type: "event", field: "on" },
  state: { type: "state", granularity: "date" },
};

let s: ReusableStore;
let scratch: ReusableStore;
let spare: ReusableStore;
let dir: string;
let anchor: Any;
let minute = 0;
let handles = 0;
const nextNow = () =>
  new Date(Date.parse("2026-11-10T08:00:00.000Z") + ++minute * 60_000).toISOString();
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: nextNow(),
    confirmation: null,
  }) as never;
const sql = async (q: string, params: unknown[] = []): Promise<Any[]> =>
  (await s.store.read((tx) => tx.query(q, params as never))).rows as Any[];
const w = (text: string, op: Any): Promise<Any> =>
  write(s.store, ctx(), { sv: 1, evidence: [{ kind: "user_message", text }], ops: [op] } as never);

/** Confirms the deletion of the sources whose words are `texts`; its ID. */
async function remove(...texts: string[]): Promise<string> {
  const sources: string[] = [];
  for (const text of texts)
    for (const x of await sql(
      `SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq
       WHERE c.path = 'text' AND c.body LIKE $1`,
      [`%"${text}"%`],
    ))
      sources.push(x.id);
  expect(sources).toHaveLength(texts.length);
  const { binding } = await previewDeletion(s.store, { sources } as never);
  const d: Any = await confirmDeletion(s.store, anchor, ctx(), {
    binding,
    handle: `dc_${++handles}`,
  } as never);
  return d.deletion.id;
}
const cancel = (id: string) =>
  cancelDeletion(s.store, anchor, ctx(), {
    id,
    request: { content: JSON.stringify({ id, decision: "cancel" }) },
  } as never);
const carryOut = (id: string) => {
  minute += 400 * 24 * 60;
  return executeDeletion(s.store, anchor, { tenant: TENANT, id, now: nextNow() } as never);
};

const draft = (more: Any[] = [], base: number | null = null) =>
  schemaDraft(s.store, ctx(), {
    document: {
      slot: "home",
      base_version: base,
      timezone: "UTC",
      tables: KINDS.map((kind) => ({
        name: kind,
        kind: "base",
        description: kind,
        time: TIME[kind],
        fields: [
          { name: "title", type: "text", required: true, description: "title" },
          ...(kind === "event"
            ? [{ name: "on", type: "date", required: true, description: "day" }]
            : []),
          { name: "word", type: "text", description: "a word" },
          ...structuredClone(more),
        ],
      })),
    },
  } as never);

beforeAll(async () => {
  s = await openReusable("saveslot-resettled-delete-");
  scratch = await openReusable("saveslot-resettled-delete-scratch-");
  spare = await openReusable("saveslot-resettled-delete-spare-");
}, 180_000);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
  await spare?.close();
}, 180_000);
beforeEach(async () => {
  await s.reset();
  await scratch.reset();
  minute = 0;
  dir = mkdtempSync(join(tmpdir(), "saveslot-resettled-delete-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await draft();
  return () => rmSync(dir, { recursive: true, force: true });
}, 180_000);

/** Appends and applies the event for one row, with an item it gives again; its operation. */
const settle = (row: Any, restated?: Any): Promise<number> =>
  s.store.write(async (tx) => {
    const now = nextNow();
    const o = await appendOperation(tx, {
      actor: USER as never,
      now: now as never,
      events: [
        {
          type: "values.resettled",
          v: 5,
          slot: (await tx.query<{ id: string }>("SELECT id FROM slots")).rows[0]?.id as never,
          blocks: {
            ctx: { now, today: "2026-11-10", ruleset_version: 1, policy_version: 1 },
            target: {},
            "rows/0": row,
            ...(restated === undefined ? {} : { "restated/0": restated }),
          },
        } as never,
      ],
    });
    await applyEvents(tx, eventsOf(o));
    return o.op;
  });

/**
 * The log of this file's head on a table of `kind`, and the event, giving the write-back `value`:
 * the operation of the event, and what reads the row's word.
 */
async function settledAgain(
  kind: (typeof KINDS)[number],
  value = "medlar",
): Promise<{
  op: number;
  back: number;
  word: () => Promise<string | null>;
  told: () => Promise<Any[]>;
}> {
  const from = kind === "state" ? { valid_from: "2026-01-04" } : {};
  const first = await w("kept", {
    table: kind,
    intent: "insert",
    ...from,
    set: { title: "a", ...(kind === "event" ? { on: "2026-01-04" } : {}) },
  });
  const target = first.ops[0].target;
  let ver = first.ops[0].ver;
  const correct = async (text: string, word: string) => {
    const r = await w(text, {
      table: kind,
      intent: "correct",
      ...target,
      ver,
      ...from,
      set: { word },
    });
    ver = r.ops[0].ver;
    return r;
  };
  await correct("one", "quince");
  await correct("mid", "medlar");
  const two = await correct("two", "sorrel");
  const back = await w("three", { table: kind, ...target, ver, revert: { undo: two.seq } });

  const both = await remove("two", "three");
  const mid = await remove("mid");
  await cancel(both);
  const word = async () =>
    ((await query(s.store, ctx(), { table: kind, ...target } as never)) as Any).rows[0]?.values
      .word ?? null;
  /** What the timeline says of the word the undo wrote back. */
  const told = async () => {
    const t: Any = await history(s.store, ctx(), { table: kind, ...target } as never);
    return t.entries.filter((e: Any) => e.seq === back.seq).flatMap((e: Any) => e.fields.word);
  };
  expect(await word()).toBe("quince");
  await cancel(mid);
  expect(await word()).toBe("medlar");

  // The event gives the write-back again, as the cancellation gave it.
  const id = target.row ?? target.entity;
  const table = (await sql("SELECT DISTINCT table_id FROM row_origins WHERE row_id = $1", [id]))[0]
    .table_id;
  const given = await sql(
    `SELECT DISTINCT b.field_id, c.body FROM base_sources b
     JOIN log_content c ON c.seq = b.given_seq AND c.path = b.given_path WHERE b.row_id = $1`,
    [id],
  );
  const blocks = given.map((x) => JSON.parse(x.body)).filter((b) => "value" in b);
  expect(blocks.map((b) => b.value)).toEqual(["medlar"]);
  const op = await settle(
    { table, [kind === "state" ? "entity" : "row"]: id, fields: [blocks[0].field] },
    { ...blocks[0], value },
  );
  expect(await word()).toBe(value);
  return { op, back: back.seq, word, told };
}

it.each(KINDS)("on a table of kind %s: listed, hidden, given back, and cleared", async (kind) => {
  const { op, word } = await settledAgain(kind);
  // The event last: replayed from empty, exported and imported, and through the upgrade step that
  // fills the activity list from the log.
  await replaysAsLive(s.store, scratch, spare, { exportedAt: nextNow() });
  const holds = () =>
    sql("SELECT seq, path FROM log_content WHERE body LIKE '%medlar%' ORDER BY seq, path");
  expect((await holds()).map((x) => `${Number(x.seq)} ${x.path}`)).toContain(`${op} restated/0`);

  // Deleted: hidden at once, and back when that is cancelled.
  const again = await remove("mid", "one");
  expect(await word()).toBeNull();
  await cancel(again);
  expect(await word()).toBe("medlar");

  // Deleted and carried out: no copy is left, in the log or in a table.
  const last = await remove("mid", "one");
  await carryOut(last);
  expect(await holds()).toEqual([]);
  for (const { table_name } of await sql(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema = current_schema() AND table_name <> 'log_content'`,
  ))
    expect(
      await sql(`SELECT 1 FROM "${table_name}" x WHERE x::text LIKE '%medlar%' LIMIT 1`),
      table_name,
    ).toEqual([]);
  expect(await word()).toBeNull();
  await scratch.reset();
  const r = await reconcileLog({ live: s.store, scratch: scratch.store });
  expect(r.mismatches).toEqual([]);
  expect(r.mismatches_total).toBe(0);
});

it.each(KINDS)(
  "on a table of kind %s: a later deletion on the row compares with what the event gave",
  async (kind) => {
    // Another value than the cancellation's, which `apply` does not judge, to tell the two apart.
    await settledAgain(kind, "medlar again");
    await remove("kept");
    // Its replay has the write-back take "medlar": other than what was last given, so restated.
    const restated = await sql(
      `SELECT body FROM log_content WHERE path LIKE 'restated/%'
         AND seq = (SELECT max(seq) FROM log_events WHERE type = 'deletion.confirmed')`,
    );
    expect(restated.map((x) => JSON.parse(x.body).value)).toContain("medlar");
  },
);

it("a stretch with no value it opened again still hides the days a later deletion takes", async () => {
  // The word has no value on either side of the stretch "one" gives: cells no contribution gives,
  // which run to the hole's ends.
  const day = { valid_from: "2026-01-04" };
  const first = await w("kept", { table: "state", intent: "insert", ...day, set: { title: "a" } });
  const target = first.ops[0].target;
  const hole = await w("hole", {
    table: "state",
    intent: "revoke",
    ...target,
    ver: first.ops[0].ver,
    valid_from: "2026-03-05",
    valid_to: "2026-04-07",
  });
  await w("one", {
    table: "state",
    intent: "update",
    ...target,
    ver: hole.ops[0].ver,
    valid_from: "2026-02-02",
    valid_to: "2026-02-20",
    set: { word: "quince" },
  });
  await cancel(await remove("one"));
  const [{ table_id: table }] = await sql("SELECT table_id FROM row_origins WHERE row_id = $1", [
    target.entity,
  ]);
  const [{ name: versions }] = await sql(
    `SELECT table_name AS name FROM information_schema.tables
     WHERE table_schema = current_schema() AND table_name LIKE '%\\_' || $1 || '%\\_\\_ver'`,
    [table],
  );
  const cells = () =>
    sql(`SELECT rec_from, src_event FROM "${versions}" WHERE field_id = 'f2' AND rec_to IS NULL`);
  const before = await cells();
  expect(before.map((x) => x.src_event === null).sort()).toEqual([false, true, true, true]);
  const op = await settle({ table, entity: target.entity, fields: ["f1", "f2"] });
  expect((await cells()).map((x) => Number(x.rec_from))).toEqual([op, op, op, op]);

  const params = { table: "state", ...target };
  const at = nextNow();
  const readings = async () =>
    JSON.stringify([
      await query(s.store, ctx(), params as never),
      await query(s.store, ctx(), { ...params, valid_at: "2026-02-10" } as never),
      await history(s.store, ctx(), { ...params, mode: "timeline" } as never),
      await history(s.store, ctx(), { ...params, mode: "as_of", as_of: at } as never),
      await history(s.store, ctx(), { ...params, mode: "changes", since: 1 } as never),
    ]);
  // Either end, as the first day out or the last day in.
  const days = /2026-(03-0[45]|04-0[67])/;
  expect(await readings()).toMatch(days);
  const gone = await remove("hole");
  expect(await readings()).not.toMatch(days);
  await cancel(gone);
  expect(await readings()).toMatch(days);
  const last = await remove("hole");
  await carryOut(last);
  expect(await readings()).not.toMatch(days);
  await replaysAsLive(s.store, scratch, spare, { exportedAt: nextNow() });
});

// An end that rests on another item's end (09-event-format §3.5 «An end is followed to the write that
// stated the day.»). The word of "late" stops on the day "day" stated, and the write-back takes its
// end from there without naming "day". The event copies that block.
it("an end two items away: the copy goes with the write that stated the day", async () => {
  let target: Any = {};
  let ver: string | undefined;
  const say = async (text: string, op: Any) => {
    const r = await w(text, {
      table: "state",
      intent: "update",
      ...target,
      ...(ver === undefined ? {} : { ver }),
      ...op,
    });
    const { entity } = r.ops[0].target;
    if (entity !== undefined) target = { entity };
    ver = r.ops[0].ver;
    return r;
  };
  const late = { valid_from: "2025-02-13" };
  const day = await say("day", {
    intent: "insert",
    valid_from: "2025-04-13",
    set: { title: "c" },
  });
  await say("late", { ...late, set: { title: "d", word: "quince" } });
  await say("mid", { intent: "correct", ...late, set: { word: "medlar" } });
  const two = await say("two", { intent: "correct", ...late, set: { word: "sorrel" } });
  await say("three", { revert: { undo: two.seq } });

  await cancel(await remove("mid"));
  const given = (
    await sql(
      `SELECT DISTINCT b.given_seq, b.given_path, c.body FROM base_sources b
         JOIN log_content c ON c.seq = b.given_seq AND c.path = b.given_path WHERE b.row_id = $1`,
      [target.entity],
    )
  ).filter((x) => "value" in JSON.parse(x.body));
  expect(given).toHaveLength(1);
  const block = JSON.parse(given[0].body);
  expect(block.valid).toEqual({ from: "2025-02-13", to: "2025-04-13" });
  const [{ seq: base }] = await sql(
    "SELECT seq FROM log_events WHERE op = $1 AND type = 'write.base'",
    [day.seq],
  );
  expect(block.deps.map((d: Any) => d.event)).not.toContain(Number(base));
  const [{ table_id: table }] = await sql("SELECT table_id FROM row_origins WHERE row_id = $1", [
    target.entity,
  ]);
  const op = await settle({ table, entity: target.entity, fields: [block.field] }, block);

  const gone = await remove("day");
  const listed = await sql(
    `SELECT p.seq, p.path FROM pending_blocks p
       WHERE p.deletion_seq = (SELECT max(confirmed_seq) FROM deletions)`,
  );
  const at = listed.map((x) => `${x.seq} ${x.path}`);
  expect(at).toContain(`${given[0].given_seq} ${given[0].given_path}`);
  expect(at).toContain(`${op} restated/0`);
  await carryOut(gone);
  expect(
    await sql("SELECT seq, path FROM log_content WHERE body ~ '2025-04-1[23]' ORDER BY 1, 2"),
  ).toEqual([]);
  await replaysAsLive(s.store, scratch, spare, { exportedAt: nextNow() });
});

// The event must list every field it changes, or it is stopped. Fields the row holds without a write
// of its own are not changed: the constants a later version filled in, one of them cut short by a
// write after it, and a field with no value.
it.each(KINDS)("on a table of kind %s: constants and blanks need no listing", async (kind) => {
  const state = kind === "state";
  const first = await w("one", {
    table: kind,
    intent: "insert",
    ...(state ? { valid_from: "2026-01-04" } : {}),
    set: { title: "a", word: "x", ...(kind === "event" ? { on: "2026-01-04" } : {}) },
  });
  const { target } = first.ops[0];
  const id = target.row ?? target.entity;
  const d: Any = await draft(
    [
      {
        name: "price",
        type: "decimal",
        scale: 2,
        required: true,
        description: "a price",
        backfill: { const: "1.5" },
      },
      {
        name: "flag",
        type: "boolean",
        required: true,
        description: "a flag",
        backfill: { const: false },
      },
      { name: "note", type: "text", description: "a note" },
    ],
    1,
  );
  if (d.outcome === "pending")
    await resolve(s.store, ctx(), {
      id: d.item.id,
      decision: "confirm",
      item_ver: d.item.item_ver,
    } as never);
  const [{ table_id: table }] = await sql("SELECT table_id FROM row_origins WHERE row_id = $1", [
    id,
  ]);
  const row = {
    table,
    [state ? "entity" : "row"]: id,
    fields: [kind === "event" ? "f3" : "f2"],
  };
  const values = async () => {
    const q: Any = await query(s.store, ctx(), { table: kind, ...target } as never);
    return { sv: q.sv, values: q.rows.map((x: Any) => x.values) };
  };

  const filled = await values();
  expect(filled.values[0]).toMatchObject({ word: "x", price: "1.5", flag: false });
  await settle(row);
  expect(await values()).toEqual(filled);

  const [{ op }] = await sql("SELECT max(op) AS op FROM log_events");
  const wrote: Any = await write(s.store, ctx(), {
    sv: filled.sv,
    evidence: [{ kind: "user_message", text: "two" }],
    ops: [
      {
        table: kind,
        intent: state ? "update" : "correct",
        ...target,
        ver: `v${op}.0`,
        ...(state ? { valid_from: "2026-02-04" } : {}),
        set: { price: "2.5" },
      },
    ],
  } as never);
  expect(wrote.status).toBe("saved");
  const written = await values();
  expect(JSON.stringify(written.values)).toContain("2.5");
  await settle(row);
  expect(await values()).toEqual(written);
  await replaysAsLive(s.store, scratch, spare, { exportedAt: nextNow() });
});

// The undo's write-back has "mid" when the deletion of "one" is judged alone, so only the block the
// event gave it by ties it to "one": listed, that block is followed by another in the deletion.
it.each(KINDS)(
  "on a table of kind %s: the timeline has the value the event gave, and a deletion that clears it gives the item again",
  async (kind) => {
    // Another value than the cancellation's, which `apply` does not judge, to tell the two apart.
    const { op, back, word, told } = await settledAgain(kind, "medlar again");
    const same = async (value: string) => {
      expect(await word()).toBe(value);
      expect(await told()).toMatchObject([{ result: "applied", after: value }]);
    };
    await same("medlar again");

    const [{ seq: item }] = await sql(
      "SELECT seq FROM log_events WHERE op = $1 AND type = 'write.base'",
      [back],
    );
    const again = await remove("mid", "one");
    const confirmed = await sql(
      `SELECT c.path, c.body FROM log_content c
       WHERE c.seq = (SELECT max(confirmed_seq) FROM deletions) AND c.path LIKE 'restated/%'`,
    );
    const given = confirmed.map((x) => JSON.parse(x.body)).filter((b) => b.event === Number(item));
    expect(given).toHaveLength(1);
    expect(JSON.stringify(given)).not.toContain("medlar");
    const listed = await sql(
      "SELECT 1 FROM pending_blocks WHERE seq = $1 AND path = 'restated/0'",
      [op],
    );
    expect(listed).not.toEqual([]);
    expect(await word()).toBeNull();
    expect(JSON.stringify(await told())).not.toContain("medlar");
    // The cancellation gives it again itself, with the value its replay has.
    await cancel(again);
    await same("medlar");

    const last = await remove("mid", "one");
    await carryOut(last);
    expect(await word()).toBeNull();
    expect(JSON.stringify(await told())).not.toContain("medlar");
  },
);

// "quince" is changed to "medlar" and undone twice: the second undo's write-back carries the first
// one's, which has "mid" again once the deletion of "mid" is cancelled. The event copies the second's
// block then, which names the first and not "mid".
it.each(KINDS)(
  "on a table of kind %s: a copied value two items away goes with its source",
  async (kind) => {
    const from = kind === "state" ? { valid_from: "2026-01-04" } : {};
    const first = await w("kept", {
      table: kind,
      intent: "insert",
      ...from,
      set: { title: "a", ...(kind === "event" ? { on: "2026-01-04" } : {}) },
    });
    const { target } = first.ops[0];
    let ver = first.ops[0].ver;
    const say = async (text: string, op: Any) => {
      const r = await w(text, { table: kind, ...target, ver, ...op });
      ver = r.ops[0].ver;
      return r;
    };
    const correct = (text: string, word: string) =>
      say(text, { intent: "correct", ...from, set: { word } });
    await correct("one", "quince");
    const mid = await correct("mid", "medlar");
    for (const x of ["two", "three"]) {
      const away = await correct(x, `not ${x}`);
      await say(`${x} undone`, { revert: { undo: away.seq } });
    }

    await cancel(await remove("mid"));
    const id = target.row ?? target.entity;
    const given = (
      await sql(
        `SELECT DISTINCT c.body FROM base_sources b
         JOIN log_content c ON c.seq = b.given_seq AND c.path = b.given_path WHERE b.row_id = $1`,
        [id],
      )
    )
      .map((x) => JSON.parse(x.body))
      .filter((b) => b.value === "medlar")
      .sort((a, b) => b.event - a.event);
    const [{ table_id: table }] = await sql("SELECT table_id FROM row_origins WHERE row_id = $1", [
      id,
    ]);
    const [{ seq: named }] = await sql(
      "SELECT seq FROM log_events WHERE op = $1 AND type = 'write.base'",
      [mid.seq],
    );
    expect(given).toHaveLength(2);
    expect(given[0].deps.map((d: Any) => d.event)).not.toContain(Number(named));
    const op = await settle(
      { table, [kind === "state" ? "entity" : "row"]: id, fields: [given[0].field] },
      given[0],
    );
    const holds = async () =>
      (
        await sql("SELECT seq, path FROM log_content WHERE body LIKE '%medlar%' ORDER BY seq, path")
      ).map((x) => `${x.seq} ${x.path}`);
    expect(await holds()).toContain(`${op} restated/0`);
    await carryOut(await remove("mid"));
    expect(await holds()).toEqual([]);
    await scratch.reset();
    expect((await reconcileLog({ live: s.store, scratch: scratch.store })).mismatches).toEqual([]);
  },
);

// Two deletions of the row, the first carried out, the second cancelled.
const carryOutNow = (id: string) =>
  executeDeletion(s.store, anchor, { tenant: TENANT, id, now: nextNow() } as never);

it.each(KINDS)(
  "on a table of kind %s: settled again before, no deletion is cancelled beside one carried out, and it says so beforehand",
  async (kind) => {
    await settledAgain(kind);
    const one = await remove("one");
    const two = await remove("mid");
    const limit = async () => {
      const x: Any = await pending(s.store, ctx(), { id: two } as never);
      return [x.cancellable_until_by, x.uncancellable];
    };
    expect(await limit()).toEqual([one, undefined]);
    await carryOutNow(one);
    expect(await limit()).toEqual([undefined, { reason: "row_erased", deletion: one }]);
    const at = await sql("SELECT max(seq) AS m FROM log_events");
    const e: Any = await cancel(two).catch((x: unknown) => x);
    expect(e.detail).toMatchObject({ kind: "executed_deletion_on_row", deletion: one });
    expect(e.message).toContain("its values settled again before");
    expect(await sql("SELECT max(seq) AS m FROM log_events")).toEqual(at);
  },
);

it("damaged after the first was carried out: the cancellation puts the row right, as without the first", async () => {
  const r = await w("kept", { table: "none", intent: "insert", set: { title: "a" } });
  const on = r.ops[0].target;
  let ver = r.ops[0].ver;
  for (const [said, word] of [
    ["one", "quince"],
    ["two", "sorrel"],
  ] as const) {
    const x = await w(said, { table: "none", intent: "correct", ...on, ver, set: { word } });
    ver = x.ops[0].ver;
  }
  const one = await remove("one");
  const two = await remove("two");
  await carryOutNow(one);
  const [t] = await sql(
    `SELECT table_name AS name FROM information_schema.columns
     WHERE table_schema = current_schema() AND table_name LIKE 't\\_%' AND column_name = 'row_id'
       AND table_name NOT LIKE '%\\_\\_ver' ORDER BY 1`,
  );
  const lost = await s.store.write((tx) =>
    tx.query(`DELETE FROM "${t.name}" WHERE row_id = $1 RETURNING row_id`, [on.row] as never),
  );
  expect(lost.rows).toHaveLength(1);
  await cancel(two);
  const back: Any = await query(s.store, ctx(), { table: "none", ...on } as never);
  expect(back.rows[0].values).toMatchObject({ title: "a", word: "sorrel" });
  await scratch.reset();
  expect((await reconcileLog({ live: s.store, scratch: scratch.store })).mismatches).toEqual([]);
});
