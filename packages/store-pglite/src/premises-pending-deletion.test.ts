// Premises of writes while deletions are pending, through the kernel's operations: a declaration's
// cleared days in an export made in the grace period (09-event-format §3.3), what a preview's handle
// is bound to (03-deletion «When the preview expires»), and marks after cancellations that the
// single-field histories of premises-under-deletion.prop.test.ts do not reach. Fictional text.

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
  previewDeletion,
  query,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { replaysAsLive } from "./testing/replays-as-live.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"3".repeat(26)}`;
const USER = `u_${"4".repeat(26)}`;
const NOVEMBER = ["2026-11-01", "2026-12-01"] as const;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

let s: ReusableStore;
let a: ReusableStore;
let b: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let clock = 0;
let n = 0;
const instant = () => new Date(clock).toISOString();
const ctx = () => {
  clock += 60_000;
  return createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: null,
    visibility: { kind: "all" },
    idempotency_key_window: 86_400_000,
    idempotency_window: 600_000,
    now: instant(),
    confirmation: null,
  });
};
const rows = (sql: string, p: unknown[] = []): Promise<Any[]> =>
  s.store.read(async (tx) => (await tx.query(sql, p as never)).rows as Any[]);

beforeAll(async () => {
  s = await openReusable("saveslot-premises-pending-");
  a = await openReusable("saveslot-premises-pending-a-");
  b = await openReusable("saveslot-premises-pending-b-");
}, T);
afterAll(async () => {
  for (const x of [s, a, b]) await x?.close();
}, T);

const text = (name: string, required = false) => ({
  name,
  type: "text",
  description: name,
  ...(required ? { required: true } : {}),
});
/** The tables but `without`, the state table `things` with `fields`. */
const tables = (fields = ["word", "note", "memo"], without?: string) => {
  const state = { type: "state", granularity: "date" };
  const none = { type: "none" };
  return [
    { name: "things", time: state, fields },
    { name: "items", time: none, fields: ["word", "note", "memo"] },
    { name: "plans", time: none, fields: [] },
    { name: "spans", time: state, fields: [] },
  ]
    .filter((x) => x.name !== without)
    .map((x) => ({
      ...x,
      kind: "base",
      description: x.name,
      fields: [text("title", true), ...x.fields.map((y) => text(y))],
    }));
};
/** An empty store with the tables. */
const fresh = async () => {
  await s.reset();
  clock = Date.UTC(2026, 10, 5, 8);
  dir = mkdtempSync(join(tmpdir(), "saveslot-premises-pending-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version: null, timezone: "UTC", tables: tables() },
  } as never);
};
beforeEach(fresh, T);
afterEach(() => rmSync(dir, { recursive: true, force: true }));

interface Written {
  readonly op: number;
  readonly source: string;
  readonly ver: string;
  readonly on: Any;
}
const send = async (op: Any): Promise<Written> => {
  const [slot] = await rows("SELECT current_sv::int AS sv FROM slots");
  const r: Any = await write(s.store, ctx(), {
    sv: slot.sv,
    evidence: [{ kind: "user_message", text: `said ${++n}` }],
    ops: [op],
  } as never);
  expect(r.pending ?? []).toEqual([]);
  const [x] = await rows(
    "SELECT s.source_id AS id FROM sources s JOIN log_events e ON e.seq = s.seq WHERE e.op = $1",
    [r.seq],
  );
  const { entity, row } = r.ops[0].target;
  return { op: r.seq, source: x.id, ver: r.ops[0].ver, on: entity ? { entity } : { row } };
};
const insert = (table: string, set: Any = {}, more: Any = {}) =>
  send({ table, intent: "insert", set: { title: "t", ...set }, ...more });
const change = async (table: string, x: Written, set: Any, days?: readonly [string, string]) => {
  const now: Any = await query(s.store, ctx(), { table, ...x.on } as never);
  return send({
    table,
    ...x.on,
    ver: now.rows[0].ver,
    intent: "update",
    set,
    ...(days === undefined ? {} : { valid_from: days[0], valid_to: days[1] }),
    acknowledge: ["overwrite"],
  });
};
const on = (table: string, x: Written, ver: string, more: Any = {}) => ({
  premises: [{ table, ...x.on, ver, ...more }],
});
const preview = (x: Written) => previewDeletion(s.store, { sources: [x.source] }) as Promise<Any>;
const confirm = async (p: Any): Promise<Any> =>
  confirmDeletion(s.store, anchor, ctx(), { binding: p.binding, handle: `dc_${++n}` });
const remove = async (x: Written) => confirm(await preview(x));
const cancel = async (d: Any): Promise<number> => {
  await cancelDeletion(s.store, anchor, ctx(), {
    id: d.deletion.id,
    request: { content: JSON.stringify({ id: d.deletion.id, decision: "cancel" }) },
  } as never);
  return (
    await rows("SELECT max(seq)::int AS seq FROM log_events WHERE type = 'deletion.cancelled'")
  )[0].seq;
};
const mark = async (x: Written) =>
  (await rows("SELECT state, reason, since::int FROM premise_decls WHERE op = $1", [x.op]))[0];
const same = () => replaysAsLive(s.store, a, b, { exportedAt: instant() });

describe("an export in the grace period of a deletion that took a premise's days", () => {
  it.each(["given", "the row's own"])(
    "days %s: imported",
    async (whose) => {
      const t = await insert("things", { word: "a" }, { valid_from: "2026-10-01" });
      const p =
        whose === "given"
          ? await insert("plans", {}, on("things", t, t.ver, { valid_during: NOVEMBER }))
          : await insert(
              "spans",
              {},
              { ...on("things", t, t.ver), valid_from: "2026-11-03", valid_to: "2026-11-29" },
            );
      const d = await remove(p);
      const [listed] = await rows(
        "SELECT count(*)::int AS n FROM pending_blocks WHERE path LIKE 'ops/%/premise_valid/%'",
      );
      expect(listed.n).toBe(1);
      await same();
      await cancel(d);
      await same();
    },
    T,
  );
});

