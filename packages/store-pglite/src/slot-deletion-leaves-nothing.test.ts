// What a whole slot's deletion leaves once it is carried out (03-deletion «Deleting a whole
// slot», "What is deleted, what is kept"): a slot with every kind of table, whose names, texts,
// values and dates each carry a mark of their own, through writes, conflicts, premises, privacy
// deletions, a migration and reads; then every row of every table of the database, and the whole
// export, searched for the marks. Every step has to succeed: one refused would leave its content
// out of the search without a word. A write back to an earlier version (`revert.to`) is not here,
// this version has none. Fictional names.

import {
  catalog,
  createOpsContext,
  flushReads,
  history,
  loadRsql,
  lookup,
  pending,
  query,
  resolve,
  schemaDraft,
  sources,
  sql,
  write,
} from "@fluxvita/saveslot-kernel";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  AFTER_DUE,
  type Any,
  DeletionHistory,
  TENANT,
} from "./testing/deletion-history.fixture.ts";

const T = 240_000;
const h = new DeletionHistory();
beforeAll(async () => {
  await loadRsql();
  await h.open();
}, T);
afterAll(() => h.close(), T);

/** Its letters in this case are in no ID: those have capitals and digits only. */
const m = (s: string) => `zuqo${s}`;
/** The marks: names and texts, the years 2031 to 2039, the values 7710000 to 7710099, the time zone. */
const MARKS = /zuqo[a-z0-9_]+|\b203[1-9]-\d\d|\b77100\d\d\b|Chatham/g;
const marksIn = (x: unknown): string[] => [
  ...new Set(
    JSON.stringify(x, (_, v) => (typeof v === "bigint" ? String(v) : v)).match(MARKS) ?? [],
  ),
];

const field = (name: string, type: string, more: object = {}) => ({
  name: m(name),
  type,
  description: m(`about_${name}`),
  ...more,
});
/** The slot's document: `second` adds a field with a constant, `third`, after it, drops one. */
const document = (base: number | null, o: { second?: boolean; third?: boolean } = {}): Any => ({
  slot: m("slot"),
  base_version: base,
  timezone: "Pacific/Chatham",
  description: m(o.third ? "about_slot_again" : "about_slot"),
  tables: [
    {
      name: m("plans"),
      kind: "base",
      description: m("about_plans"),
      aliases: [m("alias")],
      time: { type: "state", granularity: "date" },
      entity_key: [m("who")],
      fields: [
        field("who", "text", { required: true }),
        field("amount", "integer"),
        field("place", "text"),
        ...(o.second || o.third
          ? [
              field("added", "text", {
                required: true,
                ...(o.second ? { backfill: { const: m("constant") } } : {}),
              }),
            ]
          : []),
      ],
    },
    {
      name: m("trips"),
      kind: "base",
      description: m("about_trips"),
      time: { type: "event", field: m("on") },
      duplicate_keys: [[m("on"), m("km")]],
      fields: [
        field("on", "date", { required: true }),
        field("km", "integer", { required: true }),
        field("mood", "enum", { values: [m("glad"), m("sad")] }),
      ],
    },
    {
      name: m("cards"),
      kind: "base",
      description: m("about_cards"),
      time: { type: "none" },
      external_key: [m("origin"), m("ext")],
      fields: [
        field("origin", "text"),
        field("ext", "text"),
        field("note", "text"),
        ...(o.third ? [] : [field("day", "date")]),
      ],
      ...(o.third ? { drop_fields: [m("day")] } : {}),
    },
    {
      name: m("daily"),
      kind: "derived",
      description: m("about_daily"),
      rule: {
        sql: `SELECT ${m("on")}, sum(${m("km")}) AS ${m("total")} FROM ${m("trips")} WHERE ${m("on")} > '2031-01-01' GROUP BY ${m("on")}`,
        time_dependency: "bucketed",
      },
      fields: [
        { name: m("on"), description: m("about_day") },
        { name: m("total"), description: m("about_total") },
      ],
    },
  ],
});
const PLANS = `${m("slot")}.${m("plans")}`;
const TRIPS = `${m("slot")}.${m("trips")}`;
const CARDS = `${m("slot")}.${m("cards")}`;

/** By default as the tenant's user (testing/deletion-history.fixture.ts). */
const as = (task: string | null, actor = `u_${"2".repeat(26)}`) =>
  createOpsContext({
    tenant: TENANT,
    actor,
    trigger: actor === "system" ? "flushReads" : null,
    task: task === null ? null : m(task),
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: h.now(),
    confirmation: null,
  });

let keys = 0;
/** One write whose evidence says `word`, then `more`, with an idempotency key of its own. */
const said = async (word: string, op: Any, more: Any[] = []): Promise<Any> => {
  const r: Any = await write(h.store, as("writing"), {
    sv: 1,
    idempotency_key: m(`key${++keys}`),
    evidence: [{ kind: "user_message", text: `${m(`said_${word}`)} was said` }, ...more],
    ops: [op],
  } as Any);
  return { seq: r.seq, ver: r.ops[0].ver, ...r.ops[0].target };
};

