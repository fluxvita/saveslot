// A pending deletion is cancelled where a row it touches is not what the log gives: some of what the
// tables hold of it is lost or changed by something other than an operation (03-deletion
// «Cancelling a deletion and the grace period»). The row is settled anew from the log, and reads
// after the cancellation as the log replayed from empty gives it.

import {
  ApplyError,
  appendCancellation,
  deletionRow,
  importIntoStaging,
  orWithout,
  planCancellation,
  query,
  reconcileLog,
  type Tx,
  WriteError,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { describe, expect, it, vi } from "vitest";
import { bodyOf } from "./testing/export-file.fixture.ts";
import {
  AMOUNT,
  type Any,
  budget,
  ctx,
  draft,
  drop,
  end,
  FILLED,
  HOW,
  holding,
  type Kind,
  now,
  type Op,
  ra,
  rows,
  s,
  same,
  T,
  text,
  USER,
  useFilledConstants,
  w,
} from "./testing/filled-constants.fixture.ts";
import { settleAgain } from "./testing/settle-again.fixture.ts";

useFilledConstants();

const NOTE = text("note");
/** What the tables hold of every row now. */
const HELD = {
  business: "SELECT to_jsonb(x) AS r FROM t_t1_v1 x",
  cells: "SELECT to_jsonb(x) AS r FROM t_t1_v1__ver x WHERE rec_to IS NULL",
  sources: "SELECT to_jsonb(x) AS r FROM base_sources x",
  origins: "SELECT to_jsonb(x) AS r FROM row_origins x",
  keys: "SELECT to_jsonb(x) AS r FROM entity_keys x",
};
const held = async (store = s.store) => {
  const out: Record<string, string[]> = {};
  for (const [name, sql] of Object.entries(HELD))
    out[name] = (await store.read((tx) => tx.query<Any>(sql))).rows
      .map((x) => JSON.stringify(x.r))
      .sort();
  return out;
};
const replayed = async () => {
  const lines: string[] = [];
  await s.store.read((tx) =>
    writeExport(tx, { exportedAt: now() as never }, async (l) => {
      lines.push(l.replace(/\n$/, ""));
    }),
  );
  await ra.reset();
  await importIntoStaging({ staging: ra.store, body: bodyOf(lines) });
  return held(ra.store);
};

/** The tables in which the store differs from a replay of its log. */
const differing = async () => {
  await ra.reset();
  const { mismatches } = await reconcileLog({ live: s.store, scratch: ra.store });
  return [...new Set(mismatches.map((m) => m.table))];
};

const V = "t_t1_v1__ver";
const DAMAGES: Record<string, readonly string[]> = {
  "all its open cells lost": [`DELETE FROM ${V} WHERE rec_to IS NULL`],
  "the open cells of the note lost": [
    `DELETE FROM ${V} v WHERE rec_to IS NULL AND field_id = (SELECT max(field_id) FROM ${V})`,
  ],
  "its cells naming no giver": [
    `UPDATE ${V} SET src_event = NULL, src_field = NULL, src_k = NULL WHERE rec_to IS NULL`,
  ],
  "a cell of its closed": [
    `UPDATE ${V} SET rec_to = rec_from + 1 WHERE rec_to IS NULL AND field_id = (SELECT max(field_id) FROM ${V})`,
  ],
  "its cells opened later, by another write": [
    `UPDATE ${V} SET rec_from = (SELECT max(seq) + 1 FROM log_events), src_event = 1
     WHERE rec_to IS NULL`,
  ],
  "its row lost": ["DELETE FROM t_t1_v1"],
  "its first creation lost": ["DELETE FROM row_origins"],
  "its row and first creation lost": ["DELETE FROM t_t1_v1", "DELETE FROM row_origins"],
  "its row lost, and the open cells of the note": [
    "DELETE FROM t_t1_v1",
    `DELETE FROM ${V} v WHERE rec_to IS NULL AND field_id = (SELECT max(field_id) FROM ${V})`,
  ],
  "one of its rows lost": ["DELETE FROM t_t1_v1 WHERE ctid = (SELECT max(ctid) FROM t_t1_v1)"],
  "its sources lost": ["DELETE FROM base_sources"],
  "everything the tables hold of it lost": [
    `DELETE FROM ${V}`,
    "DELETE FROM t_t1_v1",
    "DELETE FROM base_sources",
    "DELETE FROM row_origins",
  ],
};

/** Those that take closed cells too, which are not put back. */
const ERASES_HISTORY = new Set(["a cell of its closed", "everything the tables hold of it lost"]);

const lose = async (sqls: readonly string[]) => {
  for (const sql of sqls) {
    const done = await s.store.write((tx) => tx.query(`${sql} RETURNING 1`));
    expect(done.rows).not.toEqual([]);
  }
};
const op = (kind: Kind, target: Op, set: Op): Op => ({
  table: "budget",
  ...target,
  ...(kind === "state" ? { valid_from: "2026-03-25" } : {}),
  set: { ...set, ...(kind === "event" ? { on: "2026-05-05" } : {}) },
});
/** Two rows three things were said of, the second waiting to be deleted. */
const pendingOn = async (kind: Kind, more: readonly Op[] = [], third: readonly Op[] = []) => {
  await draft([budget([AMOUNT, NOTE, ...third], kind), ...more]);
  const sets = async (words: string, seen: readonly Any[], set: (n: number) => Op) =>
    (
      await w(
        words,
        seen.map((x, i) => ({
          ...op(kind, x === null ? {} : { ...x.target, ver: x.ver }, set(i)),
          intent: x === null ? "insert" : "update",
        })),
      )
    ).ops;
  const one = await sets("said one", [null, null], (i) => ({
    amount: `a${i}`,
    note: `n${i}`,
    ...(third.length > 0 ? { more: `x${i}` } : {}),
  }));
  const two = await sets("said two", one, (i) => ({ amount: `b${i}` }));
  const three = await sets("said three", two, (i) => ({ note: `m${i}` }));
  return { id: (await drop("said two")).id, target: three[0].target };
};
/** Two rows written whole three times, the second time waiting to be deleted: it changes nothing. */
const coveredOn = async (kind: Kind) => {
  await draft([budget([AMOUNT, NOTE], kind)]);
  let seen: readonly Any[] = [null, null];
  for (const n of ["one", "two", "three"])
    seen = (
      await w(
        `said ${n}`,
        seen.map((x, i) => ({
          ...op(kind, x === null ? {} : { ...x.target, ver: x.ver }, {
            amount: `${n}${i}`,
            note: `${n}${i}`,
          }),
          intent: x === null ? "insert" : "update",
        })),
      )
    ).ops;
  return { id: (await drop("said two")).id };
};
const states = async () =>
  (await rows("SELECT state FROM deletions ORDER BY confirmed_seq")).map((x) => x.state);
const appendIn = async (tx: Tx, id: string, at: string, planned?: typeof planCancellation) =>
  appendCancellation(
    tx,
    (await deletionRow(tx, id)) as never,
    { actor: "system" as never, now: at as never, origin: "restore_cancel" },
    planned,
  );
const append = (id: string, planned?: typeof planCancellation) =>
  s.store.write((tx) => appendIn(tx, id, now(), planned));

/** Every table of the store, row by row. */
const everything = async (tx: Tx) => {
  const out: Record<string, string[]> = {};
  const tables = await tx.query<{ t: string }>(
    `SELECT table_name AS t FROM information_schema.tables
     WHERE table_schema = current_schema() AND table_type = 'BASE TABLE' ORDER BY 1`,
  );
  for (const { t } of tables.rows)
    out[t] = (await tx.query<Any>(`SELECT to_jsonb(x) AS r FROM "${t}" x`)).rows
      .map(({ r }) => {
        // Counted on by the transactions taken back too.
        if (t === "affected_marks") delete r.id;
        return JSON.stringify(r);
      })
      .sort();
  return out;
};
/** What the store holds after deletion `id` is cancelled with `damage` done to it; all taken back. */
const cancelledWith = async (id: string, at: string, damage: readonly string[]) => {
  let out: { settledAgain: number; holds: Record<string, string[]> } | undefined;
  const back = new Error("taken back");
  await s.store
    .write(async (tx) => {
      for (const sql of damage)
        expect((await tx.query(`${sql} RETURNING 1`)).rows, sql).not.toEqual([]);
      const { settledAgain } = await appendIn(tx, id, at);
      out = { settledAgain, holds: await everything(tx) };
      throw back;
    })
    .catch((e: unknown) => {
      if (e !== back) throw e;
    });
  return out as NonNullable<typeof out>;
};

describe.each(["state", "event", "none"] as const)("on a table of kind %s", (kind) => {
  it(
    "whole: is cancelled",
    async () => {
      await end("cancelled", (await pendingOn(kind)).id);
      expect(await held()).toEqual(await replayed());
      await same();
    },
    T,
  );
  it.each(Object.keys(DAMAGES))(
    "%s: is cancelled, and the rows are what the log gives",
    async (damage) => {
      const { id } = await pendingOn(kind);
      await lose(DAMAGES[damage] as readonly string[]);
      await end("cancelled", id);
      expect(await states()).toEqual(["cancelled"]);
      expect(await held()).toEqual(await replayed());
      // The cells closed before are not put back: a comparison with a replay still tells that.
      expect(await differing()).toEqual(
        damage === "everything the tables hold of it lost" ? ["t_t1_v1__ver"] : [],
      );
    },
    T,
  );
  it(
    "goes on as any other: deleted from, that cancelled and carried out, and written to",
    async () => {
      const { id, target } = await pendingOn(kind);
      await lose(DAMAGES["everything the tables hold of it lost"] as readonly string[]);
      await end("cancelled", id);
      await end("cancelled", (await drop("said three")).id);
      await end("executed", (await drop("said three")).id);
      expect(await holding(["m0", "m1"])).toEqual([]);
      const seen: Any = await query(s.store, ctx(), { table: "budget" } as never);
      const { ver } = seen.rows.find(
        (x: Any) => (x.row ?? x.entity) === (target.row ?? target.entity),
      );
      await w("said four", [{ ...op(kind, { ...target, ver }, { note: "n4" }), intent: "update" }]);
      expect(await states()).toEqual(["cancelled", "cancelled", "executed"]);
      expect(await held()).toEqual(await replayed());
    },
    T,
  );
  // The note of the second is deleted, and then the third: its confirmation opens the first's amount.
  it.each(["closed", "gone", "closed long before"])(
    "a cell the last deletion of the row opened, %s: the earlier deletion is cancelled",
    async (how) => {
      await draft([budget([AMOUNT, NOTE], kind)]);
      const one = await w("said one", [
        { ...op(kind, {}, { amount: "a", note: "n" }), intent: "insert" },
      ]);
      const at = async (words: string, seen: Any, set: Op) => {
        const next = seen.ops[0];
        return w(words, [
          { ...op(kind, { ...next.target, ver: next.ver }, set), intent: "update" },
        ]);
      };
      const two = await at("said two", one, { note: "m" });
      await at("said three", two, { amount: "b" });
      const { id } = await drop("said two");
      await drop("said three");
      const open = `${V} WHERE rec_to IS NULL AND field_id = (SELECT min(field_id) FROM ${V} WHERE field_id LIKE 'f%')`;
      await lose([
        how === "gone"
          ? `DELETE FROM ${open}`
          : `UPDATE ${open.replace(" WHERE", ` SET rec_to = rec_from + ${how === "closed" ? 1 : 100} WHERE`)}`,
      ]);
      await end("cancelled", id);
      // Not with an export, which leaves out what the later deletion lists.
      expect(await differing()).toEqual([]);
    },
    T,
  );
  it(
    "a deletion of what later writes cover: the row keeps the version it has",
    async () => {
      await draft([budget([AMOUNT, NOTE], kind)]);
      let seen: Any = null;
      for (const n of ["one", "two", "three"])
        seen = (
          await w(`said ${n}`, [
            {
              ...op(kind, seen === null ? {} : { ...seen.target, ver: seen.ver }, {
                amount: n,
                note: n,
              }),
              intent: seen === null ? "insert" : "update",
            },
          ])
        ).ops[0];
      const { id } = await drop("said two");
      await lose(DAMAGES["all its open cells lost"] as readonly string[]);
      await end("cancelled", id);
      expect(await held()).toEqual(await replayed());
      await w("said four", [
        { ...op(kind, { ...seen.target, ver: seen.ver }, { note: "four" }), intent: "update" },
      ]);
      expect(await held()).toEqual(await replayed());
    },
    T,
  );
  const verOf = async () => {
    const seen: Any = await query(s.store, ctx(), { table: "budget" } as never);
    return seen.rows.map((x: Any) => x.ver);
  };
  /** One row, each of `sets` said of it in turn: one, two, three. */
  const sayAll = async (sets: readonly Op[], third: readonly Op[] = []) => {
    await draft([budget([AMOUNT, NOTE, ...third], kind)]);
    let seen: Any = null;
    for (const [i, set] of sets.entries())
      seen = (
        await w(`said ${["one", "two", "three"][i]}`, [
          {
            ...op(kind, seen === null ? {} : { ...seen.target, ver: seen.ver }, set),
            intent: seen === null ? "insert" : "update",
          },
        ])
      ).ops[0];
    return seen;
  };
  it(
    "older cells whose closing was lost: closed where they were, and the row keeps its version",
    async () => {
      const { ver } = await sayAll(["one", "two", "three"].map((n) => ({ amount: n, note: n })));
      const { id } = await drop("said two");
      await lose([
        `UPDATE ${V} SET rec_to = NULL WHERE src_event = (SELECT min(src_event) FROM ${V})`,
      ]);
      await end("cancelled", id);
      expect(await verOf()).toEqual([ver]);
      expect(await held()).toEqual(await replayed());
      expect(await differing()).toEqual([]);
    },
    T,
  );
  it(
    "two open cells of one giver: one is left, and a later deletion of the row is carried out",
    async () => {
      const more = [text("more")];
      await sayAll(
        [{ amount: "a", note: "n", more: "x" }, { amount: "b" }, { note: "third" }],
        more,
      );
      const { id } = await drop("said two");
      const { id: other } = await drop("said three");
      const field = (n: number) =>
        `(SELECT DISTINCT field_id FROM ${V} WHERE field_id LIKE 'f%' ORDER BY 1 LIMIT 1 OFFSET ${n})`;
      // The note as it was before the third, opened again by its deletion; and nothing of `more`.
      await lose([
        `UPDATE ${V} SET rec_to = NULL WHERE field_id = ${field(1)}
           AND src_event = (SELECT min(src_event) FROM ${V}) AND rec_to IS NOT NULL`,
        `DELETE FROM ${V} WHERE rec_to IS NULL AND field_id = ${field(2)}`,
      ]);
      await end("cancelled", id);
      // Not with an export, which leaves out what the later deletion lists.
      expect(await differing()).toEqual([]);
      await end("executed", other);
      expect(await holding(["third"])).toEqual([]);
      expect(await held()).toEqual(await replayed());
    },
    T,
  );
  it(
    "is cancelled again by a restore as well",
    async () => {
      const { id } = await pendingOn(kind);
      await lose(DAMAGES["all its open cells lost"] as readonly string[]);
      const told: number[] = [];
      const off = (s.store as Any).listen((heads: Any) =>
        told.push(...heads.map((x: Any) => x.seq)),
      );
      const { settledAgain, seq } = await append(id);
      off();
      expect(settledAgain).toBe(2);
      // Who waits on the log is told of it once, not of the try taken back as well.
      expect(told.filter((x) => x === seq)).toEqual([seq]);
      expect(await held()).toEqual(await replayed());
    },
    T,
  );
  it(
    "a first creation that cannot be put back: is cancelled without it, the other row put right",
    async () => {
      const { id } = await pendingOn(kind);
      await lose(DAMAGES["its first creation lost"] as readonly string[]);
      let tried = 0;
      const { settledAgain } = await s.store.write(async (tx) => {
        const query = tx.query.bind(tx);
        (tx as Any).query = async (sql: string, params: Any) => {
          if (sql.includes("INSERT INTO row_origins") && tried++ === 0) {
            throw new ApplyError("inconsistent", 0 as never, "not to be put back");
          }
          return query(sql, params);
        };
        try {
          return await appendIn(tx, id, now());
        } finally {
          (tx as Any).query = query;
        }
      });
      expect([tried, settledAgain]).toEqual([2, 1]);
      expect(await states()).toEqual(["cancelled"]);
      expect(await differing()).toEqual(["row_origins"]);
      expect(await rows("SELECT row_id FROM row_origins")).toHaveLength(1);
    },
    T,
  );
  // A replay of the log cannot tell it: what the cancellation recorded is in the log itself.
  it.each([
    ["with a value of its own", pendingOn],
    ["covered by a later write", coveredOn],
  ] as const)(
    "%s: leaves the store it leaves without the damage, its event and the rows' versions too",
    async (_, pending) => {
      const { id } = await pending(kind);
      const at = now();
      const whole = await cancelledWith(id, at, []);
      expect(whole.settledAgain).toBe(0);
      for (const [name, damage] of Object.entries(DAMAGES)) {
        if (ERASES_HISTORY.has(name)) continue;
        const { holds } = await cancelledWith(id, at, damage);
        expect({ [name]: holds }).toEqual({ [name]: whole.holds });
      }
    },
    T,
  );
  it(
    "the table dropped while the deletion is pending: put right as well",
    async () => {
      const { id } = await pendingOn(kind);
      await draft([{ ...budget([AMOUNT], kind), name: "other" }], ["budget"]);
      const at = now();
      const whole = await cancelledWith(id, at, []);
      for (const name of ["its row lost", "its first creation lost"]) {
        const got = await cancelledWith(id, at, DAMAGES[name] as readonly string[]);
        expect({ [name]: got }).toEqual({ [name]: { ...whole, settledAgain: 2 } });
      }
    },
    T,
  );
  // As a defect of this kernel would have it: a replay of the log would stop at such an event.
  it.each(["whole", "damaged"])(
    "a cancellation that does not list what it changes stops, the rows %s, and changes nothing",
    async (is) => {
      const { id } = await pendingOn(kind);
      const wrong: typeof planCancellation = async (...args) => {
        const of = await planCancellation(...args);
        const [first, ...rest] = of.rows as readonly Any[];
        const silent = { ...first.result.result, stretches: [] };
        return {
          ...of,
          rows: [{ ...first, result: { ...first.result, result: silent } }, ...rest],
        };
      };
      if (is === "damaged") await lose(DAMAGES["all its open cells lost"] as readonly string[]);
      const all = async () => [
        await held(),
        await rows("SELECT count(*)::int AS n FROM log_events"),
      ];
      const before = await all();
      await expect(append(id, wrong)).rejects.toThrow("but is not listed");
      expect(await all()).toEqual(before);
      expect(await states()).toEqual(["pending"]);
    },
    T,
  );
});

it(
  "a value changed where cells are lost: the row is what the log gives",
  async () => {
    const { id } = await pendingOn("state", [], [text("more")]);
    await lose([
      `UPDATE ${V} SET f_f3 = 'wrong' WHERE rec_to IS NULL AND field_id = 'f3'`,
      `DELETE FROM ${V} WHERE rec_to IS NULL AND field_id = 'f2'`,
    ]);
    await end("cancelled", id);
    expect(JSON.stringify(await held())).not.toContain("wrong");
    expect(await held()).toEqual(await replayed());
  },
  T,
);

it(
  "a derived table is worked out from the rows put right",
  async () => {
    const { id } = await pendingOn("none", [
      {
        name: "by_amount",
        kind: "derived",
        description: "how many of each amount",
        rule: {
          sql: "SELECT amount, count(*) AS n FROM budget GROUP BY amount",
          time_dependency: "none",
        },
        fields: [
          { name: "amount", description: "the amount" },
          { name: "n", description: "how many" },
        ],
      },
    ]);
    await lose(DAMAGES["everything the tables hold of it lost"] as readonly string[]);
    await end("cancelled", id);
    const read: Any = await query(s.store, ctx(), { table: "by_amount" } as never);
    expect(read.rows.map((x: Any) => x.values.amount).sort()).toEqual(["b0", "b1"]);
    expect(await held()).toEqual(await replayed());
  },
  T,
);

it(
  "where the rows cannot be put right, the refusal says when the deletion is carried out",
  async () => {
    const { id } = await pendingOn("state");
    await lose([`DELETE FROM ${V} WHERE rec_to IS NULL AND field_id = 'f2'`]);
    // As a storage that takes no more cells would have it.
    await s.store.write((tx) =>
      tx.query(`ALTER TABLE ${V} ADD CONSTRAINT full_up CHECK (rec_from < 0) NOT VALID`),
    );
    const [d] = await rows("SELECT due_at FROM deletions");
    await expect(end("cancelled", id)).rejects.toMatchObject({
      message: expect.stringContaining(d.due_at),
      detail: { reason: "not_implemented", kind: "row_changes_unlisted" },
    });
    expect(await states()).toEqual(["pending"]);
  },
  T,
);

it(
  "an entity with a key: found by it again",
  async () => {
    await draft([{ ...budget([AMOUNT, NOTE]), entity_key: ["amount"] }]);
    const by = {
      table: "budget",
      entity_key: { amount: "a" },
      valid_from: "2026-03-25",
      intent: "update",
    };
    await w("said one", [{ ...by, set: { note: "n" } }]);
    await w("said two", [{ ...by, set: { note: "m" } }]);
    const { id } = await drop("said two");
    const whole = await held();
    expect(whole["keys"]).toHaveLength(1);
    // The register of first creations is left: the key alone is lost with the cells.
    await lose([`DELETE FROM ${V} WHERE rec_to IS NULL`, "DELETE FROM entity_keys"]);
    await end("cancelled", id);
    expect((await held())["keys"]).toHaveLength(1);
    expect(await held()).toEqual(await replayed());
    expect(await differing()).toEqual([]);
  },
  T,
);

// The rebuild opens no cell for the field it adds, on a row it does not fill: the write after it does.
it(
  "a cell without a value of a field added since is that of the write after the rebuild",
  async () => {
    await draft([budget([AMOUNT, NOTE], "none")]);
    const { target, ver } = (
      await w("said one", [{ table: "budget", set: { amount: "a" }, intent: "insert" }])
    ).ops[0];
    await w("said two", [{ table: "budget", ...target, ver, intent: "revoke" }]);
    await draft([budget([AMOUNT, NOTE, FILLED], "none")]);
    await w("said three", [
      { table: "budget", ...target, ver, set: { amount: "b" }, intent: "update" },
    ]);
    await same();
  },
  T,
);

// Nor does a deletion or its cancellation open one: the write after them does.
it.each(HOW)(
  "a cell without a value of a field added since is that of the write after a deletion %s",
  async (how) => {
    await draft([budget([AMOUNT, NOTE], "none")]);
    const { target, ver } = (
      await w("said one", [{ table: "budget", set: { amount: "a" }, intent: "insert" }])
    ).ops[0];
    const seen = (
      await w("said two", [
        { table: "budget", ...target, ver, set: { note: "n" }, intent: "update" },
      ])
    ).ops[0];
    await w("said three", [{ table: "budget", ...target, ver: seen.ver, intent: "revoke" }]);
    await draft([budget([AMOUNT, NOTE, FILLED], "none")]);
    await end(how, (await drop("said two")).id);
    await w("said four", [
      { table: "budget", ...target, ver, set: { amount: "b" }, intent: "update" },
    ]);
    await same();
  },
  T,
);

// A `values.resettled` opens one of a field it lists, which the write after it keeps; of another
// field it opens none, and the write does. The write changes no value, and the row's version is then
// that of the cell.
it.each([
  ["the event's where it lists the field", "more"],
  ["the write's after it where it does not", "note"],
])(
  "a cell without a value of a field added since, the values settled again: %s",
  async (_, lists) => {
    await draft([budget([AMOUNT, NOTE], "none")]);
    const { target, ver } = (
      await w("said one", [{ table: "budget", set: { amount: "a" }, intent: "insert" }])
    ).ops[0];
    await w("said two", [
      { table: "budget", ...target, ver, set: { amount: "b" }, intent: "update" },
    ]);
    await draft([budget([AMOUNT, NOTE, text("more")], "none")]);
    const [{ body }] = await rows(
      `SELECT c.body FROM schema_versions v JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled'
       WHERE v.state = 'current'`,
    );
    // The switch made a table of its own for the row, and for its cells.
    const [table] = JSON.parse(body).tables;
    const id = (name: string) => table.fields.find((f: Any) => f.name === name).id;
    const op = await settleAgain(s.store, target, { actor: USER, at: now(), also: id(lists) });
    // Not having seen the second: it waits as a candidate.
    await w("said three", [
      { table: "budget", ...target, ver, set: { amount: "c" }, intent: "update" },
    ]);
    const [last] = await rows("SELECT max(op) AS op FROM log_events");
    const opened = lists === "more" ? op : Number(last.op);
    expect(
      await rows(`SELECT rec_from, rec_to FROM ${table.physical.table}__ver WHERE field_id = $1`, [
        id("more"),
      ]),
    ).toEqual([{ rec_from: opened, rec_to: null }]);
    const read: Any = await query(s.store, ctx(), { table: "budget" } as never);
    expect(read.rows[0].ver).toBe(`v${opened}.0`);
    await same();
  },
  T,
);

// A row that only the positions the deletion lists name is left out where the cancellation is
// refused with it (`planCancellation`). That hides nothing else.
describe("worked out again without the rows added", () => {
  const plan = (rows: number) => ({ rows: new Array(rows) }) as never;
  const refusal = new WriteError("internal", "not in this version", { reason: "not_implemented" });
  const defect = new WriteError("internal", "not as the log has it", { reason: "inconsistent" });
  const fails = (e: unknown) => () => Promise.reject(e);

  it("where it is refused with them, and only then", async () => {
    const without = vi.fn(async () => plan(1));
    expect(await orWithout(async () => plan(2), without)).toEqual(plan(2));
    expect(without).not.toHaveBeenCalled();
    expect(await orWithout(fails(refusal), without)).toMatchObject({ leftOut: refusal });
    await expect(orWithout(fails(refusal), undefined)).rejects.toBe(refusal);
  });

  it("an error of any other kind stands", async () => {
    const without = vi.fn(async () => plan(1));
    for (const e of [defect, new TypeError("a defect")])
      await expect(orWithout(fails(e), without)).rejects.toBe(e);
    expect(without).not.toHaveBeenCalled();
    await expect(orWithout(fails(refusal), fails(defect))).rejects.toBe(defect);
  });

  it(
    "a row left out that does change: stopped as unlisted, why it was left out as the cause, nothing written",
    async () => {
      const { id } = await pendingOn("none");
      const before = await s.store.read((tx) => everything(tx as Tx));
      const e = await append(id, async (tx, d, onRows) => {
        const whole = await planCancellation(tx, d, onRows);
        expect(whole.rows.length).toBeGreaterThan(0);
        return { ...whole, rows: [], restated: [], leftOut: refusal };
      }).then(
        () => undefined,
        (x: unknown) => x,
      );
      expect(e).toBeInstanceOf(ApplyError);
      expect(e).toMatchObject({ reason: "inconsistent" });
      expect((e as Error).cause).toBe(refusal);
      expect(await s.store.read((tx) => everything(tx as Tx))).toEqual(before);
    },
    T,
  );
});