describe("a handle is bound to the dependent rows its preview tells of", () => {
  const resting = async () => {
    const t = await insert("items", { word: "a" });
    const x = await change("items", t, { word: "b" });
    return { x, q: await insert("plans", {}, on("items", t, x.ver, { fields: ["word"] })) };
  };
  it(
    "one rewritten since: outdated, and the new preview goes",
    async () => {
      const { x, q } = await resting();
      const p = await preview(x);
      expect(p.preview.premise_affected).toMatchObject({ count: 1 });
      await change("plans", q, { title: "rewritten" });
      await expect(confirm(p)).rejects.toMatchObject({ code: "preview_outdated" });
      await confirm(await preview(x));
    },
    T,
  );
  it(
    "one another deletion took since: outdated",
    async () => {
      const { x, q } = await resting();
      const p = await preview(x);
      await remove(q);
      await expect(confirm(p)).rejects.toMatchObject({ code: "preview_outdated" });
    },
    T,
  );
  it(
    "another row written since: as it was",
    async () => {
      const { x } = await resting();
      const p = await preview(x);
      await insert("plans");
      await confirm(p);
    },
    T,
  );
});

describe("what a mark would be is not told, a deletion carried out having erased what it goes by", () => {
  const HOUR = 3_600_000;
  const days = { fields: ["word"], valid_during: NOVEMBER };
  const removeSources = async (...sources: string[]) =>
    confirm(await previewDeletion(s.store, { sources }));
  const execute = (d: Any) =>
    executeDeletion(s.store, anchor, {
      tenant: TENANT,
      id: d.deletion.id,
      now: instant(),
    } as never);

  it(
    "what it saw erased, its days listed by two deletions, one before and one after: since the cancellation",
    async () => {
      const t = await insert("things", { word: "a" }, { valid_from: "2026-10-01" });
      const x = await change("things", t, { word: "c" }, NOVEMBER);
      const y = await change("things", t, { word: "a" }, NOVEMBER);
      // Its days rest on two sources, each deleted by itself.
      const r: Any = await write(s.store, ctx(), {
        sv: 1,
        evidence: ["one", "two"].map((w) => ({ kind: "user_message", text: `plan ${w}` })),
        ops: [
          {
            table: "plans",
            intent: "insert",
            set: { title: "t" },
            ...on("things", t, y.ver, days),
          },
        ],
      } as never);
      const p = { op: r.seq } as Written;
      const [one, two] = (
        await rows(
          "SELECT s.source_id AS id FROM sources s JOIN log_events e ON e.seq = s.seq WHERE e.op = $1 ORDER BY s.seq",
          [r.seq],
        )
      ).map((z) => z.id);
      const d1 = await removeSources(one);
      clock += HOUR;
      // The value is what the first write gave: none is moved, and what was seen is being deleted.
      const e = await removeSources(x.source, y.source);
      clock += 15 * HOUR;
      const d2 = await removeSources(two);
      expect(await mark(p)).toEqual({ state: "current", reason: null, since: null });
      // Without the first, its days went when what it saw was being deleted already: not comparable.
      await cancel(d1);
      expect(await mark(p)).toEqual({ state: "changed", reason: "deleted", since: d2.seq });
      clock += 12 * HOUR;
      await execute(e);
      const c = await cancel(d2);
      expect(await mark(p)).toEqual({ state: "changed", reason: "deleted", since: c });
      await same();
    },
    T,
  );

  it(
    "since the cancellation of a deletion of its days alone, taken off and given back: since the later one",
    async () => {
      const JANUARY = ["2027-01-01", "2027-02-01"] as const;
      const t = await insert("things", { word: "a" }, { valid_from: "2026-10-01" });
      const p = await insert("plans", {}, on("things", t, t.ver, days));
      const memo = await change("things", t, { memo: "m" }, NOVEMBER);
      const x = await change("things", t, { word: "c" }, ["2026-12-01", "2027-01-01"]);
      await change("things", t, { word: "c" }, JANUARY);
      const d0 = await remove(memo);
      clock += HOUR;
      const e = await remove(x);
      clock += 15 * HOUR;
      const d1 = await remove(p);
      expect(await mark(p)).toEqual({ state: "changed", reason: "deleted", since: d1.seq });
      await cancel(d0);
      clock += 12 * HOUR;
      await execute(e);
      const c1 = await cancel(d1);
      expect(await mark(p)).toEqual({ state: "changed", reason: "deleted", since: c1 });
      await same();
      // As it was seen on the whole time line: a deletion of its days takes the mark off.
      await change("things", t, { word: "a" }, JANUARY);
      const d2 = await remove(p);
      expect(await mark(p)).toEqual({ state: "current", reason: null, since: null });
      // Replay takes a mark since a cancellation only where that one touched the row.
      const c2 = await cancel(d2);
      expect(await mark(p)).toEqual({ state: "changed", reason: "deleted", since: c2 });
      await same();
    },
    T,
  );
});