/** Every read there is, each with words and dates of its own, and their records written. */
const reads = async (entity: string) => {
  const one = async (what: Promise<unknown>) => void (await what);
  await one(
    query(h.store, as("reading"), {
      table: PLANS,
      where: [{ field: m("place"), op: "=", value: m("looked_for") }],
      valid_during: ["2031-01-01", "2033-01-01"],
    } as Any),
  );
  for (const table of [PLANS, TRIPS, CARDS, `${m("slot")}.${m("daily")}`])
    await one(query(h.store, as("reading"), { table } as Any));
  await one(
    lookup(h.store, as("reading"), {
      about: `${m("amount")} ${m("looked_up")}`,
      period: "2031-09",
    } as Any),
  );
  await one(sources(h.store, as("reading"), { mode: "search", q: m("searched") } as Any));
  await one(sources(h.store, as("reading"), { mode: "list", slot: m("slot") } as Any));
  await one(history(h.store, as("reading"), { table: PLANS, entity } as Any));
  await one(history(h.store, as("reading"), { table: PLANS, mode: "changes", since: 0 } as Any));
  await one(catalog(h.store, as("reading"), {} as Any));
  await one(pending(h.store, as("reading"), {} as Any));
  await one(pending(h.store, as("reading"), { slot: m("slot") } as Any));
  await one(
    sql(h.store, as("reading"), {
      sql: `SELECT ${m("who")} FROM ${PLANS} WHERE ${m("place")} = '${m("compared")}'`,
    } as Any),
  );
  await flushReads(h.store, as(null, "system"));
};

/** The slot with all of it; its ID. */
const lived = async (): Promise<{ slot: string; entity: string }> => {
  const privacy = async (word: string) => {
    const d = await h.privacy(m(`said_${word}`));
    expect(d.error, word).toBeUndefined();
    return d.id;
  };
  await schemaDraft(h.store, as("schema"), { document: document(null) });
  const first = await said("first", {
    intent: "update",
    table: PLANS,
    entity_key: { [m("who")]: m("anna") },
    set: { [m("who")]: m("anna"), [m("amount")]: 7710001, [m("place")]: m("rome") },
    valid_from: "2031-09-13",
    valid_to: "open",
  });
  const entity = first.entity as string;
  const over = await said("over", {
    intent: "update",
    table: PLANS,
    entity,
    ver: first.ver,
    set: { [m("who")]: m("anna"), [m("amount")]: 7710002 },
    valid_from: "2031-08-04",
    valid_to: "2031-11-22",
    acknowledge: ["overwrite"],
  });
  await said("revoked", {
    intent: "revoke",
    table: PLANS,
    entity,
    ver: over.ver,
    valid_from: "2032-02-01",
    valid_to: "2032-03-01",
  });
  await reads(entity);
  // From a version since changed: a conflict; then one with no version, awaiting confirmation.
  await said("stale", {
    intent: "update",
    table: PLANS,
    entity,
    ver: first.ver,
    set: { [m("amount")]: 7710003 },
    valid_from: "2031-10-01",
    valid_to: "2032-05-05",
  });
  await said("wide", {
    intent: "update",
    table: PLANS,
    entity,
    set: { [m("who")]: m("anna"), [m("place")]: m("oslo") },
    valid_from: "2031-01-02",
  });
  await said("undone", {
    intent: "correct",
    table: PLANS,
    entity,
    revert: { undo: over.seq },
  });
  const trip = await said("trip", {
    intent: "insert",
    table: TRIPS,
    set: { [m("on")]: "2031-05-05", [m("km")]: 7710010, [m("mood")]: m("glad") },
  });
  for (const [word, day, km] of [
    ["erased", "2031-05-06", 7710011],
    ["withdrawn", "2031-05-07", 7710012],
  ] as const)
    await said(word, {
      intent: "insert",
      table: TRIPS,
      set: { [m("on")]: day, [m("km")]: km },
    });
  await said("fixed", {
    intent: "correct",
    table: TRIPS,
    row: trip.row,
    ver: trip.ver,
    set: { [m("km")]: 7710013 },
  });
  // The same day and distance twice: the second is flagged as a possible duplicate.
  for (const word of ["twin", "twin_again"])
    await said(word, {
      intent: "insert",
      table: TRIPS,
      set: { [m("on")]: "2031-05-08", [m("km")]: 7710014 },
    });
  // A file, when the words were said, and a name the caller gave the op.
  await said(
    "filed",
    {
      intent: "insert",
      table: TRIPS,
      set: { [m("on")]: "2031-05-09", [m("km")]: 7710015 },
      as: m("op_name"),
    },
    [
      {
        kind: "file_ref",
        name: m("file_name"),
        mime: "text/plain",
        size: 10,
        sha256: "A".repeat(64),
        origin: `/${m("file_origin")}/notes`,
        excerpt: m("file_excerpt"),
      },
      { kind: "agent_note", text: m("noted"), stated_at: "2034-01-02T03:04:05.000Z" },
    ],
  );
  const card = await said("card", {
    intent: "update",
    table: CARDS,
    external_key: { [m("origin")]: m("app"), [m("ext")]: m("e1") },
    set: { [m("note")]: m("kept"), [m("day")]: "2032-07-07" },
  });
  await said("resting", {
    intent: "insert",
    table: CARDS,
    set: { [m("note")]: m("resting") },
    premises: [
      { table: PLANS, entity, ver: over.ver, valid_during: ["2031-09-15", "2031-10-15"] },
      { table: CARDS, row: card.row, ver: card.ver },
    ],
  });
  await said("changed", {
    intent: "update",
    table: PLANS,
    entity,
    set: { [m("amount")]: 7710005 },
    valid_from: "2031-09-20",
    valid_to: "2031-09-25",
  });
  const { items } = (await pending(h.store, as("writing"), { slot: m("slot") } as Any)) as Any;
  expect(items.map((x: Any) => x.type).sort()).toEqual([
    "awaiting_confirmation",
    "conflict",
    "flagged",
  ]);
  const conflict = items.find((x: Any) => x.type === "conflict");
  await resolve(h.store, as("writing"), {
    id: conflict.id,
    item_ver: conflict.item_ver,
    decision: "take_candidate",
    candidate: 0,
    note: m("decided"),
  } as Any);
  // Privacy deletions of the slot: one carried out, one withdrawn, one still pending.
  await privacy("erased");
  await h.due(AFTER_DUE);
  await h.withdraw(await privacy("withdrawn"));
  await privacy("fixed");
  // A migration carried out, and a draft waiting for its confirmation.
  const second = (await schemaDraft(h.store, as("schema"), {
    document: document(1, { second: true }),
  })) as Any;
  await resolve(h.store, as("schema"), {
    id: second.item.id,
    item_ver: second.item.item_ver,
    decision: "confirm",
  } as Any);
  const third = (await schemaDraft(h.store, as("schema"), {
    document: document(2, { third: true }),
  })) as Any;
  expect(third.item?.id).toMatch(/^pi_/);
  await reads(entity);
  return { slot: await h.slotId(m("slot")), entity };
};

