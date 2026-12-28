// Deleting by source, and cancelling it, on rows a schema switch filled a constant `backfill` into
// (03-data-model/03-deletion.md «Other», the row for the constant `backfill`; 09-event-format.md
// §3.5, §5.5): a filled stretch goes whole with any source of one of its ends, and comes back with
// the cancellation. After a deletion is carried out neither its text nor a day only it stated is
// anywhere in the database, and each log replays from empty and imports to the same tables.
// Fictional values.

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
  pending,
  previewDeletion,
  query,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import {
  constantsNamedForTests,
  registerActors,
  valuesLeftBehind,
} from "@fluxvita/saveslot-kernel/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { endsMayBeUnnamed } from "../../test-backend/src/interval-ends-off.fixture.ts";
import { replaysAsLive } from "./testing/replays-as-live.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";
import { settleAgain } from "./testing/settle-again.fixture.ts";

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
const AMOUNT = text("amount", { required: true });
/** `owner` made required, filled where it has none. */
const FILLED = text("owner", { required: true, backfill: { const: "unset" } });
const budget = (fields: readonly Op[], kind: Kind = "state") => ({
  name: "budget",
  kind: "base",
  description: "a budget",
  time: TIME[kind],
  fields: [
    ...(kind === "event"
      ? [{ name: "on", type: "date", required: true, description: "the day" }]
      : []),
    ...fields,
  ],
});