describe("two deletions of the row it rests on, one cancelled: the same mark whether the other was carried out before or after", () => {
  const WORD = { fields: ["word"] };
  const from = { valid_from: "2026-10-01" };
  const cases: readonly (readonly [string, () => Promise<readonly [Written, Written, Written]>])[] =
    [
      [
        "it saw the value before both",
        async () => {
          const t = await insert("things", { word: "a" }, from);
          const p = await insert("plans", {}, on("things", t, t.ver, WORD));
          const one = await change("things", t, { word: "c" });
          return [p, one, await change("things", t, { word: "d" })];
        },
      ],
      [
        "it saw the value the cancelled one deletes",
        async () => {
          const t = await insert("things", { word: "a" }, from);
          const one = await change("things", t, { word: "c" });
          const two = await change("things", t, { word: "d" });
          return [await insert("plans", {}, on("things", t, two.ver, WORD)), one, two];
        },
      ],
      [
        "it saw the value the one carried out deletes",
        async () => {
          const t = await insert("things", { word: "a" }, from);
          const one = await change("things", t, { word: "c" });
          const p = await insert("plans", {}, on("things", t, one.ver, WORD));
          return [p, one, await change("things", t, { word: "d" })];
        },
      ],
      [
        "it saw the field empty",
        async () => {
          const t = await insert("things", {}, from);
          const p = await insert("plans", {}, on("things", t, t.ver, WORD));
          const one = await change("things", t, { word: "c" });
          return [p, one, await change("things", t, { word: "d" }, NOVEMBER)];
        },
      ],
    ];
  it.each(cases)(
    "%s",
    async (_, play) => {
      const marks = [];
      for (const first of ["cancel", "carry out"]) {
        rmSync(dir, { recursive: true, force: true });
        await fresh();
        const [p, one, two] = await play();
        const a = await remove(one);
        const d = await remove(two);
        const carryOut = () =>
          executeDeletion(s.store, anchor, {
            tenant: TENANT,
            id: a.deletion.id,
            now: instant(),
          } as never);
        if (first === "carry out") await carryOut();
        const at = await cancel(d);
        if (first === "cancel") await carryOut();
        const m = await mark(p);
        marks.push({ ...m, since: m.since === at ? "the cancellation" : m.since });
        await same();
      }
      expect(marks[1]).toEqual(marks[0]);
    },
    T,
  );
});

it(
  "a constant filled in while a deletion of its days alone is pending: cancelled, the mark is as it was",
  async () => {
    const t = await insert("things", { word: "a" }, { valid_from: "2026-10-01" });
    await change("things", t, { note: "n" }, NOVEMBER);
    const p = await insert(
      "plans",
      {},
      on("things", t, t.ver, { fields: ["memo"], valid_during: NOVEMBER }),
    );
    const d = await remove(p);
    const r: Any = await schemaDraft(s.store, ctx(), {
      document: {
        slot: "home",
        base_version: 1,
        timezone: "UTC",
        tables: tables().map((x) =>
          x.name === "things"
            ? {
                ...x,
                fields: x.fields.map((y) =>
                  y.name === "memo" ? { ...y, required: true, backfill: { const: "k" } } : y,
                ),
              }
            : x,
        ),
      },
    } as never);
    if (r.outcome === "pending")
      await resolve(s.store, ctx(), {
        id: r.item.id,
        decision: "confirm",
        item_ver: r.item.item_ver,
      } as never);
    const was = { state: "current", reason: null, since: null };
    expect(await mark(p)).toEqual(was);
    await cancel(d);
    expect(await mark(p)).toEqual(was);
    await same();
  },
  T,
);

describe("a field declared was dropped since: the mark stays", () => {
  const dropWord = async (): Promise<number> => {
    const [slot] = await rows("SELECT current_sv::int AS sv FROM slots");
    const r: Any = await schemaDraft(s.store, ctx(), {
      document: {
        slot: "home",
        base_version: slot.sv,
        timezone: "UTC",
        tables: tables(["note", "memo"]).map((x) =>
          x.name === "plans" || x.name === "spans"
            ? x
            : {
                ...x,
                fields: x.fields.filter((f) => f.name !== "word"),
                drop_fields: ["word"],
              },
        ),
      },
    } as never);
    if (r.outcome === "pending")
      await resolve(s.store, ctx(), {
        id: r.item.id,
        decision: "confirm",
        item_ver: r.item.item_ver,
      } as never);
    const [e] = await rows(
      "SELECT max(op)::int AS op FROM log_events WHERE type = 'schema.switched'",
    );
    return e.op;
  };
  const STATE = { valid_from: "2026-10-01" };
  describe.each(["items", "things"])("on %s", (table) => {
    const target = (set: Any) => insert(table, set, table === "things" ? STATE : {});
    const update = (t: Written, set: Any) =>
      change(table, t, set, table === "things" ? NOVEMBER : undefined);

    it.each([[["word"]], [["word", "note"]]])(
      "its value changed before, %j declared: a write, a deletion and its cancellation after",
      async (fields) => {
        const t = await target({ word: "a", note: "n" });
        const p = await insert("plans", {}, on(table, t, t.ver, { fields }));
        const x = await update(t, { word: "b" });
        const was = { state: "changed", since: x.op };
        await dropWord();
        expect(await mark(p)).toMatchObject(was);
        const y = await update(t, { memo: "m" });
        expect(await mark(p)).toMatchObject(was);
        await same();
        const d = await remove(y);
        expect(await mark(p)).toMatchObject(was);
        await cancel(d);
        expect(await mark(p)).toMatchObject(was);
        await same();
      },
      T,
    );
    it(
      "marked by the drop itself: a write after",
      async () => {
        const t = await target({ word: "a", note: "n" });
        const p = await insert("plans", {}, on(table, t, t.ver, { fields: ["word"] }));
        const to = await dropWord();
        const was = { state: "changed", reason: "schema_switched", since: to };
        expect(await mark(p)).toEqual(was);
        await update(t, { note: "o" });
        expect(await mark(p)).toEqual(was);
        await same();
      },
      T,
    );
    it(
      "every field declared is still there: taken back as before",
      async () => {
        const t = await target({ word: "a", note: "n" });
        const p = await insert("plans", {}, on(table, t, t.ver, { fields: ["note"] }));
        await update(t, { note: "o" });
        await dropWord();
        expect(await mark(p)).toMatchObject({ state: "changed" });
        await update(t, { note: "n" });
        expect(await mark(p)).toMatchObject({ state: "current" });
        await same();
      },
      T,
    );
  });

  describe("not changed all the same, as 0.7.2 and earlier leave one they compared by the fields still there", () => {
    const CURRENT = { state: "current", reason: null, since: null };
    /**
     * Those versions are imitated: the declaration is without the dropped field while they write.
     * Gives the plan, and the write that gave the value seen back.
     */
    const matchedByTheRest = async (before: (t: Written) => Promise<unknown> = async () => {}) => {
      const t = await insert("things", { word: "a", note: "n" }, STATE);
      const p = await insert(
        "plans",
        {},
        on("things", t, t.ver, { fields: ["word", "note"], valid_during: NOVEMBER }),
      );
      const memo = await before(t);
      await dropWord();
      expect(await mark(p)).toMatchObject({ state: "changed", reason: "schema_switched" });
      const [{ fields }] = await rows("SELECT fields FROM premise_decls WHERE op = $1", [p.op]);
      const about = (x: string) =>
        s.store.write(async (tx) => {
          await tx.query("UPDATE premise_decls SET fields = $2 WHERE op = $1", [p.op, x] as never);
        });
      await about(JSON.stringify([JSON.parse(fields)[1]]));
      await change("things", t, { note: "x" }, NOVEMBER);
      const back = await change("things", t, { note: "n" }, NOVEMBER);
      await about(fields);
      expect(await mark(p)).toEqual(CURRENT);
      return { t, p, back, memo: memo as Written };
    };

    it(
      "changed by a write while its days are deleted: still so once that is cancelled",
      async () => {
        const { t, p } = await matchedByTheRest();
        const d = await remove(p);
        const z = await change("things", t, { note: "z" }, NOVEMBER);
        const was = await mark(p);
        expect(was).toMatchObject({ state: "changed", since: z.op });
        await cancel(d);
        expect(await mark(p)).toEqual(was);
        await same();
      },
      T,
    );

    it(
      "changed by a later deletion: still so once an earlier one is cancelled",
      async () => {
        const { p, back, memo } = await matchedByTheRest((t) =>
          change("things", t, { memo: "m" }, NOVEMBER),
        );
        const d1 = await remove(memo);
        expect(await mark(p)).toEqual(CURRENT);
        const d2 = await remove(back);
        const was = { state: "changed", reason: "deleted", since: d2.seq };
        expect(await mark(p)).toEqual(was);
        await cancel(d1);
        expect(await mark(p)).toEqual(was);
        await same();
      },
      T,
    );

    it(
      "changed by nothing since: not changed by a cancellation either",
      async () => {
        const { p } = await matchedByTheRest();
        await cancel(await remove(p));
        expect(await mark(p)).toEqual(CURRENT);
        await same();
      },
      T,
    );
  });
});

