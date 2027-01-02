// A row whose ref field names a row or entity deleted whole is read with `dangling_ref`, state
// `deleted` (04-contract.md «Data flags»; 03-data-model/04-write-and-read.md «Reference fields
// (`ref`)»), by `query` and by `history` `as_of`: told from one revoked, and from one that is there.
// Fictional values.

import { history, pending, query, resolve } from "@fluxvita/saveslot-kernel";
import { describe, expect, it } from "vitest";
import {
  AMOUNT,
  type Any,
  budget,
  ctx,
  draft,
  drop,
  end,
  type Kind,
  type Op,
  rows,
  s,
  same,
  T,
  text,
  useFilledConstants,
  w,
} from "./testing/filled-constants.fixture.ts";

useFilledConstants();

const KINDS = ["state", "event", "none"] as const;
const DELETED = [{ field: "of", state: "deleted" }];
const REVOKED = [{ field: "of", state: "revoked" }];

const buys = (kind: Kind) => ({
  name: "buys",
  kind: "base",
  description: "what was bought",
  time: { type: "none" },
  fields: [
    text("what", { required: true }),
    {
      name: "of",
      type: "ref",
      description: "of",
      ref: { table: "budget", target: kind === "state" ? "entity" : "row" },
    },
  ],
});
const OWNER = text("owner", { required: true });
const tables = (kind: Kind, owner: Op = OWNER, more: readonly Op[] = []) => [
  budget([AMOUNT, owner, text("note"), ...more], kind),
  buys(kind),
];
const from = (kind: Kind, day: string) => (kind === "state" ? { valid_from: day } : {});

interface Made {
  readonly kind: Kind;
  readonly target: { readonly entity?: string; readonly row?: string };
  readonly buy: string;
}
const position = async () => Number((await rows("SELECT max(seq) AS seq FROM log_events"))[0]?.seq);

/** A row given by `said first`, and the row of `buys` that names it. */
async function made(kind: Kind): Promise<Made> {
  await draft(tables(kind));
  const a = (
    await w("said first", [
      {
        table: "budget",
        intent: "insert",
        ...from(kind, "2026-10-01"),
        set: { amount: "1", owner: "al", ...(kind === "event" ? { on: "2026-10-01" } : {}) },
      },
    ])
  ).ops[0].target;
  const target = kind === "state" ? { entity: a.entity } : { row: a.row };
  const b = await w("bought it", [
    { table: "buys", intent: "insert", set: { what: "tea", of: a.entity ?? a.row } },
  ]);
  return { kind, target, buy: b.ops[0].target.row };
}
const read = async (table: string, more: Op = {}, as: Op = {}): Promise<Any[]> =>
  ((await query(s.store, { ...ctx(), ...as } as never, { table, ...more } as never)) as Any).rows;
/** The mark of the row that names it: now, and `as_of` a position. */
const marked = async (more: Op = {}, as: Op = {}) => {
  const [r] = await read("buys", more, as);
  return r.marks?.dangling_ref;
};
const markedAt = async (m: Made, seq: number, as: Op = {}) => {
  const r: Any = await history(
    s.store,
    { ...ctx(), ...as } as never,
    {
      table: "buys",
      row: m.buy,
      mode: "as_of",
      as_of: seq,
    } as never,
  );
  expect(r.rows).toHaveLength(1);
  return r.rows[0].marks;
};
/** A later write to the row, seen as it is. */
const later = async (m: Made, words: string, op: Op) => {
  const [at] = await read("budget", m.target);
  return w(words, [{ table: "budget", ...m.target, ver: at.ver, intent: "update", ...op }]);
};
/** Revokes the row, or a stretch of the entity; confirmed where that waits, as the row is named. */
const revoke = async (m: Made, stretch: Op = {}) => {
  const r = await later(m, "revoke it", { intent: "revoke", ...stretch });
  for (const item of r.pending ?? []) {
    const { item_ver }: Any = await pending(s.store, ctx(), { id: item.id } as never);
    await resolve(s.store, ctx(), { id: item.id, decision: "confirm", item_ver } as never);
  }
};

