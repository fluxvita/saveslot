// A write that cites an older source (`source_ref`) without a value of its base write resting on it
// (09-event-format §5.7 `op_sources`, of a base write, and `ops/<i>/op_sources` of a write head):
// once that source is deleted, nothing of the write that came from it is left in its head, and what
// came from the write's other evidence is.

import {
  appendImportEvent,
  appendOperation,
  applyEvents,
  importIntoStaging,
  positionsOf,
  readCitations,
  readEvents,
  readPositionIndex,
  takenAway,
  write,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { describe, expect, it } from "vitest";
import {
  type Any,
  cancel,
  carryOut,
  ctx,
  now,
  remove,
  replaysTheSame,
  requests,
  restart,
  row,
  store,
  TENANT,
  USER,
  useStores,
} from "./testing/carried-value.fixture.ts";
import { bodyOf } from "./testing/export-file.fixture.ts";

useStores();

const rows = (q: string, p: unknown[] = []): Promise<Any[]> =>
  store().read(async (tx) => (await tx.query(q, p as never)).rows as Any[]);
const own = (text: string) => ({ kind: "user_message", text });
const send = (evidence: Any[], ops: Any[], more: Any = {}): Promise<Any> =>
  write(store(), ctx(), { sv: 1, evidence, ops, ...more } as never) as Any;

const DAY = "2026-07-17";
/** The word of the request whose evidence the writes cite; the text of a write's own evidence. */
const MINE = "said 801.";

interface Made {
  /** The request number of the older source, as `remove` takes it. */
  readonly older: number;
  /** Its reference as evidence. */
  readonly ref: Any;
  /** An entity it gave nothing of: `title` "third", `word` "apple" from 2026-01-04. */
  readonly at: Any;
  /** An entity with no `word`. */
  readonly other: Any;
  /** A premise on another entity, with a day of its own or without. */
  readonly premise: (more?: Any) => Any;
}

/** An older source, giving a value on an entity of its own, and two entities of other sources. */
async function setUp(): Promise<Made> {
  await restart();
  const r = await row("state");
  const insert = async (title: string, set: Any) => {
    const w = await send(
      [own(title)],
      [{ table: "t", intent: "insert", valid_from: "2026-01-04", set: { title, ...set } }],
    );
    return { table: "t", entity: w.ops[0].target.entity, ver: w.ops[0].ver };
  };
  const other = await insert("elsewhere", {});
  const at = await insert("third", { word: "apple" });
  await r.set("quince");
  // Its value again, by its own evidence: the entity keeps it when the older source goes.
  const older = requests();
  const [x] = await rows(
    `SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq
     WHERE c.path = 'text' AND c.body LIKE $1`,
    [`%said ${older}.%`],
  );
  const premise = (more: Any = {}) => ({
    premises: [{ ...other, fields: ["title"], ...more }],
  });
  return { older, ref: { kind: "source_ref", id: x.id }, at, other, premise };
}

/** What of the request's own a head can hold, in the log order. */
const HEAD = `(c.path ~ '^ops/[0-9]+/(valid|refs|set/.*|premise_valid/[0-9]+)$'
  OR c.path IN ('task', 'request_key', 'idempotency'))`;

/** Those blocks of the write `seq`, neither cleared nor listed by a pending deletion. */
const head = async (seq: number): Promise<string[]> =>
  (
    await rows(
      `SELECT c.path FROM log_content c WHERE c.seq = $1 AND c.body IS NOT NULL AND ${HEAD}
         AND NOT EXISTS (SELECT 1 FROM pending_blocks p WHERE p.seq = c.seq AND p.path = c.path)
       ORDER BY c.path COLLATE "C"`,
      [seq],
    )
  ).map((x) => x.path);

/** Where the write `seq` records what it cites: each `op_sources`, `valid_sources`. */
const cited = async (seq: number): Promise<Record<string, number>> =>
  Object.fromEntries(
    (
      await rows(
        `SELECT e.type, c.path, c.body FROM log_events e JOIN log_content c ON c.seq = e.seq
         WHERE e.op = $1 AND e.type LIKE 'write.%' AND c.path ~ '(^|/)(op|valid)_sources$'
         ORDER BY e.seq, c.path`,
        [seq],
      )
    ).map((x) => [`${x.type} ${x.path}`, JSON.parse(x.body).length]),
  );
const versionOf = async (seq: number): Promise<number> =>
  JSON.parse((await rows("SELECT header FROM log_events WHERE seq = $1", [seq]))[0].header).v;

interface Case {
  readonly send: (m: Made) => Promise<Any>;
  /** Where the older source is recorded. */
  readonly cited: Record<string, number>;
  readonly before: readonly string[];
  /** Left once the older source is deleted. */
  readonly after: readonly string[];
  /** Left once the write's own evidence is deleted, when it has some. */
  readonly afterOwn?: readonly string[];
}
const IDS = ["request_key", "task"];
const IN_HEAD = { "write.head ops/0/op_sources": 1 };
const OF_INTERVAL = { "write.head ops/0/valid_sources": 1 };

const CASES: Record<string, Case> = {
  "premises stated again, nothing written": {
    send: (m) => send([m.ref], [{ ...m.at, intent: "update", ...m.premise() }], { task: "a task" }),
    cited: IN_HEAD,
    before: IDS,
    after: [],
  },
  "premises stated again, with evidence of its own": {
    send: (m) => send([m.ref, own(MINE)], [{ ...m.at, intent: "update", ...m.premise() }]),
    cited: IN_HEAD,
    before: IDS,
    after: [],
    afterOwn: [],
  },
  "premises cleared": {
    send: (m) => send([m.ref], [{ ...m.at, intent: "update", premises: [] }]),
    cited: IN_HEAD,
    before: IDS,
    after: [],
  },
  "a day given, nothing changed": {
    send: (m) =>
      send([m.ref], [{ ...m.at, intent: "update", valid_from: DAY, set: { word: "apple" } }]),
    cited: { ...IN_HEAD, ...OF_INTERVAL },
    before: ["ops/0/valid", ...IDS],
    after: [],
  },
  "the same under an idempotency key": {
    send: (m) =>
      send([m.ref], [{ ...m.at, intent: "update", valid_from: DAY, set: { word: "apple" } }], {
        idempotency_key: "a-key-of-the-caller",
      }),
    cited: { ...IN_HEAD, ...OF_INTERVAL },
    before: ["idempotency", "ops/0/valid", "task"],
    after: [],
  },
  "a field with no value cleared, on a day": {
    send: (m) =>
      send([m.ref], [{ ...m.other, intent: "update", valid_from: DAY, set: { word: null } }]),
    cited: { ...IN_HEAD, ...OF_INTERVAL },
    before: ["ops/0/valid", ...IDS],
    after: [],
  },
  "no day given, nothing changed": {
    send: (m) => send([m.ref], [{ ...m.at, intent: "update", set: { word: "apple" } }]),
    cited: IN_HEAD,
    before: ["ops/0/valid", ...IDS],
    after: ["ops/0/valid"],
  },
  "own evidence beside it, the day by the older source": {
    send: (m) =>
      send(
        [own(MINE), m.ref],
        [
          {
            ...m.at,
            intent: "update",
            valid_from: DAY,
            set: { word: "apple" },
            evidence_by_field: { valid: [1] },
          },
        ],
      ),
    cited: { ...IN_HEAD, ...OF_INTERVAL },
    before: ["ops/0/valid", ...IDS],
    after: [],
    afterOwn: [],
  },
  "own evidence beside it, the day by its own": {
    send: (m) =>
      send(
        [own(MINE), m.ref],
        [
          {
            ...m.at,
            intent: "update",
            valid_from: DAY,
            set: { word: "apple" },
            evidence_by_field: { valid: [0] },
          },
        ],
      ),
    cited: IN_HEAD,
    before: ["ops/0/valid", ...IDS],
    after: ["ops/0/valid"],
    afterOwn: [],
  },
  "a row added with a temporary name, the older source for no field": {
    send: (m) =>
      send(
        [own(MINE), m.ref],
        [
          {
            table: "t",
            intent: "insert",
            as: "namedbyuser",
            valid_from: DAY,
            set: { title: "x" },
            evidence_by_field: { title: [0], valid: [0] },
          },
        ],
      ),
    cited: { "write.base op_sources": 1, "write.base valid_sources": 1 },
    before: ["ops/0/refs", "ops/0/set/f1", "ops/0/valid", ...IDS],
    after: ["ops/0/set/f1", "ops/0/valid"],
    afterOwn: [],
  },
  "one field changed by its own evidence, one the same": {
    send: (m) =>
      send(
        [own(MINE), m.ref],
        [
          {
            ...m.at,
            intent: "update",
            valid_from: DAY,
            set: { title: "new", word: "apple" },
            evidence_by_field: { title: [0], valid: [0] },
          },
        ],
      ),
    cited: { "write.base op_sources": 1, "write.base valid_sources": 1 },
    before: ["ops/0/set/f1", "ops/0/valid", ...IDS],
    after: ["ops/0/set/f1", "ops/0/valid"],
    afterOwn: [],
  },
  "a revoked entity revoked again": {
    send: async (m) => {
      const w = await send([own("gone")], [{ ...m.at, intent: "revoke" }]);
      return send([m.ref], [{ ...m.at, ver: w.ops[0].ver, intent: "revoke" }]);
    },
    cited: { "write.base op_sources": 1 },
    before: IDS,
    after: [],
  },
  "a revoke of the whole entity": {
    send: (m) => send([m.ref], [{ ...m.at, intent: "revoke" }]),
    cited: { "write.base op_sources": 1 },
    before: IDS,
    after: [],
  },
  "an undo": {
    send: async (m) => {
      const w = await send(
        [own("w")],
        [{ ...m.at, intent: "update", valid_from: DAY, set: { word: "plum" } }],
      );
      return send([m.ref], [{ ...m.at, ver: w.ops[0].ver, revert: { undo: w.seq } }]);
    },
    cited: { "write.base op_sources": 1 },
    before: IDS,
    after: [],
  },
};

describe("a write citing an older source no value of it rests on", () => {
  it.each(Object.keys(CASES))("%s", async (name) => {
    const c = CASES[name] as Case;
    const m = await setUp();
    const { seq } = await c.send(m);
    expect(await cited(seq)).toEqual(c.cited);
    expect(await versionOf(seq)).toBe("write.head ops/0/op_sources" in c.cited ? 3 : 1);
    expect(await head(seq)).toEqual(c.before);
    await replaysTheSame();

    const first = await remove(m.older);
    expect(await head(seq)).toEqual(c.after);
    await replaysTheSame();
    await cancel(first);
    expect(await head(seq)).toEqual(c.before);
    await replaysTheSame();

    await carryOut(await remove(m.older));
    expect(await head(seq)).toEqual(c.after);
    // What is cited stays: a number, of a source cleared.
    expect(await cited(seq)).toEqual(c.cited);
    await replaysTheSame();
  });

  it.each(Object.keys(CASES).filter((x) => CASES[x]?.afterOwn !== undefined))(
    "%s: its own evidence deleted instead",
    async (name) => {
      const c = CASES[name] as Case;
      const { seq } = await c.send(await setUp());
      await carryOut(await remove(801));
      expect(await head(seq)).toEqual(c.afterOwn);
      await replaysTheSame();
    },
  );
});

it("only the op that cites it loses its day, and the request its identifiers", async () => {
  const m = await setUp();
  const day = (evidence: Any[]) => ({
    ...m.at,
    intent: "update",
    valid_from: DAY,
    set: { word: "apple" },
    evidence,
  });
  const { seq } = await send([], [day([own("mine")]), day([m.ref])]);
  expect(await cited(seq)).toEqual({
    "write.head ops/1/op_sources": 1,
    "write.head ops/1/valid_sources": 1,
  });
  await carryOut(await remove(m.older));
  // The first op's own evidence is the request's in the log, which does not tell them apart: it is
  // not deleted, and its day stays.
  expect(await head(seq)).toEqual(["ops/0/valid"]);
  await replaysTheSame();
});

it("premises stated again beside an op that changes nothing: what each cites is recorded", async () => {
  const m = await setUp();
  const { seq } = await send(
    [m.ref],
    [
      { ...m.at, intent: "update", ...m.premise() },
      { ...m.other, intent: "update", valid_from: DAY, set: { title: "elsewhere" } },
    ],
  );
  expect(await cited(seq)).toEqual({
    "write.head ops/0/op_sources": 1,
    "write.head ops/1/op_sources": 1,
    "write.head ops/1/valid_sources": 1,
  });
  await carryOut(await remove(m.older));
  expect(await head(seq)).toEqual([]);
  await replaysTheSame();
});

it("a revoked row revoked again, on a table with no intervals, has no base write", async () => {
  await restart();
  const r = await row("none");
  await r.set("quince");
  const older = requests();
  const [x] = await rows(
    `SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq
     WHERE c.path = 'text' AND c.body LIKE $1`,
    [`%said ${older}.%`],
  );
  const w = await send([own("a row")], [{ table: "t", intent: "insert", set: { title: "x" } }]);
  const at = { table: "t", row: w.ops[0].target.row };
  const gone = await send([own("gone")], [{ ...at, ver: w.ops[0].ver, intent: "revoke" }]);
  const { seq } = await send(
    [{ kind: "source_ref", id: x.id }],
    [{ ...at, ver: gone.ops[0].ver, intent: "revoke" }],
  );
  expect(await cited(seq)).toEqual(IN_HEAD);
  expect(await head(seq)).toEqual(IDS);
  await carryOut(await remove(older));
  expect(await head(seq)).toEqual([]);
  await replaysTheSame();
});

it("a write whose values rest on every source it cites is written as before", async () => {
  const m = await setUp();
  const { seq } = await send(
    [m.ref],
    [{ ...m.at, intent: "update", valid_from: DAY, set: { word: "plum" } }],
  );
  expect(await cited(seq)).toEqual({ "write.base valid_sources": 1 });
  expect(await versionOf(seq)).toBe(1);
});

it("an export with such a write is of event format 5, and imports to the same", async () => {
  const m = await setUp();
  const { seq } = await (CASES["a day given, nothing changed"] as Case).send(m);
  const lines: string[] = [];
  await store().read((tx) =>
    writeExport(tx, { exportedAt: now() as never }, async (l: string) => {
      lines.push(l.replace(/\n$/, ""));
    }),
  );
  expect(JSON.parse(lines[0] as string).event_format).toBe(5);
  await restart(600);
  const { manifest } = await importIntoStaging({ staging: store(), body: bodyOf(lines) });
  await appendImportEvent(store(), {
    user: USER as never,
    tenant: TENANT as never,
    manifest,
    now: now() as never,
  });
  expect(await head(seq)).toEqual(["ops/0/valid", ...IDS]);
  await carryOut(await remove(m.older));
  expect(await head(seq)).toEqual([]);
  await replaysTheSame();
});

describe("a deletion that would clear the business time of a premise is refused, saying what stops it", () => {
  const WRITES: Record<string, (m: Made, evidence: Any[]) => Promise<Any>> = {
    "a day of its own": (m, evidence) =>
      send(evidence, [
        { ...m.at, intent: "update", set: { word: "apple" }, ...m.premise({ valid_at: DAY }) },
      ]),
    "a day of its own, premises stated again": (m, evidence) =>
      send(evidence, [{ ...m.at, intent: "update", ...m.premise({ valid_at: DAY }) }]),
    "the day premises are stated again for": (m, evidence) =>
      send(evidence, [{ ...m.at, intent: "update", valid_from: DAY, ...m.premise() }]),
    // "pear" from September by another write: the premise's day ends there, by `deps`.
    "a day whose other end another write gives": async (m, evidence) => {
      const w = await send(
        [own("pear later")],
        [{ ...m.at, intent: "update", valid_from: "2026-09-01", set: { word: "pear" } }],
      );
      return send(evidence, [
        {
          ...m.at,
          ver: w.ops[0].ver,
          intent: "update",
          valid_from: DAY,
          set: { word: "apple" },
          ...m.premise(),
        },
      ]);
    },
    "the day of the write": (m, evidence) =>
      send(evidence, [
        { ...m.at, intent: "update", valid_from: DAY, set: { word: "apple" }, ...m.premise() },
      ]),
  };
  const last = async () => Number((await rows("SELECT max(seq) AS seq FROM log_events"))[0].seq);
  const refusal = async (...of: number[]): Promise<Any> => {
    const before = await last();
    const detail = await remove(...of).then(
      () => undefined,
      (e: Any) => e.detail,
    );
    expect(await last()).toBe(before);
    return detail;
  };
  it.each(
    Object.keys(WRITES).flatMap((w) => ["the older source", "its own evidence"].map((e) => [w, e])),
  )("%s, by %s", async (w, by) => {
    const m = await setUp();
    const older = by === "the older source";
    const { seq } = await (WRITES[w] as (typeof WRITES)[string])(m, [older ? m.ref : own(MINE)]);
    const id = older
      ? m.ref.id
      : (await rows("SELECT source_id AS id FROM sources ORDER BY seq DESC LIMIT 1"))[0].id;
    expect(await refusal(older ? m.older : 801)).toEqual({
      reason: "not_implemented",
      kind: "premise",
      row: m.at.entity,
      ops: [seq],
      sources: [{ id }],
    });
    await replaysTheSame();
  });

  it.each(
    ["nothing else", "another field"].flatMap((w) =>
      ["the older source", "its own evidence"].map((e) => [w, e]),
    ),
  )("the day of a row given as it was, with %s changed, by %s", async (what, by) => {
    await restart();
    const r = await row("event", "state");
    const met = await send(
      [own("someone")],
      [{ table: "other", intent: "insert", valid_from: "2026-01-04", set: { title: "Ana" } }],
    );
    const premise = { table: "other", entity: met.ops[0].target.entity, ver: met.ops[0].ver };
    const older = requests() + 1;
    await r.set("quince");
    const [x] = await rows("SELECT source_id AS id FROM sources ORDER BY seq DESC LIMIT 1");
    const made = await send(
      [own("a row")],
      [{ table: "t", intent: "insert", set: { title: "x", on: DAY, word: "apple" } }],
    );
    const cites = by === "the older source";
    const { seq } = await send(
      [cites ? { kind: "source_ref", id: x.id } : own(MINE)],
      [
        {
          table: "t",
          row: made.ops[0].target.row,
          ver: made.ops[0].ver,
          intent: "update",
          set: { on: DAY, ...(what === "another field" ? { word: "plum" } : {}) },
          premises: [premise],
        },
      ],
    );
    const [day] = await rows(
      "SELECT body FROM log_content WHERE seq = $1 AND path = 'ops/0/premise_valid/0'",
      [seq],
    );
    expect(day.body).toContain(DAY);
    const [gave] = await rows("SELECT seq FROM log_events WHERE op = $1 AND type = 'write.base'", [
      made.seq,
    ]);
    expect(JSON.parse(day.body).deps).toEqual([
      { event: Number(gave.seq), field: expect.any(String), k: 0 },
    ]);
    expect(await refusal(cites ? older : 801)).toMatchObject({ kind: "premise", ops: [seq] });
    await replaysTheSame();
  });

  it.each(["an earlier op of the request", "an earlier request"])(
    "a day %s gives, by an older source, and a later op repeats on its own evidence",
    async (by) => {
      await restart();
      const r = await row("event", "state");
      const met = await send(
        [own("someone")],
        [{ table: "other", intent: "insert", valid_from: "2026-01-04", set: { title: "Ana" } }],
      );
      await r.set("quince");
      const [x] = await rows("SELECT source_id AS id FROM sources ORDER BY seq DESC LIMIT 1");
      const made = await send(
        [own("a row")],
        [{ table: "t", intent: "insert", set: { title: "x", on: "2026-01-04" } }],
      );
      const at = { table: "t", row: made.ops[0].target.row, ver: made.ops[0].ver };
      const gives = {
        ...at,
        intent: "correct",
        acknowledge: ["overwrite"],
        set: { on: DAY },
        evidence: [{ kind: "source_ref", id: x.id }],
      };
      const repeats = {
        ...at,
        intent: "update",
        set: { on: DAY },
        evidence: [own(MINE)],
        premises: [{ table: "other", entity: met.ops[0].target.entity, ver: met.ops[0].ver }],
      };
      const together = by === "an earlier op of the request";
      const before: Any = together
        ? undefined
        : await write(store(), ctx(), { sv: 1, ops: [gives] } as never);
      const { seq } = await write(store(), ctx(), {
        sv: 1,
        ops: together ? [gives, repeats] : [{ ...repeats, ver: before.ops[0].ver }],
      } as never);
      // Such a deletion is refused for the row before its positions are worked out: read here.
      const [of] = await rows("SELECT slot_id AS slot, seq FROM sources WHERE source_id = $1", [
        x.id,
      ]);
      const path = `ops/${together ? 1 : 0}/premise_valid/0`;
      const listed = async () => {
        const found = await store().read(async (tx) => {
          const slot = of.slot;
          const sources = [Number(of.seq)] as never;
          const bases = await readCitations(tx, slot, sources);
          const deleted = takenAway(bases, new Set(sources));
          const index = await readPositionIndex(tx, {
            slot,
            sources,
            bases,
            deleted,
            restated: [],
          });
          return positionsOf({ sources, deleted, restated: [], index, self: Infinity as never });
        });
        return found.filter((p) => p.seq === seq).map((p) => p.path);
      };
      expect(await listed()).toContain(path);
      // As a version before wrote it, which did not name what gave the day: found all the same.
      const cleared = await store().write(async (tx) => {
        await tx.query("DELETE FROM block_deps WHERE seq = $1 AND path = $2", [seq, path]);
        return tx.query(
          "UPDATE log_content SET body = (body::jsonb - 'deps')::text WHERE seq = $1 AND path = $2 AND body::jsonb ? 'deps' RETURNING seq",
          [seq, path],
        );
      });
      expect(cleared.rows).toHaveLength(1);
      expect(await listed()).toContain(path);
    },
  );

  it("a restatement that points its interval at its own evidence: by that evidence, not by the older source", async () => {
    const m = await setUp();
    const { seq } = await send(
      [m.ref, own(MINE)],
      [
        {
          ...m.at,
          intent: "update",
          valid_from: DAY,
          evidence_by_field: { valid: [1] },
          ...m.premise(),
        },
      ],
    );
    expect(await cited(seq)).toEqual(IN_HEAD);
    expect(await refusal(801)).toMatchObject({ kind: "premise", ops: [seq] });
    await carryOut(await remove(m.older));
    expect(await head(seq)).toEqual(["ops/0/premise_valid/0"]);
    await replaysTheSame();
  });

  it("of several sources, names those that meet a premise: the others can go without them", async () => {
    const m = await setUp();
    const { seq } = await (WRITES["a day of its own"] as (typeof WRITES)[string])(m, [m.ref]);
    await send(
      [own(MINE)],
      [{ table: "t", intent: "insert", valid_from: DAY, set: { title: "free" } }],
    );
    expect(await refusal(m.older, 801)).toMatchObject({ ops: [seq], sources: [{ id: m.ref.id }] });
    await carryOut(await remove(801));
    await replaysTheSame();
  });

  it("a row a premise names: the declaring write, and the sources that gave the row something", async () => {
    const m = await setUp();
    // Its declaration's own row takes a value of the write.
    const { seq } = await send(
      [own(MINE)],
      [{ ...m.at, intent: "update", valid_from: DAY, set: { word: "plum" }, ...m.premise() }],
    );
    const [mine] = await rows("SELECT source_id AS id FROM sources ORDER BY seq DESC LIMIT 1");
    expect(await refusal(m.older, 801)).toEqual({
      reason: "not_implemented",
      kind: "premise",
      row: m.at.entity,
      ops: [seq],
      sources: [{ id: mine.id }],
    });
  });
});

describe("what apply refuses of the older sources a head names", () => {
  /** The write of `made`, its head's blocks changed, appended after it as another operation. */
  const altered = async (
    made: number,
    change: (blocks: Any) => Any,
    withBase = false,
  ): Promise<string> => {
    const events: Any[] = await store().read((tx) => readEvents(tx, made as never, made as never));
    const blocks: Any = Object.fromEntries(
      [...(events[0].blocks as Map<string, Any>)].map(([p, b]) => [p, b.value]),
    );
    delete blocks["request_key"];
    const slot = events[0].header.slot;
    const base = {
      type: "write.base",
      slot,
      blocks: {
        target: { ...blocks["ops/0/target"], sv: 1, cause: "request", op_index: 0 },
        "existence/0": { status: "applied", scope: "whole" },
      },
    };
    delete base.blocks.target.ver;
    return store()
      .write(async (tx) => {
        const op = await appendOperation(tx, {
          actor: USER,
          now: now(),
          events: [
            { type: "write.head", slot, blocks: change(blocks) },
            ...(withBase ? [base] : []),
          ],
        } as never);
        await applyEvents(
          tx,
          await readEvents(tx, op.op as never, (op.op + events.length) as never),
        );
        return "taken";
      })
      .catch((e: Any) => e.message);
  };
  const cite = (seqs: number[]) => (b: Any) => ({ ...b, "ops/0/op_sources": seqs });
  const noDay = (b: Any) => {
    const { "ops/0/valid_sources": _, ...rest } = b;
    return rest;
  };

  it("one that is no source, one that is an op's own request, one cited in two places", async () => {
    const m = await setUp();
    const { seq } = await (CASES["a day given, nothing changed"] as Case).send(m);
    expect(await altered(seq, (b) => b)).toBe("taken");
    expect(await altered(seq, (b) => cite([1])(noDay(b)))).toContain("event 1 is not a source");
    const call = await write(store(), ctx(), {
      sv: 1,
      ops: [{ table: "t", intent: "insert", valid_from: DAY, set: { title: "no evidence" } }],
    } as never);
    const [api] = await rows(
      "SELECT seq FROM log_events WHERE op = $1 AND type = 'source.recorded'",
      [call.seq],
    );
    expect(await altered(seq, (b) => cite([Number(api.seq)])(noDay(b)))).toContain(
      "an op's own request",
    );
    expect(await altered(seq, (b) => b, true)).toContain("op 0 has a write.base");
  });
});