// The write on other days cut the stretch of the word, and emptied nothing in November.
it(
  "seen empty: with a write of other days deleted, and a value there cleared, current again",
  async () => {
    const December = ["2026-12-01", "2027-01-01"] as const;
    const t = await insert("things", {}, { valid_from: "2026-10-01" });
    const word = (w: string, ver: string, days: readonly [string, string]) =>
      send({
        table: "things",
        ...t.on,
        ver,
        intent: "update",
        set: { word: w },
        valid_from: days[0],
        valid_to: days[1],
        acknowledge: ["overwrite"],
      });
    const a = await word("a", t.ver, ["2026-10-01", December[1]]);
    const b = await word("b", a.ver, December);
    await word("c", b.ver, December);
    await remove(a);
    const now: Any = await query(s.store, ctx(), { table: "things", ...t.on } as never);
    expect(now.rows[0].values.word).toBeNull();
    const p = await insert(
      "plans",
      {},
      on("things", t, now.rows[0].ver, { fields: ["word"], valid_during: NOVEMBER }),
    );
    await remove(b);
    const x = await change("things", t, { word: "d" }, NOVEMBER);
    expect(await mark(p)).toMatchObject({ state: "changed", since: x.op });
    await change("things", t, { word: null }, NOVEMBER);
    expect(await mark(p)).toMatchObject({ state: "current" });
    await same();
  },
  T,
);

// One operation, several events: the last gave a value, and what is seen empty without it rests on
// the revoke before it all the same.
it(
  "seen empty by a revoke whose request then gave a value, since deleted: with the revoke deleted, not compared",
  async () => {
    const t = await insert("things", { word: "a" }, { valid_from: "2026-10-01" });
    const op = (said: string, more: Any) => ({
      table: "things",
      ...t.on,
      ver: t.ver,
      valid_from: NOVEMBER[0],
      valid_to: NOVEMBER[1],
      acknowledge: ["overwrite"],
      evidence: [{ kind: "user_message", text: said }],
      ...more,
    });
    const r: Any = await write(s.store, ctx(), {
      sv: 1,
      ops: [
        op("not in November", { intent: "revoke" }),
        op("there, as u", { intent: "update", set: { title: "u" } }),
        op("with b", { intent: "update", set: { word: "b" } }),
      ],
    } as never);
    expect(r.pending ?? []).toEqual([]);
    const said = await rows(
      `SELECT s.source_id AS id FROM sources s JOIN log_events e ON e.seq = s.seq
       WHERE e.op = $1 ORDER BY s.seq`,
      [r.seq],
    );
    const [revoke, , gave] = said.map((x) => ({ ...t, op: r.seq, source: x.id }));
    await remove(gave as Written);
    const now: Any = await query(s.store, ctx(), { table: "things", ...t.on } as never);
    expect(now.rows[0].values.title).toBe("u");
    expect(now.rows[0].values.word).toBeNull();
    const p = await insert(
      "plans",
      {},
      on("things", t, now.rows[0].ver, { fields: ["word"], valid_during: NOVEMBER }),
    );
    const d = await remove(revoke as Written);
    expect(await mark(p)).toMatchObject({ state: "changed", since: d.seq });
    await change("things", t, { word: null }, NOVEMBER);
    expect(await mark(p)).toMatchObject({ state: "changed" });
    await same();
  },
  T,
);