/** The statements a read of the rows that name takes. */
const statements = async (): Promise<string[]> => {
  const out: string[] = [];
  const noted = (tx: Any) =>
    new Proxy(tx, {
      get: (t, k) => {
        const v = Reflect.get(t, k, t);
        if (typeof v !== "function") return v;
        return (...args: unknown[]) => {
          if (k === "query") out.push(String(args[0]));
          return v.apply(t, args);
        };
      },
    });
  const store = new Proxy(s.store as Any, {
    get: (t, k) => {
      const v = Reflect.get(t, k, t);
      if (typeof v !== "function") return v;
      if (k !== "read" && k !== "write") return v.bind(t);
      return (fn: (tx: Any) => unknown, ...rest: unknown[]) =>
        v.call(t, (tx: Any) => fn(noted(tx)), ...rest);
    },
  });
  await query(store, ctx(), { table: "buys" } as never);
  expect(out.length).toBeGreaterThan(0);
  return out;
};

describe.each(KINDS)("%s table", (kind) => {
  it.each(["executed", "cancelled"] as const)(
    "deleted whole: marked while it is pending; then %s",
    async (how) => {
      const m = await made(kind);
      expect(await marked()).toBeUndefined();
      const before = await position();
      const d = await drop("said first");
      const held = async () => {
        expect(await read("budget", m.target)).toEqual([]);
        expect(await marked()).toEqual(DELETED);
        expect(await marked({ fields: ["what"] })).toBeUndefined();
        expect(await marked({ fields: ["of"] })).toEqual(DELETED);
        const [r] = await read("buys", { detail: "detailed" });
        expect(r.values.of).toBe(m.target.entity ?? m.target.row);
        expect(r.detail.fields.of.ref).toBeUndefined();
        expect(r.marks.dangling_ref).toEqual(DELETED);
      };
      await held();
      const during = await position();
      expect((await markedAt(m, during)).dangling_ref).toEqual(DELETED);
      // It was there then.
      expect((await markedAt(m, before))?.dangling_ref).toBeUndefined();
      await end(how, d.id);
      if (how === "executed") {
        await held();
        expect((await markedAt(m, await position())).dangling_ref).toEqual(DELETED);
        expect((await markedAt(m, during)).dangling_ref).toEqual(DELETED);
        // Inside the stretch the deletion erased: neither.
        const then = await markedAt(m, before);
        expect(then.dangling_ref).toBeUndefined();
        expect(then.partially_deleted).toBe(true);
      } else {
        expect(await marked()).toBeUndefined();
        expect((await markedAt(m, await position()))?.dangling_ref).toBeUndefined();
        expect((await markedAt(m, during)).dangling_ref).toEqual(DELETED);
      }
      await same();
    },
    T,
  );

  it(
    "its first write deleted, later ones still giving it: not marked",
    async () => {
      const m = await made(kind);
      await later(m, "said more", {
        ...from(kind, "2026-10-10"),
        set: { amount: "3", owner: "ann", ...(kind === "event" ? { on: "2026-10-02" } : {}) },
      });
      const d = await drop("said first");
      for (const go of [async () => {}, () => end("executed", d.id)]) {
        await go();
        expect(await read("budget", m.target)).toHaveLength(1);
        expect(await marked()).toBeUndefined();
        expect((await markedAt(m, await position()))?.dangling_ref).toBeUndefined();
      }
    },
    T,
  );

  it(
    "revoked: `revoked`, its writes deleted afterwards or not",
    async () => {
      const m = await made(kind);
      await revoke(m);
      const at = await position();
      const is = async () => {
        expect(await marked()).toEqual(REVOKED);
        expect((await markedAt(m, await position())).dangling_ref).toEqual(REVOKED);
      };
      await is();
      // What was revoked did not exist before the deletion: the deletion does not say it deleted it.
      const d = await drop("said first");
      await is();
      expect((await markedAt(m, at)).dangling_ref).toEqual(REVOKED);
      await end("executed", d.id);
      await is();
    },
    T,
  );

  it(
    "revoked, and the words of the revoke deleted with the rest: `revoked`, as the revoke stays",
    async () => {
      const m = await made(kind);
      await revoke(m);
      const d = await drop("said first", "revoke it");
      expect(await marked()).toEqual(REVOKED);
      await end("executed", d.id);
      expect(await marked()).toEqual(REVOKED);
      expect((await markedAt(m, await position())).dangling_ref).toEqual(REVOKED);
      await same();
    },
    T,
  );

  it(
    "revoked, then deleted: the revoke cannot be undone, so `revoked` it stays",
    async () => {
      const m = await made(kind);
      await revoke(m);
      const seq = await position();
      const d = await drop("said first");
      const undo = async () => {
        const [x] = await rows(
          "SELECT max(op) AS op FROM log_events WHERE target_row = $1 AND type = 'write.base' AND seq <= $2",
          [m.target.entity ?? m.target.row, seq],
        );
        return w("undo it", [{ table: "budget", ...m.target, revert: { undo: Number(x?.op) } }]);
      };
      await expect(undo()).rejects.toMatchObject({ code: "not_found" });
      expect(await marked()).toEqual(REVOKED);
      await end("executed", d.id);
      await expect(undo()).rejects.toMatchObject({ code: "not_found" });
      expect(await marked()).toEqual(REVOKED);
    },
    T,
  );

  it(
    "how many statements a read takes does not grow with the targets, and is the least with all there",
    async () => {
      const m = await made(kind);
      for (const x of ["second", "third"]) {
        const a = (
          await w(`said ${x}`, [
            {
              table: "budget",
              intent: "insert",
              ...from(kind, "2026-10-01"),
              set: { amount: "1", owner: x, ...(kind === "event" ? { on: "2026-10-01" } : {}) },
            },
          ])
        ).ops[0].target;
        await w(`bought ${x}`, [
          { table: "buys", intent: "insert", set: { what: x, of: a.entity ?? a.row } },
        ]);
      }
      expect(m.buy).toBeDefined();
      const there = await statements();
      const first = await drop("said first");
      await end("executed", first.id);
      const one = await statements();
      await end("executed", (await drop("said second", "said third")).id);
      const three = await statements();
      const states = (await read("buys")).map((r) => r.marks.dangling_ref);
      expect(states).toEqual([DELETED, DELETED, DELETED]);
      // Of an event or timeless row the one look at its table says all; of an entity, one more.
      expect(one.length - there.length).toBe(kind === "state" ? 1 : 0);
      expect(three.length).toBe(one.length);
    },
    T,
  );

  it(
    "deleted, back by a rebuild under a later definition, then revoked: `revoked`",
    async () => {
      const m = await made(kind);
      await later(m, "said note", {
        ...from(kind, "2026-10-10"),
        set: { amount: "3", ...(kind === "event" ? { on: "2026-10-02" } : {}) },
      });
      const d = await drop("said first");
      expect(await marked()).toEqual(DELETED);
      await draft(tables(kind, text("owner")));
      expect(await marked()).toEqual(DELETED);
      await draft(tables(kind, text("owner"), [text("more")]));
      expect((await read("budget", m.target)).length).toBeGreaterThan(0);
      expect(await marked()).toBeUndefined();
      // No revoke is confirmed on it while the deletion is pending.
      await end("executed", d.id);
      expect(await marked()).toBeUndefined();
      await revoke(m);
      expect(await marked()).toEqual(REVOKED);
      expect((await markedAt(m, await position())).dangling_ref).toEqual(REVOKED);
    },
    T,
  );

  it.each(["deleted", "revoked"] as const)(
    "its table rebuilt by a switch: %s before or after, each moment read as it was then",
    async (how) => {
      const m = await made(kind);
      const there = await position();
      const gone = async () => {
        if (how === "revoked") return revoke(m);
        await end("executed", (await drop("said first")).id);
      };
      const added = text("added", { required: true, backfill: { const: "x" } });
      const mark = how === "revoked" ? REVOKED : DELETED;
      const physical = async () => {
        const [x] = await rows<{ body: string }>(
          "SELECT body FROM log_content WHERE path = 'compiled' ORDER BY seq DESC LIMIT 1",
        );
        return JSON.parse(x?.body ?? "").tables.find((t: Any) => t.name === "budget").physical
          .table;
      };
      const first = await physical();
      await draft(tables(kind, OWNER, [added]));
      expect(await physical()).not.toBe(first);
      // There, before the switch.
      expect(await marked()).toBeUndefined();
      expect((await markedAt(m, there))?.dangling_ref).toBeUndefined();
      await gone();
      const after = await position();
      await draft(
        tables(kind, OWNER, [{ ...added, name: "again" }, text("added", { required: true })]),
      );
      for (const read of [await marked(), (await markedAt(m, after)).dangling_ref])
        expect(read).toEqual(mark);
      expect((await markedAt(m, await position())).dangling_ref).toEqual(mark);
      expect((await markedAt(m, there))?.dangling_ref).toBeUndefined();
    },
    T,
  );

  it(
    "a target out of the caller's range says nothing of itself",
    async () => {
      const m = await made(kind);
      await drop("said first");
      const [{ slot_id, table_id }] = await rows(
        "SELECT slot_id, table_id FROM catalog WHERE table_id = (SELECT target_table FROM log_events WHERE target_row = $1 LIMIT 1)",
        [m.buy],
      );
      const narrow = {
        visibility: { kind: "scoped", slots: [{ slot: slot_id, tables: [{ table: table_id }] }] },
      };
      expect(await marked()).toEqual(DELETED);
      expect(await marked({}, narrow)).toBeUndefined();
      expect((await markedAt(m, await position(), narrow))?.dangling_ref).toBeUndefined();
    },
    T,
  );
});