/**
 * The marks in every row of every table, by table, and in the tables' names. The task a reader
 * gave its own read is the reader's: it stays with the record of a read that is not of `slot`
 * alone, and is passed over there, in that column only.
 */
const marksLeft = async (slot: string): Promise<Record<string, string[]>> => {
  const tables = await h.rows<{ s: string; t: string }>(
    `SELECT table_schema AS s, table_name AS t FROM information_schema.tables
     WHERE table_type = 'BASE TABLE' AND table_schema NOT IN ('pg_catalog', 'information_schema')`,
  );
  const out: Record<string, string[]> = {};
  for (const { s, t } of tables) {
    const found = new Set(marksIn(t));
    for (const row of await h.rows(`SELECT * FROM "${s}"."${t}"`)) {
      const others =
        (t === "read_log" && row.slot_id !== slot) || (t === "last_read" && row.target !== slot);
      for (const x of marksIn(others ? { ...row, task: null } : row)) found.add(x);
    }
    if (found.size > 0) out[t] = [...found].sort();
  }
  return out;
};
const exportedMarks = async () => [...new Set((await h.exported(true)).flatMap((l) => marksIn(l)))];

describe("a whole slot's deletion carried out", () => {
  afterEach(() => h.end());
  it.each(["at its due time", "immediately"])(
    "%s: no name, text, value or date of the slot in any table or in the export",
    async (how) => {
      await h.begin();
      keys = 0;
      const { slot } = await lived();
      // What the search finds before, so that finding nothing after says something.
      const before = await marksLeft(slot);
      expect(Object.keys(before)).toEqual(
        expect.arrayContaining([
          "log_content",
          "catalog",
          "slots",
          "read_log",
          "flags",
          "premise_decls",
        ]),
      );
      const exported = await exportedMarks();
      const found = [...exported, ...(before["log_content"] ?? [])];
      for (const x of [
        ...["said_first", "slot", "decided", "constant", "about_slot_again", "writing"],
        ...["file_name", "file_origin", "file_excerpt", "op_name"],
      ])
        expect(found).toContain(m(x));
      expect(found).toContain("2034-01");

      const d = await h.whole(m("slot"), { immediate: how === "immediately" });
      expect(d.error).toBeUndefined();
      if (how !== "immediately") await h.due("2027-02-20T00:00:00.000Z");
      expect((await h.logged())[d.id]).toBe("executed");
      expect(await marksLeft(slot)).toEqual({});
      expect(await exportedMarks()).toEqual([]);
    },
    T,
  );
});