// The word was given again after the revoke, twice, the second time beside another field: with both
// words deleted it is the revoke that leaves it empty, whatever the other field says.
it.each([
  ["the revoke deleted since: not compared", true, "changed"],
  ["the revoke still there: as it was seen", false, "current"],
])(
  "seen empty by a revoke, the words given after it deleted, one given beside another field; %s",
  async (_, taken, state) => {
    const t = await insert("things", { word: "a" }, { valid_from: "2026-10-01" });
    let ver = t.ver;
    const november = async (...ops: Any[]): Promise<Written[]> => {
      const r: Any = await write(s.store, ctx(), {
        sv: 1,
        ops: ops.map((x) => ({
          table: "things",
          ...t.on,
          ver,
          intent: "update",
          valid_from: NOVEMBER[0],
          valid_to: NOVEMBER[1],
          acknowledge: ["overwrite"],
          evidence: [{ kind: "user_message", text: `said ${++n}` }],
          ...x,
        })),
      } as never);
      expect(r.pending ?? []).toEqual([]);
      ver = r.ops.at(-1).ver;
      const said = await rows(
        `SELECT s.source_id AS id FROM sources s JOIN log_events e ON e.seq = s.seq
         WHERE e.op = $1 ORDER BY s.seq`,
        [r.seq],
      );
      return said.map((x) => ({ ...t, op: r.seq, source: x.id }));
    };
    const [revoke] = await november({ intent: "revoke" });
    await november({ set: { title: "t" } });
    const [b] = await november({ set: { word: "b" } });
    const [c] = await november({ set: { word: "c" } }, { set: { title: "u" } });
    const first = await remove(c as Written);
    const second = await remove(b as Written);
    const now: Any = await query(s.store, ctx(), { table: "things", ...t.on } as never);
    expect(now.rows[0].values).toMatchObject({ title: "u", word: null });
    const p = await insert(
      "plans",
      {},
      on("things", t, now.rows[0].ver, { fields: ["word"], valid_during: NOVEMBER }),
    );
    await cancel(second);
    await cancel(first);
    expect(await mark(p)).toMatchObject({ state: "changed" });
    if (taken) await remove(revoke as Written);
    await change("things", t, { word: null }, NOVEMBER);
    expect(await mark(p)).toMatchObject({ state });
    await same();
  },
  T,
);

// A deletion of an undo's source takes only its text: what it undid stays undone.
it(
  "seen empty by an undo whose value was deleted: with the undo's source deleted, as it was seen",
  async () => {
    const t = await insert("items");
    const a = await change("items", t, { word: "a" });
    const b = await change("items", t, { word: "b" });
    const undo = await send({ table: "items", ...t.on, ver: b.ver, revert: { undo: b.op } });
    await remove(a);
    const now: Any = await query(s.store, ctx(), { table: "items", ...t.on } as never);
    expect(now.rows[0].values.word).toBeNull();
    const p = await insert("plans", {}, on("items", t, now.rows[0].ver, { fields: ["word"] }));
    await remove(undo);
    const then: Any = await query(s.store, ctx(), { table: "items", ...t.on } as never);
    expect(then.rows[0].values.word).toBeNull();
    expect(await mark(p)).toMatchObject({ state: "current" });
    const x = await change("items", t, { word: "c" });
    expect(await mark(p)).toMatchObject({ state: "changed", since: x.op });
    await change("items", t, { word: null });
    expect(await mark(p)).toMatchObject({ state: "current" });
    await same();
  },
  T,
);

