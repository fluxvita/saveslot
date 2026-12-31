// Where a value a person chose in a conflict lands once a source is deleted, when a contribution
// that ends on the same day is not the one its `deps` name for that day, or is named there for
// another day (03-data-model/03-deletion «Carried values»; 09-event-format §3.5): the longer stretch
// or the shorter one, and in both no day only the deleted requests stated can be read any more.
// Fictional data.

import {
  createOpsContext,
  createTenant,
  exportLog,
  history,
  issueConnection,
  pending,
  query,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { evaluateLog, type LogEntry } from "@fluxvita/saveslot-reference";
import { describe, expect, it } from "vitest";
import {
  type Any,
  carryOut,
  ctx,
  remove,
  replaysTheSame,
  store,
  TENANT,
  USER,
  useStores,
} from "./testing/carried-value.fixture.ts";
import { takeFilledRows } from "./testing/filled-rows-taken.fixture.ts";

takeFilledRows();
useStores();

const day = (d: string) => `2026-${d}`;
const rows = (sql: string): Promise<Any[]> =>
  store().read(async (tx) => (await tx.query(sql)).rows as Any[]);

/** What the log says happened, as the reference evaluator reads it. */
let entries: Any[] = [];
/** The event of the given type of operation `op`. */
const eventOf = async (op: number, type: string): Promise<number> =>
  Number((await rows(`SELECT seq FROM log_events WHERE op = ${op} AND type = '${type}'`))[0].seq);
const last = async (type: string): Promise<{ op: number; event: number }> => {
  const [x] = await rows(
    `SELECT seq, op FROM log_events WHERE type = '${type}' ORDER BY seq DESC LIMIT 1`,
  );
  return { op: Number(x.op), event: Number(x.seq) };
};
const FIELDS = { a: "f1", word: "f2" } as const;

/** Deletes what the requests said, in the log given to the evaluator too. */
async function removed(...which: number[]): Promise<string> {
  const id = await remove(...which);
  const { op } = await last("deletion.confirmed");
  entries.push({ kind: "deletion", op, id, sources: which.map((i) => `S${i}`) });
  return id;
}
/**
 * Each field's items in effect: the store's, and those the evaluator has for the same log. The store
 * no longer has a candidate once its conflict is settled.
 */
async function bothSides(): Promise<{ store: string[]; evaluator: string[] }> {
  const line = (event: unknown, target: string, status: string, from: unknown, to: unknown) =>
    `${event}/${target} ${status} [${from},${to ?? "-"})`;
  const kept = await rows(
    `SELECT event_seq, field_id, status, valid_from::text AS f, valid_to::text AS t
     FROM base_sources WHERE n = 0 AND status <> 'candidate'`,
  );
  const { items } = evaluateLog({ kind: "state", required: [] }, entries as LogEntry[]).final;
  return {
    store: kept.map((x) => line(x.event_seq, x.field_id, x.status, x.f, x.t)).sort(),
    evaluator: items
      .flatMap((x) => x.valid.map((v) => line(x.event, x.target, x.status, v.from, v.to)))
      .filter((x) => !/ (dropped|candidate) /.test(x))
      .sort(),
  };
}

/** An entity of a state table by days with the text fields `a` and `word`, written on `today`. */
async function entity(today: string) {
  entries = [];
  let second = 0;
  let n = 0;
  let sv = 1;
  let item: string | undefined;
  const at = (actor: string = USER) =>
    createOpsContext({
      tenant: TENANT,
      actor,
      trigger: null,
      task: "t",
      visibility: { kind: "all" },
      idempotency_window: 600_000,
      idempotency_key_window: 86_400_000,
      now: new Date(Date.parse(`${day(today)}T08:00:00.000Z`) + ++second * 1000).toISOString(),
      confirmation: null,
    } as never);
  const said = () => [{ kind: "user_message", text: `said ${++n}.` }];
  const draft = async (base: number | null, a: Any) => {
    const d: Any = await schemaDraft(store(), at(), {
      document: {
        slot: "home",
        base_version: base,
        timezone: "UTC",
        tables: [
          {
            name: "t",
            kind: "base",
            description: "t",
            time: { type: "state", granularity: "date" },
            fields: [
              { name: "a", type: "text", description: "a word", ...a },
              { name: "word", type: "text", description: "another word" },
            ],
          },
        ],
      },
    } as never);
    if (d.outcome === "pending")
      await resolve(store(), at(), {
        id: d.item.id,
        decision: "confirm",
        item_ver: d.item.item_ver,
      } as never);
  };
  await createTenant(store(), at());
  const agent = ((await issueConnection(store(), at(), { name: "agent", via: "token" })) as Any).id;
  await draft(null, {});
  let on: Any = {};
  let ver: string | undefined;
  const vers: (string | undefined)[] = [];
  /** `seen`: the request whose `ver` it carries. The number of the request. */
  const put = async (
    set: Any,
    [from, to]: readonly [string, string?] | [],
    seen?: number,
    actor?: string,
  ) => {
    const carried = seen === undefined ? ver : vers[seen];
    const r: Any = await write(store(), at(actor), {
      sv,
      evidence: said(),
      ops: [
        {
          table: "t",
          ...on,
          intent: carried === undefined ? "insert" : from === undefined ? "correct" : "update",
          ...(carried === undefined ? {} : { ver: carried }),
          ...(from === undefined ? {} : { valid_from: day(from) }),
          ...(from === undefined ? {} : { valid_to: to === undefined ? "open" : day(to) }),
          set,
          evidence_by_field: { [Object.keys(set)[0] as string]: [0] },
          acknowledge: from === undefined ? [] : ["overwrite"],
        },
      ],
    } as never);
    if (on.entity === undefined) on = r.ops[0].target;
    ver = r.ops[0].ver ?? ver;
    vers[n] = ver;
    item = r.pending?.[0]?.id ?? item;
    const field = FIELDS[Object.keys(set)[0] as keyof typeof FIELDS];
    entries.push({
      kind: "write",
      op: r.seq,
      event: await eventOf(r.seq, "write.base"),
      seen: carried === undefined ? 0 : Number(/^v(\d+)/.exec(carried)?.[1]),
      now: day(today),
      valid:
        from === undefined
          ? "corrected_span"
          : {
              from: { mode: "given", value: day(from) },
              to: to === undefined ? { mode: "open" } : { mode: "given", value: day(to) },
            },
      fields: {
        [field]: { value: Object.values(set)[0], sources: [`S${n}`], explicit: true },
      },
      ...(from === undefined ? {} : { acknowledge: ["overwrite"] }),
    });
    return n;
  };
  const take = async () => {
    const open: Any = await pending(store(), at(), { id: item } as never);
    await resolve(store(), at(), {
      id: item,
      item_ver: open.item_ver,
      decision: "take_candidate",
      candidate: 0,
      evidence: said(),
    } as never);
    const taken = entries.find((x) => x.valid === "corrected_span").event;
    entries.push({
      kind: "resolve",
      ...(await last("write.base")),
      decision: "take_candidate",
      candidates: [taken],
      unit: "f2",
      take: taken,
    });
  };
  /** Makes `a` required, filled with a constant where it has no value. */
  const fill = async () => {
    await draft(1, { required: true, backfill: { const: "unset" } });
    sv = 2;
    entries.push({
      kind: "switch",
      ...(await last("schema.switched")),
      schema: { kind: "state", required: [] },
      constraints: { f1: { required: true } },
      backfill: { f1: "unset" },
    });
  };
  return { put, take, fill, agent, target: () => on };
}

/**
 * Example 1: 1; 2 on some days; 2 inside them by one who had not seen that, so in effect beside it
 * and no corroboration; 3; a correction to 2 that saw both 2s; 5 around it all.
 */
async function repeated() {
  const e = await entity("11-06");
  const first = await e.put({ word: "1" }, ["10-01"]);
  await e.put({ word: "2" }, ["11-01", "11-13"]);
  const other = await e.put({ word: "2" }, ["11-05", "11-07"], first);
  const over = await e.put({ word: "3" }, ["11-05", "11-09"]);
  await e.put({ word: "2" }, [], other);
  await e.put({ word: "5" }, ["11-03", "11-11"], over, e.agent);
  await e.take();
  return { over, other, target: e.target() };
}
/** Example 2: 1; the other field; a constant around that; 2; a correction to 1; 6 around it. */
async function filled() {
  const e = await entity("11-04");
  const first = await e.put({ word: "1" }, ["10-01"]);
  const other = await e.put({ a: "3" }, ["11-01", "11-03"]);
  await e.fill();
  const over = await e.put({ word: "2" }, ["11-03", "11-05"], first);
  await e.put({ word: "1" }, [], other);
  await e.put({ word: "6" }, ["11-01", "11-11"], over, e.agent);
  await e.take();
  return { over, other, target: e.target() };
}

/** Where the day can be read: blocks (`raw`: also what a pending deletion lists), cells, answers. */
async function readable(days: readonly string[], target: Any, raw: boolean): Promise<string[]> {
  const found: string[] = [];
  const look = (where: string, x: unknown) => {
    const text = typeof x === "string" ? x : JSON.stringify(x);
    for (const d of days) if (text.includes(day(d))) found.push(`${d} ${where}`);
  };
  const listed = raw
    ? ""
    : "AND NOT EXISTS (SELECT 1 FROM pending_blocks p WHERE p.seq = c.seq AND p.path = c.path)";
  for (const x of await rows(
    `SELECT c.seq, c.path, c.body FROM log_content c WHERE c.body IS NOT NULL ${listed}`,
  ))
    look(`${x.seq} ${x.path}`, x.body);
  look(
    "cells",
    await rows(
      `SELECT valid_from::text, valid_to::text FROM "${await cells()}" WHERE rec_to IS NULL`,
    ),
  );
  look("query", await query(store(), ctx(), { table: "t", ...target } as never));
  look("history", await history(store(), ctx(), { table: "t", ...target } as never));
  const lines: string[] = [];
  await exportLog(store(), ctx(), {}, async (l) => {
    lines.push(typeof l === "string" ? l : JSON.stringify(l));
  });
  look("export", lines.join("\n"));
  return found;
}
const cells = async (): Promise<string> =>
  (
    await rows(
      "SELECT table_name AS name FROM information_schema.tables WHERE table_name LIKE 't\\_t1\\_v%\\_\\_ver' ORDER BY table_name DESC LIMIT 1",
    )
  )[0].name;

/** Where the value taken lands, as the item that wrote it back says. */
const landed = async () =>
  (
    await rows(
      `SELECT valid_from::text AS f, valid_to::text AS t FROM base_sources s
       JOIN log_content c ON c.seq = s.event_seq AND c.path = 'take' WHERE s.n = 0`,
    )
  ).map((x) => [x.f.slice(5), x.t.slice(5)]);

const EXAMPLES = {
  "a value repeated": {
    make: repeated,
    over: ["11-09"],
    both: ["11-05", "11-07", "11-09"],
    lands: ["11-03", "11-11"],
    after: ["11-03", "11-11"],
  },
  "a constant beside another field": {
    make: filled,
    over: ["11-05"],
    both: ["11-03", "11-05"],
    lands: ["11-03", "11-11"],
    after: ["11-01", "11-11"],
  },
} as const;

describe.each(Object.entries(EXAMPLES))("%s", (_, x) => {
  it("the write it was chosen over deleted: where it lands, and no day of that write left", async () => {
    const { over, target } = await x.make();
    for (const d of x.over) expect(await readable([d], target, false)).not.toEqual([]);
    const id = await removed(over);
    expect(await landed()).toEqual([x.lands]);
    expect(await readable(x.over, target, false)).toEqual([]);
    await replaysTheSame();
    await carryOut(id);
    expect(await landed()).toEqual([x.lands]);
    expect(await readable(x.over, target, true)).toEqual([]);
    await replaysTheSame();
  });

  it.each([
    ["together", (a: number, b: number) => [[a, b]]],
    ["that one first", (a: number, b: number) => [[a], [b]]],
    ["the other first", (a: number, b: number) => [[b], [a]]],
  ] as const)("the other write deleted too, %s: no day of either left", async (_order, plan) => {
    const { over, other, target } = await x.make();
    for (const d of x.both) expect(await readable([d], target, false)).not.toEqual([]);
    const ids: string[] = [];
    for (const which of plan(over, other)) ids.push(await removed(...which));
    expect(await landed()).toEqual([x.after]);
    expect(await readable(x.both, target, false)).toEqual([]);
    for (const id of ids.slice(0, -1)) await carryOut(id);
    await carryOut(ids.at(-1) as string);
    expect(await landed()).toEqual([x.after]);
    expect(await readable(x.both, target, true)).toEqual([]);
    await replaysTheSame();
  });
});

it.each(Object.entries(EXAMPLES))("%s: the reference evaluator has the same", async (_, x) => {
  const { over, other } = await x.make();
  const before = await bothSides();
  expect(before.evaluator).toEqual(before.store);
  for (const which of [over, other]) {
    await removed(which);
    const now = await bothSides();
    expect(now.evaluator).toEqual(now.store);
  }
});