it(
  "a state entity revoked over a stretch, the rest of it deleted: `revoked`, as that revoke is in effect",
  async () => {
    const m = await made("state");
    await later(m, "said note", {
      valid_from: "2026-10-05",
      valid_to: "2026-10-07",
      set: { note: "tea" },
    });
    await revoke(m, { valid_from: "2026-10-05", valid_to: "2026-10-07" });
    expect(await marked()).toBeUndefined();
    const d = await drop("said first");
    expect(await marked()).toEqual(REVOKED);
    await end("executed", d.id);
    expect(await marked()).toEqual(REVOKED);
  },
  T,
);

it(
  "a state entity revoked over all it had, that revoke and its writes deleted: `deleted`",
  async () => {
    const m = await made("state");
    await revoke(m, { valid_from: "2026-10-01" });
    expect(await marked()).toEqual(REVOKED);
    const d = await drop("said first", "revoke it");
    const is = async () => {
      expect(await marked()).toEqual(DELETED);
      expect((await markedAt(m, await position())).dangling_ref).toEqual(DELETED);
    };
    await is();
    await end("executed", d.id);
    await is();
  },
  T,
);

it.each(["state", "none"] as const)(
  "%s table, every field it had then replaced since: there then, and not marked",
  async (kind) => {
    await draft([budget([text("note")], kind), buys(kind)]);
    const a = (
      await w("said note", [
        { table: "budget", intent: "insert", ...from(kind, "2026-10-01"), set: { note: "tea" } },
      ])
    ).ops[0].target;
    const b = await w("bought it", [
      { table: "buys", intent: "insert", set: { what: "tea", of: a.entity ?? a.row } },
    ]);
    const m = { kind, target: a, buy: b.ops[0].target.row };
    const then = await position();
    expect((await markedAt(m, then))?.dangling_ref).toBeUndefined();
    await draft([{ ...budget([text("amount")], kind), drop_fields: ["note"] }, buys(kind)]);
    // The table of now has no cell of the field it had then.
    expect((await markedAt(m, then))?.dangling_ref).toBeUndefined();
    expect(await marked()).toBeUndefined();
  },
  T,
);