describe("marks after cancellations", () => {
  it(
    "a mark is never since a write that gave the row's existence and not the field declared: once a constant is filled in, such a write is refused",
    async () => {
      const t = await insert("things", {}, { valid_from: "2026-10-01", valid_to: NOVEMBER[0] });
      const days = ["2026-10-10", "2026-10-20"] as const;
      const alter = (set: Any, valid: readonly [string, string], ver: string) =>
        send({
          table: "things",
          ...t.on,
          ver,
          intent: "update",
          set,
          valid_from: valid[0],
          valid_to: valid[1],
        });
      // A change of the row before the switch: the constant is then a change of what was seen.
      const m = await alter({ note: "n" }, days, t.ver);
      const r: Any = await schemaDraft(s.store, ctx(), {
        document: {
          slot: "home",
          base_version: 1,
          timezone: "UTC",
          tables: tables().map((x) =>
            x.name === "things"
              ? {
                  ...x,
                  fields: x.fields.map((y) =>
                    y.name === "word" ? { ...y, required: true, backfill: { const: "k" } } : y,
                  ),
                }
              : x,
          ),
        },
      } as never);
      if (r.outcome === "pending")
        await resolve(s.store, ctx(), {
          id: r.item.id,
          decision: "confirm",
          item_ver: r.item.item_ver,
        } as never);
      // A mark can be since a write of another field only where a constant was filled in before it
      // (premises-under-deletion.prop.test.ts, "since a write of the other field"); the field is
      // required by then, so a write on days the row was not there has to give it.
      await expect(alter({ title: "u" }, NOVEMBER, m.ver)).rejects.toMatchObject({
        code: "validation_failed",
      });
      const x = await alter({ title: "u", word: "b" }, NOVEMBER, m.ver);
      const p = await insert(
        "plans",
        {},
        on("things", t, t.ver, {
          fields: ["word"],
          valid_during: ["2026-10-15", NOVEMBER[1]],
        }),
      );
      const was = await mark(p);
      expect(was).toMatchObject({ state: "changed", since: x.op });
      const d = await remove(p);
      expect(await mark(p)).toEqual(was);
      await cancel(d);
      expect(await mark(p)).toEqual(was);
      await same();
    },
    T,
  );

  it(
    "declared since a deletion was cancelled: its mark is since what still counts, and comes back",
    async () => {
      const t = await insert("items");
      const f = await change("items", t, { word: "a" });
      const g = await change("items", t, { note: "b" });
      const h = await change("items", t, { memo: "c" });
      const d1 = await remove(f);
      const d2 = await remove(g);
      await cancel(d1);
      const p = await insert(
        "plans",
        {},
        on("items", t, h.ver, { fields: ["word", "note", "memo"] }),
      );
      expect(await mark(p)).toEqual({ state: "changed", reason: "deleted", since: d2.seq });
      const d3 = await remove(h);
      expect(await mark(p)).toEqual({ state: "changed", reason: "deleted", since: d3.seq });
      await cancel(d3);
      expect(await mark(p)).toEqual({ state: "changed", reason: "deleted", since: d2.seq });
      await same();
    },
    T,
  );
  it(
    "an operation walked over whose values were erased since: the mark it has stays",
    async () => {
      const t = await insert("things", { word: "a" }, { valid_from: "2026-10-01" });
      const p = await insert(
        "plans",
        {},
        on("things", t, t.ver, { fields: ["word"], valid_during: NOVEMBER }),
      );
      const d1 = await remove(p);
      const x = await change("things", t, { note: "n" }, NOVEMBER);
      const y = await change("things", t, { word: "c" }, NOVEMBER);
      const dk = await remove(x);
      expect(await mark(p)).toMatchObject({ since: y.op });
      // Carried out ahead of the first one's time: its values are gone while that one is pending.
      const [due] = await rows("SELECT due_at::text AS at FROM deletions WHERE id = $1", [
        dk.deletion.id,
      ]);
      const dueAt = (at: string) =>
        s.store.write((tx) =>
          tx.query("UPDATE deletions SET due_at = $1 WHERE id = $2", [at, dk.deletion.id]),
        );
      await dueAt(instant());
      await executeDeletion(s.store, anchor, {
        tenant: TENANT,
        id: dk.deletion.id,
        now: instant(),
      } as never);
      await dueAt(due.at);
      await cancel(d1);
      expect(await mark(p)).toEqual({ state: "changed", reason: "retroactive", since: y.op });
      await same();
    },
    T,
  );
  it(
    "another declaration's days taken meanwhile: not walked back to for this one",
    async () => {
      const t = await insert("things", { word: "a" }, { valid_from: "2026-10-01" });
      const days = { fields: ["word"], valid_during: NOVEMBER };
      const other = await insert("plans", {}, on("things", t, t.ver, days));
      const p = await insert("plans", {}, on("things", t, t.ver, days));
      const d1 = await remove(other);
      const x = await change("things", t, { note: "n" }, NOVEMBER);
      const y = await change("things", t, { word: "c" }, NOVEMBER);
      const dk = await remove(x);
      clock += 20 * 3_600_000;
      const d2 = await remove(p);
      await cancel(d1);
      clock += 5 * 3_600_000;
      await executeDeletion(s.store, anchor, {
        tenant: TENANT,
        id: dk.deletion.id,
        now: instant(),
      } as never);
      await cancel(d2);
      expect(await mark(p)).toEqual({ state: "changed", reason: "retroactive", since: y.op });
      await same();
    },
    T,
  );

  describe.each(["the table", "the field"])("%s it is about dropped since", (what) => {
    /** The operation that switched. */
    const drop = async (): Promise<number> => {
      const [slot] = await rows("SELECT current_sv::int AS sv FROM slots");
      const r: Any = await schemaDraft(s.store, ctx(), {
        document: {
          slot: "home",
          base_version: slot.sv,
          timezone: "UTC",
          ...(what === "the table"
            ? { tables: tables([], "things"), drop_tables: ["things"] }
            : {
                tables: tables(["note", "memo"]).map((x) =>
                  x.name === "things" ? { ...x, drop_fields: ["word"] } : x,
                ),
              }),
        },
      } as never);
      if (r.outcome === "pending")
        await resolve(s.store, ctx(), {
          id: r.item.id,
          decision: "confirm",
          item_ver: r.item.item_ver,
        } as never);
      const [e] = await rows(
        "SELECT max(op)::int AS op FROM log_events WHERE type = 'schema.switched'",
      );
      return e.op;
    };
    const days = { fields: ["word"], valid_during: NOVEMBER };

    it(
      "its days taken and a write before the switch: which range that write changed is not told, the mark stays",
      async () => {
        const t = await insert("things", { word: "a" }, { valid_from: "2026-10-01" });
        const p = await insert("plans", {}, on("things", t, t.ver, days));
        const d = await remove(p);
        const x = await change("things", t, { word: "b" }, NOVEMBER);
        await drop();
        await cancel(d);
        expect(await mark(p)).toEqual({ state: "changed", reason: "retroactive", since: x.op });
        await same();
      },
      T,
    );
    it(
      "marked before the deletion that takes its days: the mark stays",
      async () => {
        const t = await insert("things", { word: "a" }, { valid_from: "2026-10-01" });
        const p = await insert("plans", {}, on("things", t, t.ver, days));
        const x = await change("things", t, { word: "b" }, NOVEMBER);
        const d = await remove(p);
        await drop();
        await cancel(d);
        expect(await mark(p)).toEqual({ state: "changed", reason: "retroactive", since: x.op });
        await same();
      },
      T,
    );
    it(
      "marked by the deletion alone: since the switch",
      async () => {
        const t = await insert("things", { word: "a" }, { valid_from: "2026-10-01" });
        const v = await change("things", t, { word: "b" }, ["2026-12-01", "2027-01-01"]);
        const p = await insert("plans", {}, on("things", t, v.ver, days));
        await change("things", t, { word: "c" }, ["2026-12-01", "2027-01-01"]);
        const d = await remove(p);
        expect(await mark(p)).toMatchObject({ since: d.seq });
        const to = await drop();
        await cancel(d);
        expect(await mark(p)).toEqual({ state: "changed", reason: "schema_switched", since: to });
        await same();
      },
      T,
    );
    it.each(["the value it took", "the value it brought back"])(
      "declared under a deletion cancelled since, on a version before it, with %s: the mark stays",
      async (which) => {
        const t = await insert("things", { word: "a" }, { valid_from: "2026-10-01" });
        const x = await change("things", t, { word: "b" }, NOVEMBER);
        const d1 = await remove(x);
        const seen = which === "the value it took" ? x.ver : t.ver;
        const p = await insert("plans", {}, on("things", t, seen, days));
        const d2 = await remove(p);
        await cancel(d1);
        await drop();
        const was = await mark(p);
        await cancel(d2);
        expect(await mark(p)).toEqual(was);
        await same();
      },
      T,
    );
    it(
      "marked by a write before the switch: a deletion of the row after it leaves the mark",
      async () => {
        const t = await insert("things", { word: "a" }, { valid_from: "2026-10-01" });
        const p = await insert("plans", {}, on("things", t, t.ver, days));
        const x = await change("things", t, { word: "b" }, NOVEMBER);
        const y = await change("things", t, { note: "n" }, NOVEMBER);
        await drop();
        const since = { state: "changed", reason: "retroactive", since: x.op };
        for (const w of [y, x]) {
          const d = await remove(w);
          expect(await mark(p)).toEqual(since);
          await cancel(d);
          expect(await mark(p)).toEqual(since);
        }
        await same();
      },
      T,
    );
    it(
      "marked by the deletion alone, and the row written before the switch: since the cancellation",
      async () => {
        const t = await insert("things", { word: "a" }, { valid_from: "2026-10-01" });
        const p = await insert("plans", {}, on("things", t, t.ver, days));
        const x = await change("things", t, { word: "b" }, ["2026-12-01", "2027-01-01"]);
        const d1 = await remove(p);
        expect(await mark(p)).toMatchObject({ since: d1.seq });
        await change("things", t, { note: "n" }, NOVEMBER);
        await drop();
        const c1 = await cancel(d1);
        expect(await mark(p)).toEqual({ state: "changed", reason: "deleted", since: c1 });
        await same();
        // Nothing later takes it off or moves it.
        for (const w of [x, p]) {
          const d = await remove(w);
          expect(await mark(p)).toEqual({ state: "changed", reason: "deleted", since: c1 });
          await cancel(d);
          expect(await mark(p)).toEqual({ state: "changed", reason: "deleted", since: c1 });
          await same();
        }
      },
      T,
    );
    if (what === "the field") {
      it(
        "one of two declared fields dropped, the write to the other that it is since deleted: the mark stays",
        async () => {
          const t = await insert("things", { word: "a", note: "n" }, { valid_from: "2026-10-01" });
          const both = { ...days, fields: ["word", "note"] };
          const p = await insert("plans", {}, on("things", t, t.ver, both));
          const x = await change("things", t, { note: "m" }, NOVEMBER);
          await drop();
          const since = { state: "changed", reason: "retroactive", since: x.op };
          const d = await remove(x);
          expect(await mark(p)).toEqual(since);
          await cancel(d);
          expect(await mark(p)).toEqual(since);
          await same();
        },
        T,
      );
      it(
        "one of two declared fields dropped, the other changed and put back: the mark stays",
        async () => {
          const t = await insert("things", { word: "a", note: "n" }, { valid_from: "2026-10-01" });
          const both = { ...days, fields: ["word", "note"] };
          const p = await insert("plans", {}, on("things", t, t.ver, both));
          const to = await drop();
          const since = { state: "changed", reason: "schema_switched", since: to };
          await change("things", t, { note: "m" }, NOVEMBER);
          await change("things", t, { note: "n" }, NOVEMBER);
          expect(await mark(p)).toEqual(since);
          await same();
        },
        T,
      );
    }
    // Dropping a field waits for the deletions on its table's rows; a table does not.
    if (what === "the field") return;
    it.each([false, true])(
      "the write its mark was since deleted, the value seen with it: %s; the mark is back",
      async (both) => {
        const t = await insert("things", { word: "z" }, { valid_from: "2026-10-01" });
        const saw = await change("things", t, { word: "a" }, NOVEMBER);
        const p = await insert("plans", {}, on("things", t, saw.ver, days));
        const x = await change("things", t, { word: "b" }, NOVEMBER);
        const d = await confirm(
          await previewDeletion(s.store, { sources: [x.source, ...(both ? [saw.source] : [])] }),
        );
        await drop();
        await cancel(d);
        expect(await mark(p)).toEqual({ state: "changed", reason: "retroactive", since: x.op });
        await same();
      },
      T,
    );
    it.each(["the later", "the earlier"])(
      "another deletion of the row between, %s one cancelled first: once both are, the mark is back",
      async (which) => {
        const t = await insert("things", { word: "z" }, { valid_from: "2026-10-01" });
        const saw = await change("things", t, { word: "a" }, NOVEMBER);
        const p = await insert("plans", {}, on("things", t, saw.ver, days));
        const x = await change("things", t, { word: "b" }, NOVEMBER);
        const d1 = await remove(x);
        const d2 = await remove(saw);
        const to = await drop();
        if (which === "the later") {
          await cancel(d2);
          expect(await mark(p)).toEqual({ state: "changed", reason: "schema_switched", since: to });
          await cancel(d1);
        } else {
          // What the mark would be without the earlier one alone cannot be told, the value being
          // dropped: it stays since the later one, which still counts.
          await cancel(d1);
          expect(await mark(p)).toEqual({ state: "changed", reason: "deleted", since: d2.seq });
          await same();
          await cancel(d2);
        }
        expect(await mark(p)).toEqual({ state: "changed", reason: "retroactive", since: x.op });
        await same();
      },
      T,
    );
  });
});

