// `history`'s timeline on an item a deletion gave again (04-contract-types `TimelineField.result`:
// the latest one given prevails). A deletion lists the block of a value carried over from what it
// deletes, and gives the item again in its `restated/<k>` (09 §5.9): the item still stands, with
// its value, and is not `removed`. Fictional words.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  history,
  previewDeletion,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { cancelDeletion } from "./testing/deletion.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"3".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;

const LUNCH = {
  name: "lunches",
  kind: "base",
  description: "one row per lunch",
  time: { type: "none" },
  fields: [
    { name: "amount", type: "text", required: true, description: "what it cost" },
    { name: "place", type: "text", description: "where" },
  ],
};
const BUDGET = {
  name: "budget",
  kind: "base",
  description: "the monthly budget over time",
  time: { type: "state", granularity: "date" },
  fields: [{ name: "amount", type: "text", required: true, description: "how much" }],
};

const VISITS = {
  name: "visits",
  kind: "base",
  description: "one row per visit",
  time: { type: "event", field: "day" },
  fields: [
    { name: "day", type: "date", required: true, description: "the day" },
    { name: "amount", type: "text", required: true, description: "what it cost" },
  ],
};

let s: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let minute = 0;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-11-10T08:${String(++minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
let n = 0;
const w = (words: string, ops: unknown[]): Promise<Any> =>
  write(s.store, ctx(), {
    sv: 1,
    evidence: [{ kind: "user_message", text: words }],
    idempotency_key: `k-${++n}`,
    ops,
  });

const sourceOf = (words: string) =>
  s.store.read(async (tx) => {
    const r = await tx.query<{ source_id: string; seq: unknown }>(
      `SELECT so.source_id, so.seq FROM sources so JOIN log_content c ON c.seq = so.seq
       WHERE c.path = 'text' AND c.body LIKE $1`,
      [`%${words}%`],
    );
    return { id: r.rows[0]?.source_id as string, seq: Number(r.rows[0]?.seq) };
  });
const compiledOf = (name: string) =>
  s.store.read(async (tx) => {
    const r = await tx.query<{ body: string; slot_id: string }>(
      `SELECT c.body, v.slot_id FROM schema_versions v
       JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled' WHERE v.state = 'current'`,
    );
    const tables = JSON.parse(r.rows[0]?.body as string).tables as Any[];
    return { table: tables.find((t) => t.name === name), slot: r.rows[0]?.slot_id as string };
  });

async function deleteSource(words: string): Promise<Any> {
  const { binding } = await previewDeletion(s.store, { sources: [(await sourceOf(words)).id] });
  return confirmDeletion(s.store, anchor, ctx(), { binding, handle: `dc_${++n}` });
}

/** Every field part of a timeline, with the entry's operation. */
const parts = (t: Any): { seq: number; field: string; part: Any }[] =>
  t.entries.flatMap((e: Any) =>
    Object.entries(e.fields as Record<string, Any>).flatMap(([field, v]) =>
      (Array.isArray(v) ? v : [v]).map((part) => ({ seq: e.seq as number, field, part })),
    ),
  );

const timeline = (table: string, target: Record<string, string>): Promise<Any> =>
  history(s.store, ctx(), { table, ...target }) as Promise<Any>;

beforeAll(async () => {
  s = await openReusable("saveslot-timeline-restated-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
const start = async () => {
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: {
      slot: "home",
      base_version: null,
      timezone: "UTC",
      tables: [LUNCH, BUDGET, VISITS],
    },
  });
};
beforeEach(async () => {
  await s.reset();
  minute = 0;
  dir = mkdtempSync(join(tmpdir(), "saveslot-timeline-restated-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await start();
}, T);
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** The parts on `amount` of operation `seq`. */
const amountOf = async (table: string, target: Record<string, string>, seq: number) =>
  parts(await timeline(table, target))
    .filter((x) => x.seq === seq && x.field === "amount")
    .map((x) => x.part);

async function cancel(table: string, row: string, words: string, id: string) {
  const compiled = await compiledOf(table);
  await cancelDeletion(s.store, {
    slot: compiled.slot,
    table: compiled.table,
    row,
    sources: [(await sourceOf(words)).seq],
    id,
    actor: USER,
    now: ctx().now,
  });
}

const FROM = { valid_from: "2026-11-01" };
const KINDS = [
  { table: "lunches", state: false, more: {} },
  { table: "visits", state: false, more: { day: "2026-11-01" } },
  { table: "budget", state: true, more: {} },
] as const;

/** `quince`, then changed to each of `values` and each change undone at once. */
async function changedAndUndone(kind: (typeof KINDS)[number], values: readonly string[]) {
  const { table, state } = kind;
  const at = state ? FROM : {};
  const a = await w("it is quince", [
    { intent: "insert", table, ...at, set: { amount: "quince", ...kind.more } },
  ]);
  const id = (state ? a.ops[0].target.entity : a.ops[0].target.row) as string;
  const target = state ? { entity: id } : { row: id };
  const undos: number[] = [];
  for (const v of values) {
    const c = await w(`it is ${v}`, [
      { intent: "correct", table, ...target, ...at, set: { amount: v } },
    ]);
    const u = await w("no, as it was", [{ table, ...target, revert: { undo: c.seq } }]);
    undos.push(u.seq);
  }
  return { id, target, undos };
}

describe("timeline: an item a deletion gave again has what was given last", () => {
  for (const kind of KINDS) {
    it(
      `${kind.table}: undos that still stand after an earlier change is deleted; executed, the same; the deleted value never shown`,
      async () => {
        const { table } = kind;
        const { target, undos } = await changedAndUndone(kind, [
          "MIDDLE-SECRET",
          "other",
          "another",
        ]);
        const [first, ...later] = undos as [number, ...number[]];
        const del = await deleteSource("MIDDLE-SECRET");
        const check = async () => {
          for (const seq of later) {
            const [part] = await amountOf(table, target, seq);
            expect(part).toMatchObject({ result: "applied", after: "quince" });
            expect(part).not.toHaveProperty("removed");
            if (kind.state) expect(part.valid).toMatchObject(FROM);
          }
          // The undo of the deleted change has nothing to undo any more: restated as dropped.
          expect((await amountOf(table, target, first))[0]).toMatchObject({ result: "dropped" });
          expect(JSON.stringify(await timeline(table, target))).not.toContain("MIDDLE-SECRET");
        };
        await check();
        await executeDeletion(s.store, anchor, {
          tenant: TENANT as never,
          id: del.deletion.id,
          now: "2026-11-20T08:00:00.000Z",
        });
        await check();
      },
      T,
    );

    it(
      `${kind.table}: the deletion cancelled, the timeline is as before it`,
      async () => {
        const { table } = kind;
        const { id, target } = await changedAndUndone(kind, ["MIDDLE-SECRET", "other"]);
        const before = await timeline(table, target);
        const del = await deleteSource("MIDDLE-SECRET");
        await cancel(table, id, "MIDDLE-SECRET", del.deletion.id);
        expect((await timeline(table, target)).entries).toEqual(before.entries);
      },
      T,
    );

    it(
      `${kind.table}: then the source of the value itself deleted: removed, no value`,
      async () => {
        const { table } = kind;
        const { target, undos } = await changedAndUndone(kind, ["MIDDLE-SECRET", "other"]);
        await deleteSource("MIDDLE-SECRET");
        await deleteSource("it is quince");
        const parts = await amountOf(table, target, undos[1] as number);
        for (const part of parts) expect(part).not.toHaveProperty("after");
        expect(JSON.stringify(await timeline(table, target))).not.toContain("quince");
      },
      T,
    );
  }

  it(
    "an undo that waits for a confirmation: awaiting, with the value it proposes",
    async () => {
      const kind = KINDS[2];
      const { target } = await changedAndUndone(kind, ["MIDDLE-SECRET"]);
      const table = "budget";
      const other = await w("it is other", [
        { intent: "correct", table, ...target, ...FROM, set: { amount: "other" } },
      ]);
      await w("later in the week", [
        {
          intent: "update",
          table,
          ...target,
          valid_from: "2026-11-05",
          valid_to: "2026-11-08",
          set: { amount: "later" },
        },
      ]);
      const undo = await w("no, as it was, all of it", [
        { table, ...target, revert: { undo: other.seq, include_later: true } },
      ]);
      const before = await amountOf(table, target, undo.seq);
      expect(before).toMatchObject([{ result: "awaiting", after: "quince", valid: FROM }]);
      await deleteSource("MIDDLE-SECRET");
      expect(await amountOf(table, target, undo.seq)).toMatchObject([
        { result: "awaiting", after: "quince", valid: FROM },
      ]);
    },
    T,
  );

  it.each(KINDS)(
    "$table: two deletions list the same undo: it stands through both, and through their cancellations",
    async (kind) => {
      const { table } = kind;
      const { id, target, undos } = await changedAndUndone(kind, [
        "MIDDLE-SECRET",
        "OTHER-SECRET",
        "another",
      ]);
      const before = (await timeline(table, target)).entries;
      const last = async () => amountOf(table, target, undos[2] as number);
      const one = await deleteSource("MIDDLE-SECRET");
      const two = await deleteSource("OTHER-SECRET");
      expect(await last()).toMatchObject([{ result: "applied", after: "quince" }]);
      expect(JSON.stringify(await timeline(table, target))).not.toContain("SECRET");
      await cancel(table, id, "OTHER-SECRET", two.deletion.id);
      expect(await last()).toMatchObject([{ result: "applied", after: "quince" }]);
      expect(JSON.stringify(await timeline(table, target))).not.toContain("MIDDLE-SECRET");
      await cancel(table, id, "MIDDLE-SECRET", one.deletion.id);
      expect((await timeline(table, target)).entries).toEqual(before);
    },
    T,
  );

  /**
   * On `quince` from November 1: MIDDLE-SECRET over it; honey for ten days, a candidate against
   * that; other over all, to `end`; and other undone.
   */
  async function candidateUnder(end?: string) {
    const table = "budget";
    const a = await w("it is quince", [
      { intent: "insert", table, ...FROM, set: { amount: "quince" } },
    ]);
    const target = { entity: a.ops[0].target.entity as string };
    await w("it is MIDDLE-SECRET", [
      { intent: "update", table, ...target, ...FROM, set: { amount: "MIDDLE-SECRET" } },
    ]);
    const honey = await w("honey for ten days", [
      {
        intent: "update",
        table,
        ...target,
        ver: a.ops[0].ver,
        valid_from: "2026-11-10",
        valid_to: "2026-11-20",
        set: { amount: "honey" },
      },
    ]);
    expect(honey.ops[0].fields.amount).toMatchObject([{ result: "candidate" }]);
    const other = await w("it is other", [
      {
        intent: "correct",
        table,
        ...target,
        ...FROM,
        ...(end !== undefined ? { valid_to: end } : {}),
        set: { amount: "other" },
      },
    ]);
    await w("no, as it was", [{ table, ...target, revert: { undo: other.seq } }]);
    return { table, target, honey, other };
  }

  it(
    "only the result and the interval given again: they are the last given, the value its own",
    async () => {
      const { table, target, honey, other } = await candidateUnder();
      await deleteSource("MIDDLE-SECRET");
      expect(await amountOf(table, target, honey.seq)).toMatchObject([
        { result: "applied", after: "honey", valid: { valid_from: "2026-11-10" } },
      ]);
      expect(await amountOf(table, target, other.seq)).toMatchObject([
        {
          result: "applied",
          after: "other",
          valid: { valid_from: "2026-11-01", valid_to: "2026-11-10" },
        },
      ]);
    },
    T,
  );

  it.each(["a write", "a revoke"])(
    "%s a deletion gave another interval, then deleted itself: removed, and neither its value nor a day of it shown",
    async (what) => {
      const table = "budget";
      const a = await w("it is quince", [
        { intent: "insert", table, ...FROM, set: { amount: "quince" } },
      ]);
      const target = { entity: a.ops[0].target.entity as string };
      await w("it is STOPPER", [
        { intent: "update", table, ...target, valid_from: "2026-11-09", set: { amount: "plum" } },
      ]);
      const from = { valid_from: "2026-11-03", acknowledge: ["overwrite"] };
      const x = await w("it is ITS-OWN", [
        what === "a write"
          ? { intent: "update", table, ...target, ...from, set: { amount: "ITS-VALUE" } }
          : { intent: "revoke", table, ...target, ...from },
      ]);
      const own = async () =>
        parts(await timeline(table, target))
          .filter((p) => p.seq === x.seq)
          .map((p) => p.part);
      const day = { valid_from: "2026-11-03" };
      expect(await own()).toMatchObject([
        { result: "applied", valid: { ...day, valid_to: "2026-11-09" } },
      ]);
      // Given again with no end, now that nothing stops it.
      await deleteSource("it is STOPPER");
      expect(await own()).toMatchObject([{ result: "applied", valid: { ...day, valid_to: null } }]);
      // A deletion does not give a deleted item again (09-event-format, "Which items are
      // restated"): what the first gave is still the last said of it, and is not to be read.
      const del = await deleteSource("it is ITS-OWN");
      const gone = async () => {
        const [part, ...more] = await own();
        expect(more).toEqual([]);
        expect(part).toMatchObject({ result: "removed", removed: true });
        expect(part).not.toHaveProperty("valid");
        expect(part).not.toHaveProperty("after");
        const all = JSON.stringify(await timeline(table, target));
        expect(all).not.toContain("ITS-VALUE");
        expect(all).not.toContain("2026-11-03");
      };
      await gone();
      await executeDeletion(s.store, anchor, {
        tenant: TENANT as never,
        id: del.deletion.id,
        now: "2026-11-20T08:00:00.000Z",
      });
      await gone();
    },
    T,
  );

  // A part a write-back is split into would be in the deletion's restatements alone, and a timeline
  // goes by the parts the write has: when such a deletion is allowed, it has to give those too.
  it(
    "a deletion that would split a write-back into parts is refused, so no timeline lacks one",
    async () => {
      await candidateUnder("2026-12-31");
      await expect(deleteSource("MIDDLE-SECRET")).rejects.toMatchObject({
        detail: { kind: "item_numbered_anew" },
      });
    },
    T,
  );
});