describe("several deletions of one state entity", () => {
  const ALL = { valid_from: "2026-10-01" };
  /** The latest operation. */
  const latest = async () => Number((await rows("SELECT max(op) AS op FROM log_events"))[0]?.op);
  const both = async (m: Made, is: typeof REVOKED | undefined) => {
    expect(await marked()).toEqual(is);
    expect((await markedAt(m, await latest()))?.dangling_ref).toEqual(is);
  };

  it(
    "all of them cancelled, a revoke in effect: `revoked`",
    async () => {
      const m = await made("state");
      await revoke(m, ALL);
      const ofRevoke = await drop("revoke it");
      await both(m, undefined);
      const ofWrite = await drop("said first");
      await both(m, DELETED);
      await end("cancelled", ofWrite.id);
      await both(m, undefined);
      await end("cancelled", ofRevoke.id);
      await both(m, REVOKED);
      await same();
    },
    T,
  );

  it(
    "the same deletion and revoke in effect: the same mark, whatever came before",
    async () => {
      const m = await made("state");
      await revoke(m, ALL);
      const only = await drop("said first");
      await both(m, REVOKED);
      await end("cancelled", only.id);
      // The other way round, with a deletion of the revoke in between.
      const ofRevoke = await drop("revoke it");
      const ofWrite = await drop("said first");
      await both(m, DELETED);
      await end("cancelled", ofRevoke.id);
      await both(m, REVOKED);
      await end("executed", ofWrite.id);
      await both(m, REVOKED);
    },
    T,
  );

  it(
    "deleted, cancelled, then revoked: `revoked`, as of the revoke's own operation too",
    async () => {
      const m = await made("state");
      await end("cancelled", (await drop("said first")).id);
      await revoke(m, ALL);
      await both(m, REVOKED);
    },
    T,
  );

  it(
    "an earlier moment keeps its mark when the revoke is deleted afterwards, or its deletion cancelled",
    async () => {
      const m = await made("state");
      await revoke(m, ALL);
      const ofWrite = await drop("said first");
      const revoked = await latest();
      const ofRevoke = await drop("revoke it");
      const deleted = await latest();
      const then = async () => {
        expect((await markedAt(m, revoked)).dangling_ref).toEqual(REVOKED);
        expect((await markedAt(m, deleted)).dangling_ref).toEqual(DELETED);
      };
      await then();
      await end("cancelled", ofRevoke.id);
      await then();
      await both(m, REVOKED);
      const again = await drop("revoke it");
      await then();
      await end("executed", ofWrite.id);
      await then();
      await end("executed", again.id);
      // Inside the stretch the deletion of the revoke erased: not told any longer.
      const at = await markedAt(m, revoked);
      expect(at.dangling_ref).toBeUndefined();
      expect(at.partially_deleted).toBe(true);
    },
    T,
  );

  it.each(["pending", "carried out", "given back"])(
    "a revoke whose end came from one deleted stays; deleted later, the moment before keeps `revoked` (the first deletion %s)",
    async (how) => {
      const m = await made("state");
      await revoke(m, { valid_from: "2026-10-04", valid_to: "2026-10-08" });
      const words = "revoke to where that begins";
      const r = await later(m, words, { intent: "revoke", valid_from: "2026-10-01" });
      for (const item of r.pending ?? []) {
        const { item_ver }: Any = await pending(s.store, ctx(), { id: item.id } as never);
        await resolve(s.store, ctx(), { id: item.id, decision: "confirm", item_ver } as never);
      }
      const first = await drop("said first", "revoke it");
      const at = await latest();
      await both(m, REVOKED);
      await drop(words);
      const then = await latest();
      await both(m, DELETED);
      expect((await markedAt(m, at))?.dangling_ref).toEqual(REVOKED);
      if (how === "pending") return;
      await end(how === "carried out" ? "executed" : "cancelled", first.id);
      const marks = await markedAt(m, at);
      // Carried out, the stretch can be erased: then it says so, and not that it was deleted.
      if (marks?.partially_deleted !== true) expect(marks?.dangling_ref).toEqual(REVOKED);
      const after = await markedAt(m, then);
      if (after?.partially_deleted !== true) expect(after?.dangling_ref).toEqual(DELETED);
    },
    T,
  );

  it(
    "a revoke taken back is none: `deleted` once the write is",
    async () => {
      const m = await made("state");
      await revoke(m, ALL);
      const op = await latest();
      await w("undo it", [{ table: "budget", ...m.target, revert: { undo: op } }]);
      await both(m, undefined);
      await drop("said first");
      await both(m, DELETED);
    },
    T,
  );
});

it.each(KINDS)(
  "%s table, rebuilt between two pages with every field replaced: a later page marks no target that is there",
  async (kind) => {
    await draft([budget([text("note")], kind), buys(kind)]);
    for (const what of ["one", "two", "three"]) {
      const a = (
        await w(`said ${what}`, [
          {
            table: "budget",
            intent: "insert",
            ...from(kind, "2026-10-01"),
            set: { note: what, ...(kind === "event" ? { on: "2026-10-01" } : {}) },
          },
        ])
      ).ops[0].target;
      await w(`bought ${what}`, [
        { table: "buys", intent: "insert", set: { what, of: a.entity ?? a.row } },
      ]);
    }
    const page = async (more: Op = {}): Promise<Any> =>
      query(s.store, ctx(), { table: "buys", limit: 1, ...more } as never);
    let at = await page();
    await draft([{ ...budget([text("amount")], kind), drop_fields: ["note"] }, buys(kind)]);
    for (let n = 0; n < 2; n++) {
      at = await page({ position: at.next_position });
      expect(at.rows).toHaveLength(1);
      expect(at.rows[0].marks?.dangling_ref).toBeUndefined();
    }
  },
  T,
);