// Three deletions of one row pending, the one in the middle cancelled: a write an undo went back on,
// whose write-back another of them lists. The marks are those of the same history without it.
describe.each(["items", "things"])("on %s", (table) => {
  const scope = {
    fields: ["word"],
    ...(table === "things" ? { valid_during: NOVEMBER } : {}),
  };
  const edit = (t: Written, set: Any) =>
    change(table, t, set, table === "things" ? NOVEMBER : undefined);
  const first = () => insert(table, {}, table === "things" ? { valid_from: "2026-10-01" } : {});
  const now = async (t: Written) =>
    ((await query(s.store, ctx(), { table, ...t.on } as never)) as Any).rows[0].ver as string;

  // The word seen empty because of one deletion, which is then cancelled: whatever else changed the
  // row's other field in between is not what the word differs since.
  it.each(["deleted before", "deleted after", "left alone"])(
    "the deletion of the word cancelled, the memo %s the declaration: since the cancellation",
    async (memo) => {
      const t = await first();
      const word = await edit(t, { word: "b" });
      const other = await edit(t, { memo: "m" });
      const gone = await remove(word);
      const seen = await now(t);
      if (memo === "deleted before") await remove(other);
      const p = await insert("plans", {}, on(table, t, seen, scope));
      if (memo === "deleted after") await remove(other);
      expect(await mark(p)).toMatchObject({ state: "current" });
      const since = await cancel(gone);
      expect(await mark(p)).toEqual({ state: "changed", reason: "deleted", since });
      await same();
    },
    T,
  );

  // #2154, where the word's first write gave the memo as well: deleting it again changes the row,
  // not the word, once the other deletion is left out.
  it(
    "a deletion made again that takes the memo too, the other cancelled: since the cancellation",
    async () => {
      const t = await first();
      const c = await edit(t, { word: "c", memo: "m" });
      const b = await edit(t, { word: "b" });
      const d1 = await remove(b);
      const d2 = await remove(c);
      const seen = await now(t);
      await cancel(d2);
      await remove(c);
      const p = await insert("plans", {}, on(table, t, seen, scope));
      const since = await cancel(d1);
      expect(await mark(p)).toEqual({ state: "changed", reason: "deleted", since });
      await same();
    },
    T,
  );

  it.each([0, 1, 2, 3, 4, 5])(
    "three deletions, in order %i, the second cancelled",
    async (order) => {
      const told = async (it: boolean) => {
        const since = table === "things" ? { valid_from: "2026-10-01" } : {};
        const t = await insert(table, { word: "quince" }, since);
        const word = (w: string) =>
          change(
            table,
            t,
            { word: w },
            table === "things" ? ["2026-10-01", "2026-12-01"] : undefined,
          );
        const plans: [string, Written][] = [];
        const declare = async (name: string, ver: string) => {
          plans.push([
            name,
            await insert(
              "plans",
              {},
              on(table, t, ver, {
                fields: ["word"],
                ...(table === "things" ? { valid_during: NOVEMBER } : {}),
              }),
            ),
          ]);
        };
        const first = await word("a");
        await declare("saw a", first.ver);
        const between = await word("b");
        await declare("saw b", between.ver);
        const undone = await word("c");
        await declare("saw c", undone.ver);
        const undo = await send({ table, ...t.on, ver: undone.ver, revert: { undo: undone.op } });
        await declare("saw the undo", undo.ver);
        const ops: Record<number, string> = {};
        for (const [w, x] of Object.entries({ t, first, between, undone, undo })) ops[x.op] = w;
        const all = { first, between, undone } as Record<string, Written>;
        const names = [
          ["first", "undone", "between"],
          ["between", "undone", "first"],
          ["undone", "first", "between"],
          ["first", "between", "undone"],
          ["between", "first", "undone"],
          ["undone", "between", "first"],
        ][order] as string[];
        let gone: Any;
        for (const [i, name] of names.entries()) {
          if (i === 1 && !it) continue;
          const d = await remove(all[name] as Written);
          ops[d.seq] = `deletion of ${name}`;
          if (i === 1) gone = d;
        }
        if (it) ops[await cancel(gone)] = "the cancellation";
        await same();
        const now: Any = await query(s.store, ctx(), { table, ...t.on } as never);
        const out: Any = { word: now.rows[0].values.word };
        for (const [name, p] of plans) {
          const m = await mark(p);
          out[name] =
            `${m.state} ${m.reason} ${m.since === null ? null : (ops[m.since] ?? m.since)}`;
        }
        return out;
      };
      const withIt = await told(true);
      rmSync(dir, { recursive: true, force: true });
      await fresh();
      const without = await told(false);
      expect(withIt).toEqual(without);
    },
    T,
  );
});