/** Submits a draft and confirms it where it waits. */
async function draft(tables: readonly Op[], drop: readonly string[] = []) {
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
      decision: "confirm",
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
beforeAll(async () => {
  s = await openReusable("saveslot-delete-filled-");
  ra = await openReusable("saveslot-delete-filled-a-");
  rb = await openReusable("saveslot-delete-filled-b-");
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
  entity = "";
  ver = "";
  dir = mkdtempSync(join(tmpdir(), "saveslot-delete-filled-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await registerActors(s.store, [A, B]);
}, T);
afterEach(() => {
  constantsNamedForTests(false);
  rmSync(dir, { recursive: true, force: true });
});

/** The table's stretches or rows as they read now: `from..to amount owner`. */
const shown = async (): Promise<string[]> => {
  const t = (
    await rows<{ body: string }>(
      "SELECT body FROM log_content WHERE path = 'compiled' ORDER BY seq",
    )
  )
    .map((x) => JSON.parse(x.body).tables.find((y: Any) => y.name === "budget"))
    .filter((x) => x !== undefined)
    .at(-1);
  const col = (r: Any, name: string) => {
    const id = t.fields.find((f: Any) => f.name === name)?.id;
    const c = Object.keys(r).find((k) => k === `f_${id}` || k === id || k === `f_${id}_v`);
    return c === undefined ? "-" : String(r[c]);
  };
  const out = await rows<{ r: Any }>(`SELECT to_jsonb(x) AS r FROM "${t.physical.table}" x`);
  return out
    .map(({ r }) => (typeof r === "string" ? JSON.parse(r) : r))
    .filter((r) => r.revoked !== true)
    .map((r) =>
      [
        ...(r.valid_from === undefined ? [] : [`${r.valid_from}..${r.valid_to ?? ""}`]),
        col(r, "amount"),
        col(r, "owner"),
      ].join(" "),
    )
    .sort();
};
let entity = "";
let ver = "";
/** A write to the one entity, saying `words`; `seen`: the version mark it saw, the last by default. */
const say = async (words: string, op: Op, seen = ver, actor = USER): Promise<string> => {
  const r = await w(
    words,
    [{ table: "budget", ...(entity === "" ? {} : { entity, ver: seen }), intent: "update", ...op }],
    actor,
  );
  entity ||= r.ops[0].target.entity;
  if (r.ops[0].ver !== undefined) ver = r.ops[0].ver;
  return r.ops[0].ver;
};
const start = (words: string, from: string, set: Op) =>
  say(words, { intent: "insert", valid_from: from, set });
/** Takes the open conflict's candidate. */
const takeCandidate = async () => {
  const [o] = await rows("SELECT id FROM pending_items WHERE state = 'open' AND type = 'conflict'");
  const i: Any = await pending(s.store, ctx(), { id: o.id } as never);
  await resolve(s.store, ctx(), {
    id: o.id,
    item_ver: i.item_ver,
    decision: "take_candidate",
    candidate: 0,
  } as never);
};
const fills = () =>
  rows<{ path: string; body: string }>(
    "SELECT path, body FROM log_content WHERE path LIKE 'backfill/%' AND body IS NOT NULL ORDER BY seq, path",
  );
/** Deletes what `words` said; what it lists of the filled stretches. */
const drop = async (...words: string[]) => {
  const d = await confirm(await preview(...words), `dc_${++n}`);
  const [p] = await rows(
    "SELECT c.body FROM log_content c JOIN log_events e ON e.seq = c.seq WHERE e.type = 'deletion.confirmed' AND c.path = 'positions' ORDER BY c.seq DESC LIMIT 1",
  );
  return {
    id: d.deletion.id as string,
    fills: (JSON.parse(p.body) as { path: string }[]).filter((x) => x.path.startsWith("backfill/"))
      .length,
  };
};
/** Carries out or cancels, each checked to replay the same; carried out, `marks` are nowhere. */
const finish = async (how: "executed" | "cancelled", id: string, marks: readonly string[] = []) => {
  await same();
  await end(how, id);
  if (how === "executed") expect(await holding(marks)).toEqual([]);
  await same();
};
const HOW = ["executed", "cancelled"] as const;

describe.each(HOW)("a state table, the deletion %s", (how) => {
  it(
    "both ends stated by a candidate taken since: its two stretches go with it",
    async () => {
      await draft([budget([AMOUNT, text("owner")])]);
      const first = await start("we said keepone", "2026-01-01", { amount: "1", owner: "ann" });
      await say("we said keeptwo", {
        valid_from: "2026-03-01",
        valid_to: "open",
        set: { owner: null },
      });
      await say(
        "we said secretword",
        { valid_from: "2026-05-02", valid_to: "2026-07-03", set: { owner: "dora" } },
        first,
      );
      await takeCandidate();
      await draft([budget([AMOUNT, FILLED])]);
      const before = await shown();
      expect(before).toEqual([
        "2026-01-01..2026-03-01 1 ann",
        "2026-03-01..2026-05-02 1 unset",
        "2026-05-02..2026-07-03 1 dora",
        "2026-07-03.. 1 unset",
      ]);
      const d = await drop("secretword");
      expect(d.fills).toBe(2);
      expect(await shown()).toEqual(["2026-01-01..2026-03-01 1 ann", "2026-03-01.. 1 null"]);
      await finish(how, d.id, ["secretword", "dora", "2026-05-02", "2026-07-03"]);
      if (how === "cancelled") expect(await shown()).toEqual(before);
    },
    T,
  );

  it(
    "a stretch before one that stays: the other is as it was, its number as a replay gives it",
    async () => {
      await draft([budget([AMOUNT, text("owner")])]);
      await start("we said keepone", "2026-01-01", { amount: "1", owner: "ann" });
      await say("we said secretword", {
        valid_from: "2026-03-02",
        valid_to: "2026-04-03",
        set: { owner: null },
      });
      await say("we said keeptwo", {
        valid_from: "2026-06-01",
        valid_to: "2026-07-01",
        set: { owner: null },
      });
      await draft([budget([AMOUNT, FILLED])]);
      const before = await shown();
      const d = await drop("secretword");
      expect(d.fills).toBe(1);
      const after = [
        "2026-01-01..2026-06-01 1 ann",
        "2026-06-01..2026-07-01 1 unset",
        "2026-07-01.. 1 ann",
      ];
      expect(await shown()).toEqual(after);
      await finish(how, d.id, ["secretword", "2026-03-02", "2026-04-03"]);
      expect(await shown()).toEqual(how === "cancelled" ? before : after);
    },
    T,
  );

  it(
    "an end two requests state: the stretch goes with either, the amount stays",
    async () => {
      await draft([budget([AMOUNT, text("owner")])]);
      await start("we said secretword", "2026-10-01", { amount: "1" });
      await say("we said keepone", {
        valid_from: "2026-10-01",
        set: { amount: "1" },
        evidence_by_field: { amount: [0], valid: [0] },
      });
      await draft([budget([AMOUNT, FILLED])]);
      // The preview says a field was cleared, and gives the row as it comes out, an empty one left out.
      const { rows: seen } = (await preview("secretword")).preview;
      expect(seen.map((x: Any) => [x.result, x.after.spans])).toEqual([
        [
          "kept_fields_cleared",
          [{ valid_from: "2026-10-01", valid_to: null, values: { amount: "1" } }],
        ],
      ]);
      const d = await drop("secretword");
      expect(d.fills).toBe(1);
      expect(await shown()).toEqual(["2026-10-01.. 1 null"]);
      await finish(how, d.id, ["secretword"]);
      if (how === "cancelled") expect(await shown()).toEqual(["2026-10-01.. 1 unset"]);
    },
    T,
  );

  it(
    "a write that gave only another write its end: the stretch beginning with that one stays",
    async () => {
      await draft([budget([AMOUNT, text("owner")])]);
      await start("we said keepone", "2026-03-05", { amount: "1", owner: "ann" });
      await say("we said secretword", {
        valid_from: "2026-03-05",
        valid_to: "2026-03-09",
        set: { amount: "2" },
      });
      // To the next change, which both of them give.
      await say("we said keeptwo", {
        valid_from: "2026-03-01",
        valid_to: "next_change",
        set: { amount: "3" },
      });
      await draft([budget([AMOUNT, FILLED])]);
      const before = await shown();
      expect(before[0]).toBe("2026-03-01..2026-03-05 3 unset");
      const d = await drop("secretword");
      expect(d.fills).toBe(0);
      const after = await shown();
      expect(after).toEqual(["2026-03-01..2026-03-05 3 unset", "2026-03-05.. 1 ann"]);
      await finish(how, d.id, ["secretword", "2026-03-09"]);
      expect(await shown()).toEqual(how === "cancelled" ? before : after);
    },
    T,
  );

  it(
    "a source only restated: the stretch stays",
    async () => {
      await draft([budget([AMOUNT, text("owner")])]);
      await start("we said keepone", "2026-01-01", { amount: "1" });
      await say("we said secretword", { valid_from: "2026-08-02", set: { amount: "2" } });
      await draft([budget([AMOUNT, FILLED])]);
      const d = await drop("secretword");
      expect(d.fills).toBe(0);
      expect(await shown()).toEqual(["2026-01-01.. 1 unset"]);
      await finish(how, d.id, ["secretword", "2026-08-02"]);
    },
    T,
  );

  it(
    "a write after the switch taken back to the constant: its write-back goes with the day's source",
    async () => {
      await draft([budget([AMOUNT, text("owner")])]);
      await start("we said keepone", "2026-01-01", { amount: "1", owner: "ann" });
      await say("we said secretword", {
        valid_from: "2026-03-02",
        valid_to: "2026-04-03",
        set: { owner: null },
      });
      await draft([budget([AMOUNT, FILLED])]);
      const r = await w("we said keeptwo", [
        {
          table: "budget",
          entity,
          ver,
          intent: "update",
          valid_from: "2026-02-01",
          valid_to: "2026-06-01",
          acknowledge: ["overwrite"],
          set: { owner: "eve" },
        },
      ]);
      // Over the ends of the filled stretch: confirmed.
      await w("we said no", [{ table: "budget", entity, revert: { undo: r.seq } }]);
      const [o] = await rows("SELECT id FROM pending_items WHERE state = 'open'");
      const i: Any = await pending(s.store, ctx(), { id: o.id } as never);
      await resolve(s.store, ctx(), {
        id: o.id,
        item_ver: i.item_ver,
        decision: "confirm",
      } as never);
      const before = await shown();
      expect(before).toContain("2026-03-02..2026-04-03 1 unset");
      const d = await drop("secretword");
      expect(d.fills).toBe(1);
      expect(await shown()).toEqual(["2026-01-01.. 1 ann"]);
      await finish(how, d.id, ["secretword", "2026-03-02", "2026-04-03"]);
      if (how === "cancelled") expect(await shown()).toEqual(before);
    },
    T,
  );

  it(
    "a write that only awaited confirmation when the constant was filled: nothing shown changes",
    async () => {
      await draft([budget([AMOUNT, text("owner")])]);
      await start("we said keepone", "2026-02-10", { amount: "1" });
      // Over the day the entity began: of high impact.
      await say("we said secretword", {
        valid_from: "2026-01-03",
        valid_to: "2026-02-13",
        set: { amount: "2" },
      });
      await draft([budget([AMOUNT, FILLED])]);
      const before = await shown();
      expect(before).toEqual(["2026-02-10.. 1 unset"]);
      const d = await drop("secretword");
      expect(d.fills).toBe(0);
      expect(await shown()).toEqual(before);
      await finish(how, d.id, ["secretword", "2026-01-03", "2026-02-13"]);
      expect(await shown()).toEqual(before);
    },
    T,
  );

  it(
    "the write a filled stretch's value rested on deleted: what another field holds there shows on",
    async () => {
      await draft([budget([AMOUNT, text("owner"), text("note")])]);
      await start("we said secretword", "2026-01-01", { amount: "1" });
      await say("we said keepone", { valid_from: "2026-01-03", set: { note: "n" } });
      await say("we said keeptwo", {
        valid_from: "2026-01-05",
        valid_to: "2026-02-15",
        set: { amount: "2", owner: "ann" },
      });
      await draft([budget([AMOUNT, FILLED, text("note")])]);
      const before = await shown();
      const d = await drop("secretword");
      expect(d.fills).toBe(1);
      const after = await shown();
      // From 02-15 the amount is empty, and the constant's stretch and the note stay.
      expect(after).toEqual(["2026-01-05..2026-02-15 2 ann", "2026-02-15.. null unset"]);
      await finish(how, d.id, ["secretword", "2026-01-01"]);
      expect(await shown()).toEqual(how === "cancelled" ? before : after);
    },
    T,
  );

  it(
    "filled by two switches: a day one source stated goes from both",
    async () => {
      await draft([budget([AMOUNT, text("owner"), text("note")])]);
      await start("we said keepone", "2026-01-01", { amount: "1", owner: "ann", note: "n" });
      await say("we said secretword", {
        valid_from: "2026-03-02",
        valid_to: "2026-04-03",
        set: { owner: null, note: null },
      });
      await draft([budget([AMOUNT, FILLED, text("note")])]);
      const owner = text("owner", { required: true });
      const note = text("note", { required: true, backfill: { const: "none" } });
      await draft([budget([AMOUNT, owner, note])]);
      const before = await shown();
      expect(before).toContain("2026-03-02..2026-04-03 1 unset");
      expect(await fills()).toHaveLength(2);
      const d = await drop("secretword");
      expect(d.fills).toBe(2);
      expect(await shown()).toEqual(["2026-01-01.. 1 ann"]);
      await finish(how, d.id, ["secretword", "2026-03-02", "2026-04-03"]);
      if (how === "cancelled") expect(await shown()).toEqual(before);
    },
    T,
  );
});

describe.each(HOW)("an entity left with a value by the constant alone, the deletion %s", (how) => {
  it(
    "its days are named by who stated the stretch",
    async () => {
      await draft([budget([AMOUNT, text("owner")])]);
      await start("we said secretword", "2026-01-02", { amount: "1", owner: "ann" });
      await say("we said keepone", { valid_from: "2026-03-01", set: { owner: null } });
      await draft([budget([AMOUNT, FILLED])]);
      const before = await shown();
      const d = await drop("secretword");
      expect(d.fills).toBe(0);
      expect(await shown()).toEqual(["2026-03-01.. null unset"]);
      const [gaps] = await rows<{ body: string }>(
        "SELECT body FROM log_content WHERE path = 'results/0/existence'",
      );
      expect(JSON.parse(gaps?.body as string).deps).not.toEqual([]);
      await finish(how, d.id, ["secretword", "2026-01-02"]);
      if (how === "cancelled") expect(await shown()).toEqual(before);
    },
    T,
  );
});

it(
  "a constant over a write undone after the switch: refused, naming the write to delete as well",
  async () => {
    await draft([budget([AMOUNT, text("owner")])]);
    await start("we said one", "2026-01-02", { amount: "a1", owner: "o1" });
    await say("we said five", { valid_from: "2026-05-06", set: { owner: "o5" } });
    await say("we said two", { valid_from: "2026-03-04", set: { owner: null } });
    const undone = Number((await rows("SELECT max(op) AS op FROM log_events"))[0].op);
    await draft([budget([AMOUNT, FILLED])]);
    await w("we said back", [{ table: "budget", entity, revert: { undo: undone } }]);
    // The words of the undo with it do not help: what it took back is still there.
    for (const words of [["said five"], ["said five", "said back"]]) {
      const e: Any = await preview(...words).then(
        () => undefined,
        (x: unknown) => x,
      );
      expect(e?.detail).toMatchObject({ kind: "item_numbered_anew", undone });
      expect(e.message).toContain(
        `Deleting every source of operation ${undone} together with these`,
      );
    }
    await confirm(await preview("said five", "said two"));
    expect(await shown()).toEqual(["2026-01-02.. a1 o1"]);
  },
  T,
);

// Not followed to the candidate that stated them, its ends would have no source, and any deletion
// touching the row would take the stretch.
it(
  "ends stated by a candidate taken since: a deletion of another word on the row leaves the stretch",
  async () => {
    const fields = (owner: Op) => [budget([AMOUNT, owner, text("note")])];
    await draft(fields(text("owner")));
    const first = await start("we said keepone", "2026-01-01", { amount: "1", owner: "ann" });
    await say("we said keeptwo", {
      valid_from: "2026-03-01",
      valid_to: "open",
      set: { owner: null },
    });
    await say(
      "we said keepthree",
      { valid_from: "2026-05-02", valid_to: "2026-07-03", set: { owner: "dora" } },
      first,
    );
    await takeCandidate();
    await say("we said otherword", {
      valid_from: "2026-05-20",
      valid_to: "2026-06-20",
      set: { note: "marmalade" },
    });
    await draft(fields(FILLED));
    const before = (await shown()).filter((x) => x.includes("unset"));
    expect(before).toHaveLength(2);
    const d = await drop("otherword");
    expect(d.fills).toBe(0);
    expect((await shown()).filter((x) => x.includes("unset"))).toEqual(before);
    await finish("executed", d.id, ["otherword", "marmalade", "2026-05-20", "2026-06-20"]);
  },
  T,
);

// It says no end itself: it stopped where the earlier one ends, and so gives that day too.
it(
  "a write that only stopped at the day a stretch begins: the stretch goes with it",
  async () => {
    await draft([budget([AMOUNT, text("owner")])]);
    await start("we said keepone", "2026-01-01", { amount: "1" });
    await say("we said keeptwo", {
      valid_from: "2026-01-03",
      valid_to: "2026-02-13",
      set: { owner: "ann" },
    });
    await say("we said secretword", { valid_from: "2026-01-05", set: { owner: "dora" } });
    await draft([budget([AMOUNT, FILLED])]);
    expect(await shown()).toEqual([
      "2026-01-01..2026-01-03 1 unset",
      "2026-01-03..2026-01-05 1 ann",
      "2026-01-05..2026-02-13 1 dora",
      "2026-02-13.. 1 unset",
    ]);
    const d = await drop("secretword");
    expect(d.fills).toBe(1);
    expect(await shown()).toEqual([
      "2026-01-01..2026-01-03 1 unset",
      "2026-01-03..2026-02-13 1 ann",
      "2026-02-13.. 1 null",
    ]);
    await finish("executed", d.id, ["secretword", "dora", "2026-01-05"]);
  },
  T,
);

it(
  "two deletions on such a row: cancelling the first says which to cancel before it",
  async () => {
    await draft([budget([AMOUNT, text("owner")])]);
    await start("we said one", "2026-01-02", { amount: "a1", owner: "o1" });
    await say("we said five", { valid_from: "2026-05-06", set: { owner: "o5" } });
    await say("we said two", { valid_from: "2026-03-04", set: { owner: null } });
    const undone = Number((await rows("SELECT max(op) AS op FROM log_events"))[0].op);
    await draft([budget([AMOUNT, FILLED])]);
    await w("we said back", [{ table: "budget", entity, revert: { undo: undone } }]);
    const before = await shown();
    const one = await drop("said two");
    const two = await drop("said five");
    const e: Any = await end("cancelled", one.id).then(
      () => undefined,
      (x: unknown) => x,
    );
    expect(e?.detail).toMatchObject({ kind: "item_numbered_anew", deletions: [two.id] });
    expect(e.message).toContain(two.id);
    await end("cancelled", two.id);
    await end("cancelled", one.id);
    expect(await shown()).toEqual(before);
    await same();
  },
  T,
);

describe.each(HOW)("a filled stretch beginning where a write undone began, %s", (how) => {
  it.each([
    ["we said two", 1],
    ["we said three", 2],
  ] as const)(
    "%s deleted: the stretches it ends go with it",
    async (words, fills) => {
      await draft([budget([AMOUNT, text("owner")])]);
      await start("we said one", "2026-01-02", { amount: "a1" });
      await say("we said two", {
        valid_from: "2026-03-04",
        valid_to: "2026-04-05",
        set: { owner: "o2" },
      });
      const [two] = await rows("SELECT max(op) AS op FROM log_events");
      // Gives no end: it stops where "two" begins.
      await say("we said three", { valid_from: "2026-02-03", set: { owner: "o3" } });
      await w("we said back", [{ table: "budget", entity, revert: { undo: Number(two.op) } }]);
      const [o] = await rows("SELECT id FROM pending_items WHERE state = 'open'");
      const i: Any = await pending(s.store, ctx(), { id: o.id } as never);
      await resolve(s.store, ctx(), {
        id: o.id,
        item_ver: i.item_ver,
        decision: "confirm",
      } as never);
      await draft([budget([AMOUNT, FILLED])]);
      expect(await shown()).toEqual([
        "2026-01-02..2026-02-03 a1 unset",
        "2026-02-03..2026-03-04 a1 o3",
        "2026-03-04.. a1 unset",
      ]);
      const d = await drop(words);
      expect(d.fills).toBe(fills);
      await finish(how, d.id, words === "we said two" ? ["2026-03-04"] : ["2026-02-03"]);
    },
    T,
  );
});

// With the stale write gone the replay reaches the switch with the entity still revoked, and the
// constant closes the revoke's own cell, on `existence`, where the live tables had none.
describe.each(["take_previous", "keep_effective"])(
  "a revoke undone after a stale write, %s",
  (decision) => {
    it.each([true, false])(
      "the write deleted: the log replays, a second write before it %s",
      async (second) => {
        await draft([budget([AMOUNT, text("owner"), text("note")])]);
        const one = await start("we said one", "2026-01-02", { amount: "a1" });
        const seen = second
          ? await say("we said two", {
              valid_from: "2026-05-02",
              valid_to: "open",
              set: { amount: "a2" },
            })
          : one;
        const revoke = await w("we said gone", [
          { table: "budget", entity, ver, intent: "revoke" },
        ]);
        await say(
          "we said stale",
          { valid_from: "2026-07-07", valid_to: "2026-08-08", set: { note: "n4", amount: "a4" } },
          seen,
        );
        const settle = async (type: string, how: string) => {
          const open = await rows(
            "SELECT id FROM pending_items WHERE state = 'open' AND type = $1",
            [type],
          );
          for (const { id } of open) {
            const i: Any = await pending(s.store, ctx(), { id } as never);
            await resolve(s.store, ctx(), { id, item_ver: i.item_ver, decision: how } as never);
          }
          return open.length;
        };
        expect(await settle("conflict", decision)).toBeGreaterThan(0);
        await w("we said back", [{ table: "budget", entity, revert: { undo: revoke.seq } }]);
        await settle("awaiting_confirmation", "confirm");
        await draft([budget([AMOUNT, FILLED, text("note")])]);
        const before = await shown();
        expect(before.join()).toContain("unset");
        const d = await drop("said stale");
        await finish("executed", d.id, ["said stale", "2026-07-07", "2026-08-08"]);
      },
      T,
    );
  },
);

describe("a filled stretch alone, cut by a later write of the field", () => {
  /** The amount after 03-04 deleted, and with it the days "three" gave an owner only. */
  const cut = async () => {
    await draft([budget([AMOUNT, text("owner")])]);
    await start("we said one", "2026-01-02", { amount: "a1" });
    await say("we said two", {
      valid_from: "2026-02-03",
      valid_to: "2026-03-04",
      set: { amount: "a2", owner: "o2" },
    });
    await draft([budget([AMOUNT, FILLED])]);
    await say("we said three", {
      valid_from: "2026-05-06",
      valid_to: "2026-06-07",
      set: { owner: "o3" },
    });
    const one = await drop("we said one");
    expect(one.fills).toBe(1);
    expect(await shown()).toEqual([
      "2026-02-03..2026-03-04 a2 o2",
      "2026-03-04..2026-05-06 null unset",
      "2026-06-07.. null unset",
    ]);
    await same();
    return one;
  };

  it.each(HOW)(
    "its end is named by that write, and goes with it, %s",
    async (how) => {
      const one = await cut();
      const three = await drop("we said three");
      expect(three.fills).toBe(0);
      await finish(how, three.id, ["2026-05-06", "2026-06-07"]);
      await finish(how, one.id, ["2026-01-02"]);
    },
    T,
  );

  it(
    "a write that gives no end stops there and names that write",
    async () => {
      const one = await cut();
      const [stated] = await rows(
        "SELECT max(seq) AS seq FROM log_events WHERE type = 'write.base'",
      );
      const there: Any = await query(s.store, ctx(), {
        table: "budget",
        valid_at: "2026-04-05",
      } as never);
      await say(
        "we said four",
        { valid_from: "2026-04-05", set: { amount: "a4" } },
        there.rows[0].ver,
      );
      expect(await shown()).toContain("2026-04-05..2026-05-06 a4 unset");
      const [span] = await rows<{ body: string }>(
        "SELECT body FROM log_content WHERE path LIKE 'span/%' ORDER BY seq DESC LIMIT 1",
      );
      expect(JSON.parse(span?.body as string).deps.map((x: Any) => x.event)).toEqual([
        Number(stated.seq),
      ]);
      await finish("executed", one.id, ["2026-01-02"]);
    },
    T,
  );
});

describe("a state table, two deletions", () => {
  it.each([
    ["secretword", "otherword"],
    ["otherword", "secretword"],
  ])(
    "a stretch both list comes back with the last cancelled (%s first)",
    async (one, two) => {
      await draft([budget([AMOUNT, text("owner")])]);
      await start("we said keepone", "2026-01-01", { amount: "1", owner: "ann" });
      await say("we said secretword", {
        valid_from: "2026-03-02",
        valid_to: "2026-06-01",
        set: { owner: null },
      });
      await say("we said otherword", {
        valid_from: "2026-04-03",
        valid_to: "2026-06-01",
        set: { owner: "bob" },
      });
      await draft([budget([AMOUNT, FILLED])]);
      const before = await shown();
      expect(before).toContain("2026-03-02..2026-04-03 1 unset");
      const a = await drop(one);
      const b = await drop(two);
      expect([a.fills, b.fills]).toEqual([1, 1]);
      expect(await shown()).toEqual(["2026-01-01.. 1 ann"]);
      await finish("cancelled", b.id);
      expect((await shown()).join()).not.toContain("unset");
      await finish("cancelled", a.id);
      expect(await shown()).toEqual(before);
    },
    T,
  );
});

it.each(["none", "event", "state"] as const)(
  "a revoke undone, a constant filled, and the undo undone: revoked again, kind %s",
  async (kind) => {
    await draft([budget([AMOUNT, text("owner")], kind)]);
    const r = await w("we said one", [
      {
        table: "budget",
        intent: "insert",
        ...(kind === "state" ? { valid_from: "2026-01-02" } : {}),
        set: { amount: "1", ...(kind === "event" ? { on: "2026-04-05" } : {}) },
      },
    ]);
    const t = r.ops[0].target;
    const on = { table: "budget", ...(kind === "state" ? { entity: t.entity } : { row: t.row }) };
    const gone = await w("we said two", [
      {
        ...on,
        intent: "revoke",
        ver: r.ops[0].ver,
        ...(kind === "state" ? { valid_from: "2026-01-02" } : {}),
      },
    ]);
    expect(await shown()).toEqual([]);
    const back = await w("we said three", [{ ...on, revert: { undo: gone.seq } }]);
    await draft([budget([AMOUNT, FILLED], kind)]);
    expect(await shown()).toHaveLength(1);
    await w("we said four", [{ ...on, revert: { undo: back.seq } }]);
    if (kind === "state") {
      // It takes the days' values away again: confirmed.
      const [o] = await rows("SELECT id FROM pending_items WHERE state = 'open'");
      const i: Any = await pending(s.store, ctx(), { id: o.id } as never);
      await resolve(s.store, ctx(), {
        id: o.id,
        item_ver: i.item_ver,
        decision: "confirm",
      } as never);
    }
    expect(await shown()).toEqual([]);
    await same();
  },
  T,
);

// An earlier deletion makes a write-back take the value of another write, and gives it in blocks of
// its own (09-event-format §3.5, §5.9); the same row holds a constant, filled in before the undo or
// after it, and on a state table the write whose value was taken gives the constant its days.
describe.each(["none", "event", "state"] as const)(
  "a table of kind %s, an earlier deletion",
  (kind) => {
    for (const switched of ["before the undo", "after the undo"] as const)
      it.each(["pending", "cancelled", "both cancelled"] as const)(
        `gave a value deleted later, the constant filled in ${switched}: %s`,
        async (first) => {
          const state = kind === "state";
          let target: Op = {};
          let seen: string | undefined;
          const put = async (words: string, op: Op) => {
            const r = await w(words, [
              { table: "budget", ...target, ...(seen === undefined ? {} : { ver: seen }), ...op },
            ]);
            const t = r.ops[0].target;
            target = t.entity === undefined ? { row: t.row } : { entity: t.entity };
            seen = r.ops[0].ver ?? seen;
            return r.seq as number;
          };
          const days = (from: string, to?: string) =>
            state ? { valid_from: from, ...(to === undefined ? {} : { valid_to: to }) } : {};
          await draft([budget([AMOUNT, text("owner")], kind)]);
          await put("we said keepone", {
            intent: "insert",
            ...days("2026-01-01"),
            set: { amount: "keep", ...(kind === "event" ? { on: "2026-01-01" } : {}) },
          });
          await put("we said quince", {
            intent: "update",
            ...days("2026-02-03", "2026-08-09"),
            set: { amount: "quince", ...(state ? { owner: "ann" } : {}) },
          });
          await put("we said medlar", {
            intent: "update",
            ...days("2026-02-03", "2026-08-09"),
            set: { amount: "medlar" },
          });
          const fill = () => draft([budget([AMOUNT, FILLED], kind)]);
          if (switched === "before the undo") await fill();
          const plain = await put("we said plain", {
            intent: "update",
            ...days("2026-04-05", "2026-05-06"),
            set: { amount: "plain" },
          });
          await put("we said back", { revert: { undo: plain } });
          if (switched === "after the undo") await fill();
          expect((await shown()).filter((x) => x.includes("medlar"))).not.toEqual([]);

          const one = await drop("said medlar");
          const between = await shown();
          expect(between.filter((x) => x.includes("quince"))).not.toEqual([]);
          await same();
          if (first !== "pending") await end("cancelled", one.id);
          const before = await shown();
          const two = await drop("said quince");
          expect(two.fills).toBe(state ? 2 : 0);
          expect((await shown()).filter((x) => x.includes("quince"))).toEqual([]);
          await same();
          if (first === "both cancelled") {
            await end("cancelled", two.id);
            expect(await shown()).toEqual(before);
            await same();
            return;
          }
          if (first === "pending") await end("executed", one.id);
          await end("executed", two.id);
          expect(
            // Where medlar is kept, it states the days of quince as well.
            await holding(
              first === "pending" ? ["quince", "medlar", "2026-02-03", "2026-08-09"] : ["quince"],
            ),
          ).toEqual([]);
          await same();
        },
        T,
      );
  },
);

describe.each(["none", "event"] as const)("a table of kind %s", (kind) => {
  it.each(HOW)(
    "a filled row: the constant stays with the row, the deletion %s",
    async (how) => {
      await draft([budget([AMOUNT, text("owner"), text("note")], kind)]);
      const r = await w("we said keepone", [
        {
          table: "budget",
          intent: "insert",
          set: { amount: "1", ...(kind === "event" ? { on: "2026-04-05" } : {}) },
        },
      ]);
      const t = r.ops[0].target;
      await w("we said secretword", [
        {
          table: "budget",
          intent: "correct",
          row: t.row,
          ver: r.ops[0].ver,
          set: { amount: "777", note: "marmalade" },
        },
      ]);
      await draft([budget([AMOUNT, FILLED, text("note")], kind)]);
      expect(await shown()).toEqual(["777 unset"]);
      const d = await drop("secretword");
      expect(await shown()).toEqual(["1 unset"]);
      await finish(how, d.id, ["secretword", "marmalade"]);
      expect(await shown()).toEqual([how === "executed" ? "1 unset" : "777 unset"]);
    },
    T,
  );

  it.each(HOW)(
    "every source of a filled row: no row, the deletion %s",
    async (how) => {
      await draft([budget([AMOUNT, text("owner")], kind)]);
      await w("we said secretword", [
        {
          table: "budget",
          intent: "insert",
          set: { amount: "777", ...(kind === "event" ? { on: "2026-04-05" } : {}) },
        },
      ]);
      await draft([budget([AMOUNT, FILLED], kind)]);
      const d = await drop("secretword");
      expect(await shown()).toEqual([]);
      await finish(how, d.id, ["secretword"]);
      expect(await shown()).toEqual(how === "executed" ? [] : ["777 unset"]);
    },
    T,
  );
});

describe.each(HOW)("two people, the deletion %s", (how) => {
  it(
    "a stretch on the days one stated, the entity changed by the other: the other's values stay",
    async () => {
      await draft([budget([AMOUNT, text("owner")])]);
      await say(
        "we said annword",
        { intent: "insert", valid_from: "2026-01-02", set: { amount: "plum" } },
        "",
        A,
      );
      await say("we said benword", { valid_from: "2026-03-01", set: { amount: "fig" } }, ver, B);
      await draft([budget([AMOUNT, FILLED])]);
      const before = await shown();
      expect(before).toEqual(["2026-01-02..2026-03-01 plum unset", "2026-03-01.. fig unset"]);
      const d = await drop("annword");
      expect(d.fills).toBe(1);
      expect(await shown()).toEqual(["2026-03-01.. fig null"]);
      await finish(how, d.id, ["annword", "plum", "2026-01-02"]);
      expect(await holding(["benword"])).not.toEqual([]);
      if (how === "cancelled") expect(await shown()).toEqual(before);
    },
    T,
  );

  it.each(["none", "event", "state"] as const)(
    "a filled row the other wrote on one's words goes with them, the other's own stays: kind %s",
    async (kind) => {
      const added = (amount: string, day: string) => ({
        table: "budget",
        intent: "insert",
        ...(kind === "state" ? { valid_from: day } : {}),
        set: { amount, ...(kind === "event" ? { on: day } : {}) },
      });
      await draft([budget([AMOUNT, text("owner")], kind)]);
      await w("we said annword", [added("plum", "2026-01-02")], A);
      await w("", [added("pear", "2026-01-02")], B, [
        { kind: "source_ref", id: await source("annword") },
      ]);
      await w("we said benword", [added("fig", "2026-05-06")], B);
      await draft([budget([AMOUNT, FILLED], kind)]);
      const before = await shown();
      expect(before).toHaveLength(3);
      const d = await drop("annword");
      const own = kind === "state" ? ["2026-05-06.. fig unset"] : ["fig unset"];
      expect(await shown()).toEqual(own);
      await finish(how, d.id, [
        "annword",
        "plum",
        "pear",
        ...(kind === "none" ? [] : ["2026-01-02"]),
      ]);
      expect(await shown()).toEqual(how === "cancelled" ? before : own);
    },
    T,
  );
});

// A write whose interval nobody gave an end to ends where the constant does: the day is that of the
// constant's own source, which the write names in the constant's place (09-event-format §3.5).
// Releases before 0.7.0 named the constant; a deletion follows those too.
type Later = readonly [what: string, op: Op, stale: boolean];
const LATER: readonly Later[] = [
  ["a write", { valid_from: "2026-01-09", set: { owner: "dora" } }, false],
  [
    "a write that had not seen the last",
    { valid_from: "2026-01-09", set: { owner: "dora" } },
    true,
  ],
  ["a write of two fields", { valid_from: "2026-01-09", set: { note: "n", owner: "dora" } }, true],
  ["a correction", { intent: "correct", valid_from: "2026-01-09", set: { owner: "dora" } }, false],
  ["a revoke", { intent: "revoke", valid_from: "2026-01-09" }, false],
  ["a revoke that had not seen the last", { intent: "revoke", valid_from: "2026-01-09" }, true],
];
/** A filled stretch on each side of days a request stated for the field, undone after the switch. */
const undoneSince = async (): Promise<string> => {
  await draft([budget([AMOUNT, text("owner"), text("note")])]);
  const first = await start("we said keepone", "2026-01-01", { amount: "1" });
  await say("we said secretword", {
    valid_from: "2026-01-03",
    valid_to: "2026-03-03",
    set: { owner: "ann" },
  });
  const [{ op: undone }] = await rows("SELECT max(op) AS op FROM log_events");
  await draft([budget([AMOUNT, FILLED, text("note")])]);
  expect(await fills()).toHaveLength(2);
  const back = await w("we said back", [
    { table: "budget", entity, revert: { undo: Number(undone) } },
  ]);
  ver = back.ops[0].ver ?? ver;
  return first;
};
describe.each(HOW)("a later request ending where a filled stretch does, the deletion %s", (how) => {
  it.each(LATER.flatMap((x) => [true, false].map((old) => [x[0], old, x] as const)))(
    "%s, the constant named itself: %s",
    async (_, old, [, op, stale]) => {
      const first = await undoneSince();
      if (old) {
        constantsNamedForTests(true);
        endsMayBeUnnamed("blocks as releases before 0.7.0 wrote them, naming the constant");
      }
      await say("we said keeptwo", op, stale ? first : ver);
      constantsNamedForTests(false);
      const named = await rows(
        "SELECT 1 FROM block_deps d JOIN log_content c ON c.path LIKE 'backfill/%' AND c.seq = d.dep_event WHERE d.path LIKE 'span/%'",
      );
      expect(named.length > 0).toBe(old);
      const before = await shown();
      const d = await drop("secretword");
      expect(d.fills).toBe(2);
      await finish(how, d.id, ["secretword", "2026-01-03", "2026-03-03"]);
      if (how === "cancelled") expect(await shown()).toEqual(before);
    },
    T,
  );
});

it(
  "a premise's days end where a filled stretch does: they name the constant's source",
  async () => {
    const first = await undoneSince();
    const other = await w("we said other", [
      {
        table: "budget",
        intent: "insert",
        valid_from: "2026-01-01",
        set: { amount: "2", owner: "eve" },
      },
    ]);
    const { target, ver: seen } = other.ops[0];
    await say(
      "we said keeptwo",
      {
        valid_from: "2026-01-09",
        set: { owner: "dora" },
        premises: [{ table: "budget", entity: target.entity, ver: seen }],
      },
      first,
    );
    const [p] = await rows("SELECT body FROM log_content WHERE path = 'ops/0/premise_valid/0'");
    const { during, deps } = JSON.parse(p.body);
    expect(during).toEqual({ from: "2026-01-09", to: "2026-03-03" });
    const [said] = await rows(
      `SELECT b.seq FROM log_content c JOIN log_events e ON e.seq = c.seq
       JOIN log_events b ON b.op = e.op AND b.type = 'write.base'
       WHERE c.path = 'text' AND c.body LIKE '%secretword%'`,
    );
    expect(deps).toEqual([{ event: Number(said.seq), field: expect.any(String), k: 0 }]);
  },
  T,
);

it.each([true, false])(
  "another request deleted: such a write is not given again, the constant named itself: %s",
  async (old) => {
    const first = await undoneSince();
    await say("we said thirdword", { valid_from: "2026-05-05", set: { note: "n" } });
    if (old) {
      constantsNamedForTests(true);
      endsMayBeUnnamed("blocks as releases before 0.7.0 wrote them, naming the constant");
    }
    await say("we said keeptwo", { valid_from: "2026-01-09", set: { owner: "dora" } }, first);
    constantsNamedForTests(false);
    const d = await drop("thirdword");
    expect(d.fills).toBe(0);
    expect(await rows("SELECT path FROM log_content WHERE path LIKE 'restated/%'")).toEqual([]);
    await finish("executed", d.id, ["thirdword"]);
  },
  T,
);

// The constant is an item's value again by an undo, a deletion cancelled since restated it, and a
// `values.resettled` copied that block (09-event-format.md §5.14): a later deletion goes on from it.
describe.each(["none", "event", "state"] as const)(
  "a constant an undo gave back, settled again since, time %s",
  (kind) => {
    const state = kind === "state";
    const during = (from: string, to?: string) =>
      state ? { valid_from: from, ...(to === undefined ? {} : { valid_to: to }) } : {};
    const before = state
      ? ["2026-01-05..2026-03-10 quince unset", "2026-03-10.. quince anna"]
      : ["medlar unset"];
    const withoutTwo = state ? ["2026-01-05.. quince null"] : ["quince unset"];
    const TWO = "we said two";
    const THREE = "we said three";
    describe.each(HOW)("the deletion %s", (how) => {
      it.each([
        // On a state table the other request states the day too: it stays while that one does.
        { words: [TWO], after: withoutTwo, copied: state, marks: [state ? "anna" : "medlar"] },
        { words: [THREE], after: before, copied: true, marks: ["bob"] },
        {
          words: [TWO, THREE],
          after: withoutTwo,
          copied: true,
          marks: ["bob", ...(state ? ["anna", "2026-03-10"] : ["medlar"])],
        },
      ])(
        "$words",
        async ({ words, after, copied, marks }) => {
          await draft([budget([AMOUNT, text("owner")], kind)]);
          const one = await w("we said one", [
            {
              table: "budget",
              intent: "insert",
              ...during("2026-01-05"),
              set: { amount: "quince", ...(kind === "event" ? { on: "2026-01-05" } : {}) },
            },
          ]);
          const on = one.ops[0].target;
          const seen = async () =>
            ((await query(s.store, ctx(), { table: "budget", ...on } as never)) as Any).rows[0].ver;
          const go = async (said: string, op: Op) =>
            w(said, [{ table: "budget", ...on, ver: await seen(), ...op }]);
          if (state)
            await go(TWO, { intent: "update", ...during("2026-03-10"), set: { owner: "anna" } });
          else await go(TWO, { intent: "correct", set: { amount: "medlar" } });
          await draft([budget([AMOUNT, FILLED], kind)]);
          const three = await go(THREE, {
            intent: "correct",
            ...during("2026-01-05", "2026-03-10"),
            set: { owner: "bob" },
            acknowledge: ["overwrite"],
          });
          await w("we said back", [{ table: "budget", ...on, revert: { undo: three.seq } }]);
          await end("cancelled", (await drop(THREE)).id);
          expect(await shown()).toEqual(before);

          const op = await settleAgain(s.store, on, { actor: USER, at: now() });
          const [given] = await rows(
            "SELECT body FROM log_content WHERE seq = $1 AND path = 'restated/0'",
            [op],
          );
          expect(JSON.parse(given.body)).toMatchObject({
            value: "unset",
            sources: [{ kind: "schema_const" }],
          });
          expect(await shown()).toEqual(before);
          await same();

          const d = await drop(...words);
          const [listed] = await rows(
            "SELECT c.body FROM log_content c JOIN log_events e ON e.seq = c.seq WHERE e.type = 'deletion.confirmed' AND c.path = 'positions' ORDER BY c.seq DESC LIMIT 1",
          );
          expect(
            (JSON.parse(listed.body) as Any[]).some((x) => x.seq === op && x.path === "restated/0"),
          ).toBe(copied);
          expect(await shown()).toEqual(after);
          await finish(how, d.id, [...words, ...marks]);
          expect(await shown()).toEqual(how === "cancelled" ? before : after);
        },
        T,
      );
    });
  },
);

describe("the copies of a value deletions left behind", () => {
  const left = () => s.store.read((tx) => valuesLeftBehind(tx));
  /** A filled row a request then wrote over, that request deleted and the deletion carried out. */
  const givenBack = async (
    field: Op,
    filled: Op,
    then: readonly Op[],
    value: string,
    unit?: string,
  ) => {
    const given = unit === undefined ? value : { value, unit };
    await draft([budget([AMOUNT, field])]);
    await start("we said keepone", "2026-01-01", { amount: "1" });
    await draft([budget([AMOUNT, filled])]);
    for (const f of then) await draft([budget([AMOUNT, f])]);
    await say("we said secretword", { valid_from: "2026-02-02", set: { owner: given } });
    const d = await drop("secretword");
    await finish("executed", d.id, ["secretword", value, "2026-02-02"]);
    const again = await rows(
      "SELECT body FROM log_content WHERE path LIKE 'results/%/fields/%' AND body IS NOT NULL",
    );
    expect(again.length).toBeGreaterThan(0);
  };

  it(
    "a constant given back states its value: nothing is left",
    async () => {
      await givenBack(text("owner"), FILLED, [], "dora");
      expect(await left()).toEqual({ left: [], untold: [] });
    },
    T,
  );

  it(
    "so does one of a quantity, however the schema writes it",
    async () => {
      const load = { name: "owner", type: "quantity", scale: 2, unit: "kg", description: "a load" };
      const filled = { ...load, required: true, backfill: { const: { value: "7000", unit: "g" } } };
      await givenBack(load, filled, [], "1210", "kg");
      expect(await left()).toEqual({ left: [], untold: [] });
    },
    T,
  );

  it(
    "the unit changed since: the constant's value before is not compared",
    async () => {
      const load = { name: "owner", type: "quantity", scale: 2, unit: "kg", description: "a load" };
      const filled = { ...load, required: true, backfill: { const: { value: "7", unit: "kg" } } };
      await givenBack(load, filled, [{ ...load, required: true, unit: "g" }], "1210", "g");
      const { left: gone, untold } = await left();
      expect(gone).toEqual([]);
      expect(untold.length).toBeGreaterThan(0);
    },
    T,
  );
});