// A word replaced by a request that has another op, and then revoked by another request. What is
// seen there rests on the revoke, and on the first request only where its other op emptied it too.
describe("a word seen empty, the request before the revoke having another op", () => {
  const request = async (t: Written, ver: string, ops: Any[]) => {
    const r: Any = await write(s.store, ctx(), {
      sv: 1,
      ops: ops.map((x) => ({
        table: "things",
        ...t.on,
        ver,
        intent: "update",
        valid_from: NOVEMBER[0],
        valid_to: NOVEMBER[1],
        acknowledge: ["overwrite"],
        evidence: [{ kind: "user_message", text: `said ${++n}` }],
        ...x,
      })),
    } as never);
    const said = await rows(
      "SELECT s.source_id AS id FROM sources s JOIN log_events e ON e.seq = s.seq WHERE e.op = $1 ORDER BY s.seq",
      [r.seq],
    );
    return {
      ver: r.ops.at(-1).ver as string,
      parts: said.map((x) => ({ ...t, op: r.seq, source: x.id }) as Written),
    };
  };
  const OTHER = {
    "no other op": [],
    "another field": [{ set: { title: "u" } }],
    "other days": [{ set: { word: "d" }, valid_from: "2026-12-01", valid_to: "2027-01-01" }],
  };
  /** The word declared on empty, the request before the revoke deleted in its word alone. */
  const declared = async (other: readonly Any[]) => {
    const t = await insert("things", { word: "a" }, { valid_from: "2026-10-01" });
    const c = await request(t, t.ver, [{ set: { word: "c" } }, ...other]);
    await request(t, c.ver, [{ intent: "revoke" }, { set: { title: "v" } }]);
    const now: Any = await query(s.store, ctx(), { table: "things", ...t.on } as never);
    const days = { fields: ["word"], valid_during: NOVEMBER };
    const p = await insert("plans", {}, on("things", t, now.rows[0].ver, days));
    await remove(c.parts[0] as Written);
    expect(await mark(p)).toMatchObject({ state: "current" });
    return { t, p };
  };
  it.each(Object.entries(OTHER))(
    "%s: written and cleared again, current again",
    async (_, other) => {
      const { t, p } = await declared(other);
      await change("things", t, { word: "x" }, NOVEMBER);
      expect(await mark(p)).toMatchObject({ state: "changed" });
      await change("things", t, { word: null }, NOVEMBER);
      expect(await mark(p)).toMatchObject({ state: "current" });
      await same();
    },
    T,
  );
  it.each(Object.entries(OTHER))(
    "%s: the days declared deleted, still current",
    async (_, other) => {
      const { p } = await declared(other);
      await remove(p);
      expect(await mark(p)).toMatchObject({ state: "current" });
      await same();
    },
    T,
  );
});
