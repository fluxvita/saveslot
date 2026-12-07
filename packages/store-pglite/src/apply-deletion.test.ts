// apply of `deletion.confirmed` on logs the write path makes (09-event-format §4.4, §5.9 `apply`),
// fixed cases: the lunch of §4.4 (the correction's words deleted, the amount back to 45); a state
// entity re-segmented; a result made to disagree with the row stops apply with nothing written.
// Each case that applies ends with the log replayed into an empty storage. Fictional names.

import {
  ApplyError,
  appendOperation,
  applyEvents,
  createOpsContext,
  createTenant,
  eventsOf,
  history,
  query,
  type ReadTx,
  readEvents,
  readTail,
  reconcileLog,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { cancelDeletion, confirmDeletion, DeletionSession } from "./testing/deletion.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"3".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;

const LUNCH = {
  name: "lunches",
  kind: "base",
  description: "one row per lunch",
  time: { type: "none" },
  fields: [{ name: "amount", type: "text", required: true, description: "what it cost" }],
};
const MEALS = {
  name: "meals",
  kind: "base",
  description: "one row per meal",
  time: { type: "none" },
  fields: [
    { name: "amount", type: "text", required: true, description: "what it cost" },
    { name: "note", type: "text", description: "what it was" },
  ],
};
const BUDGET = {
  name: "budget",
  kind: "base",
  description: "the monthly budget over time",
  time: { type: "state", granularity: "date" },
  fields: [{ name: "amount", type: "text", required: true, description: "how much" }],
};

let s: ReusableStore;
let scratch: ReusableStore;
let minute = 0;
const now = () => `2026-11-10T08:${String(++minute % 60).padStart(2, "0")}:00.000Z`;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: now(),
    confirmation: null,
  });
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const w = (ops: unknown[], evidence?: string): Promise<Any> =>
  write(s.store, ctx(), {
    sv: 1,
    ...(evidence !== undefined ? { evidence: [{ kind: "user_message", text: evidence }] } : {}),
    ops,
  });
const tail = async () => s.store.read(async (tx) => (await readTail(tx))?.seq ?? 0);
/** The `source.recorded` whose text is `text`. */
const sourceOf = (text: string) =>
  s.store.read(async (tx) => {
    const r = await tx.query<{ seq: unknown }>(
      `SELECT c.seq FROM log_content c JOIN log_events e ON e.seq = c.seq
       WHERE e.type = 'source.recorded' AND c.path = 'text' AND c.body LIKE $1`,
      [`%${text}%`],
    );
    return Number(r.rows[0]?.seq);
  });
/** A table's compiled definition, by name. */
const compiled = (name: string) =>
  s.store.read(async (tx: ReadTx) => {
    const r = await tx.query<{ body: string }>(
      `SELECT c.body FROM schema_versions v JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled'
       WHERE v.state = 'current'`,
    );
    const tables = JSON.parse(r.rows[0]?.body as string).tables as Any[];
    return tables.find((t) => t.name === name);
  });
/** The slot's ID. */
const slotId = () =>
  s.store.read(async (tx: ReadTx) => {
    const r = await tx.query<{ slot_id: string }>("SELECT slot_id FROM schema_versions LIMIT 1");
    return r.rows[0]?.slot_id as string;
  });
const replaysTheSame = async () => {
  await scratch.reset();
  const r = await reconcileLog({ live: s.store, scratch: scratch.store });
  expect(r.mismatches).toEqual([]);
};

beforeAll(async () => {
  s = await openReusable("saveslot-apply-deletion-fixed-");
  scratch = await openReusable("saveslot-apply-deletion-fixed-scratch-");
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version: null, timezone: "UTC", tables: [LUNCH, BUDGET, MEALS] },
  });
}, T);

describe("a deletion confirmed: the rows as its results say, the blocks it lists pending", () => {
  it(
    "the lunch of 09 §4.4: the correction's words deleted, the amount back to 45",
    async () => {
      const r1 = await w(
        [{ intent: "insert", table: "lunches", set: { amount: "45" } }],
        "lunch was 45",
      );
      const row = r1.ops[0].target.row as string;
      await w(
        [{ intent: "correct", table: "lunches", row, set: { amount: "35" } }],
        "no, lunch was 35",
      );
      const correction = await sourceOf("no, lunch was 35");
      const made = await confirmDeletion(s.store, {
        slot: await slotId(),
        table: await compiled("lunches"),
        row,
        sources: [correction],
        actor: USER,
        now: now(),
      });
      const read = await query(s.store, ctx(), { table: "lunches" });
      expect(read.rows.map((x: Any) => [x.row, x.values.amount, x.ver])).toEqual([
        [row, "45", `v${made.self}.0`],
      ]);
      // The correction's words and its contribution are pending: read no more through the log.
      await s.store.read(async (tx) => {
        const evs = await readEvents(tx, correction, correction);
        expect(evs[0]?.blocks.get("text")).toEqual({ state: "pending", by: made.self });
      });
      await replaysTheSame();
    },
    T,
  );

  it(
    "after the confirmation, a write referring to the deleted source is refused: pending_deletion_source",
    async () => {
      const r1 = await w(
        [{ intent: "insert", table: "lunches", set: { amount: "45" } }],
        "lunch was 45",
      );
      const row = r1.ops[0].target.row as string;
      await w(
        [{ intent: "correct", table: "lunches", row, set: { amount: "35" } }],
        "no, lunch was 35",
      );
      const correction = await sourceOf("no, lunch was 35");
      await confirmDeletion(s.store, {
        slot: await slotId(),
        table: await compiled("lunches"),
        row,
        sources: [correction],
        actor: USER,
        now: now(),
      });
      const id = (
        await s.store.read((tx) =>
          tx.query<{ source_id: string }>("SELECT source_id FROM sources WHERE seq = $1", [
            correction,
          ]),
        )
      ).rows[0]?.source_id as string;
      let refused: unknown;
      try {
        await write(s.store, ctx(), {
          sv: 1,
          evidence: [{ kind: "source_ref", id }],
          ops: [{ intent: "insert", table: "lunches", set: { amount: "35" } }],
        });
      } catch (e) {
        refused = e;
      }
      expect(JSON.stringify(refused ?? null)).toContain("pending_deletion_source");
    },
    T,
  );

  it(
    "a write after the deletion settles its row from the content the deletion's restatement gave",
    async () => {
      // A deletion restating the meal's amount item with 50 (made by hand: what it says is what
      // matters here), then a write of the note alone: the amount the row settles to stays 50.
      const r1 = await w(
        [{ intent: "insert", table: "meals", set: { amount: "45", note: "soup" } }],
        "lunch was 45",
      );
      const row = r1.ops[0].target.row as string;
      const meals = await compiled("meals");
      const amount = meals.fields.find((f: Any) => f.name === "amount").id as string;
      const note = meals.fields.find((f: Any) => f.name === "note").id as string;
      const said = await sourceOf("lunch was 45");
      const base = await s.store.read(async (tx) => {
        const r = await tx.query<{ seq: unknown }>(
          "SELECT seq FROM log_events WHERE type = 'write.base' AND target_row = $1",
          [row],
        );
        return Number(r.rows[0]?.seq);
      });
      const self = (await tail()) + 1;
      const carried = { event: base, field: amount, k: 0 };
      const deletion = {
        ctx: { now: now(), today: "2026-11-10", ruleset_version: 1, policy_version: 1 },
        target: {
          deletion: `pi_${"7".repeat(16)}`,
          kind: "privacy",
          due_at: "2026-12-31T00:00:00.000Z",
          sources: [said],
          origin: "request",
        },
        positions: [{ seq: self, path: "summary" }],
        summary: { hash: "c".repeat(64) },
        "results/0/target": { table: meals.id, row, outcome: "fields_reverted" },
        [`results/0/fields/${amount}/0`]: {
          value: "50",
          sources: [{ kind: "value", carried }],
        },
        "restated/0": {
          ...carried,
          status: "applied",
          value: "50",
          sources: [{ kind: "value", carried }],
          deps: [carried],
        },
      };
      const append = (events: unknown[]) =>
        s.store.write(async (tx) => {
          const op = await appendOperation(tx, {
            actor: USER as never,
            now: now() as never,
            events: events as never,
          });
          await applyEvents(tx, eventsOf(op));
        });
      const slot = await slotId();
      await append([{ type: "deletion.confirmed", slot, blocks: deletion }]);
      const ctxBlock = {
        now: now(),
        today: "2026-11-10",
        ruleset_version: 1,
        policy_version: 1,
        literal_checker: "literal@1",
      };
      await append([
        {
          type: "write.head",
          slot,
          blocks: {
            ctx: ctxBlock,
            request: { sv: 1, sv_basis: "explicit", op_count: 1 },
            "ops/0/target": { table: meals.id, row, intent: "update" },
            [`ops/0/set/${note}`]: "stew",
          },
        },
        {
          type: "write.base",
          slot,
          blocks: {
            target: {
              table: meals.id,
              row,
              intent: "update",
              sv: 1,
              cause: "request",
              op_index: 0,
            },
            [`fields/${note}/0`]: { status: "applied", value: "stew" },
            [`sources/${note}/0`]: [{ kind: "value", source: said }],
          },
        },
      ]);
      const read = await query(s.store, ctx(), { table: "meals" });
      expect(read.rows.map((x: Any) => [x.values.amount, x.values.note])).toEqual([["50", "stew"]]);
      // Another deletion listing the row (taking nothing of it): its amount is the 50 the first
      // gave, read from that deletion's block in the log.
      const self2 = (await tail()) + 1;
      await append([
        {
          type: "deletion.confirmed",
          slot,
          blocks: {
            ctx: deletion.ctx,
            target: { ...deletion.target, deletion: `pi_${"8".repeat(16)}` },
            positions: [{ seq: self2, path: "summary" }],
            summary: { hash: "d".repeat(64) },
            "results/0/target": { table: meals.id, row, outcome: "sources_changed" },
            [`results/0/fields/${amount}/0`]: {
              value: "50",
              sources: [{ kind: "value", carried }],
            },
          },
        },
      ]);
      const again = await query(s.store, ctx(), { table: "meals" });
      expect(again.rows.map((x: Any) => x.values.amount)).toEqual(["50"]);
    },
    T,
  );

  it(
    "the lunch's deletion cancelled: 35 again, the correction's words readable, the deletion cancelled",
    async () => {
      const r1 = await w(
        [{ intent: "insert", table: "lunches", set: { amount: "45" } }],
        "lunch was 45",
      );
      const row = r1.ops[0].target.row as string;
      await w(
        [{ intent: "correct", table: "lunches", row, set: { amount: "35" } }],
        "no, lunch was 35",
      );
      const correction = await sourceOf("no, lunch was 35");
      const input = {
        slot: await slotId(),
        table: await compiled("lunches"),
        row,
        sources: [correction],
        actor: USER,
        now: now(),
      };
      await confirmDeletion(s.store, input);
      const back = await cancelDeletion(s.store, { ...input, now: now() });
      const read = await query(s.store, ctx(), { table: "lunches" });
      expect(read.rows.map((x: Any) => [x.row, x.values.amount, x.ver])).toEqual([
        [row, "35", `v${back.self}.0`],
      ]);
      await s.store.read(async (tx) => {
        const evs = await readEvents(tx, correction, correction);
        expect(evs[0]?.blocks.get("text")).toMatchObject({ state: "present" });
        const d = await tx.query("SELECT state FROM deletions");
        expect(d.rows).toEqual([{ state: "cancelled" }]);
        // The correction's words can be referred to as evidence again.
        const src = await tx.query("SELECT deletion_state FROM sources WHERE seq = $1", [
          correction,
        ]);
        expect(src.rows).toEqual([{ deletion_state: "present" }]);
      });
      await replaysTheSame();
    },
    T,
  );

  it(
    "two deletions pending of the same words, one cancelled: the words stay pending, the amount stays 45",
    async () => {
      const r1 = await w(
        [{ intent: "insert", table: "lunches", set: { amount: "45" } }],
        "lunch was 45",
      );
      const row = r1.ops[0].target.row as string;
      await w(
        [{ intent: "correct", table: "lunches", row, set: { amount: "35" } }],
        "no, lunch was 35",
      );
      const correction = await sourceOf("no, lunch was 35");
      const session = new DeletionSession(s.store, {
        slot: await slotId(),
        table: await compiled("lunches"),
        row,
        actor: USER,
      });
      const first = `pi_${"A".repeat(16)}`;
      const second = `pi_${"B".repeat(16)}`;
      await session.confirm(first, [correction], now());
      const other = await session.confirm(second, [correction], now());
      await session.cancel(first, now());
      const read = await query(s.store, ctx(), { table: "lunches" });
      expect(read.rows.map((x: Any) => [x.row, x.values.amount])).toEqual([[row, "45"]]);
      await s.store.read(async (tx) => {
        // The other deletion still deletes the words: unreadable, and not evidence to refer to.
        const evs = await readEvents(tx, correction, correction);
        expect(evs[0]?.blocks.get("text")).toEqual({ state: "pending", by: other.self });
        const src = await tx.query("SELECT deletion_state FROM sources WHERE seq = $1", [
          correction,
        ]);
        expect(src.rows).toEqual([{ deletion_state: "pending_deletion" }]);
        const d = await tx.query("SELECT id, state FROM deletions ORDER BY id");
        expect(d.rows).toEqual([
          { id: first, state: "cancelled" },
          { id: second, state: "pending" },
        ]);
      });
      await replaysTheSame();
    },
    T,
  );

  /**
   * 45, then 50, then 35, then the 35 undone: the undo writes 50 back, carried from the second
   * write. The second write's words deleted: the undo's item now carries 45 (a restatement giving
   * it new content). Returns the row and the second write's source.
   */
  const undone = async () => {
    const r1 = await w([{ intent: "insert", table: "lunches", set: { amount: "45" } }], "first 45");
    const row = r1.ops[0].target.row as string;
    await w([{ intent: "correct", table: "lunches", row, set: { amount: "50" } }], "then 50");
    const third = await w(
      [{ intent: "correct", table: "lunches", row, set: { amount: "35" } }],
      "then 35",
    );
    await w([{ table: "lunches", row, revert: { undo: third.seq } }], "not 35 after all");
    const amount = async () =>
      (await query(s.store, ctx(), { table: "lunches" })).rows.map((x: Any) => x.values.amount);
    expect(await amount()).toEqual(["50"]);
    const input = {
      slot: await slotId(),
      table: await compiled("lunches"),
      row,
      sources: [await sourceOf("then 50")],
      actor: USER,
    };
    return { input, amount };
  };

  it(
    "an undo carrying a deleted write: the deletion gives it new content, its cancellation takes it back",
    async () => {
      const { input, amount } = await undone();
      const made = await confirmDeletion(s.store, { ...input, now: now() });
      expect(made.replay.replay.restated.length).toBeGreaterThan(0);
      expect(await amount()).toEqual(["45"]);
      await cancelDeletion(s.store, { ...input, now: now() });
      expect(await amount()).toEqual(["50"]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "the same deleted and cancelled twice: the first cancelled deletion's new content gives nothing",
    async () => {
      const { input, amount } = await undone();
      await confirmDeletion(s.store, { ...input, now: now() });
      await cancelDeletion(s.store, { ...input, now: now() });
      const again = { ...input, id: `pi_${"C".repeat(16)}` };
      await confirmDeletion(s.store, { ...again, now: now() });
      expect(await amount()).toEqual(["45"]);
      await cancelDeletion(s.store, { ...again, now: now() });
      expect(await amount()).toEqual(["50"]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "a conflict item superseded by the deletion of its candidate's words, put back by the cancellation: open again, its flag back",
    async () => {
      const a = await w([{ intent: "insert", table: "lunches", set: { amount: "9" } }], "nine");
      const row = a.ops[0].target.row as string;
      const ver = a.ops[0].ver as string;
      await w([{ intent: "update", table: "lunches", row, ver, set: { amount: "9.5" } }], "9.5");
      const c = await w(
        [{ intent: "update", table: "lunches", row, ver, set: { amount: "10" } }],
        "ten, not 9.5",
      );
      const item = c.pending[0]?.id as string;
      const itemState = () =>
        s.store.read(async (tx) => ({
          item: (await tx.query("SELECT state FROM pending_items WHERE id = $1", [item])).rows,
          flags: (await tx.query("SELECT flag FROM flags WHERE item_id = $1", [item])).rows,
        }));
      const open = await itemState();
      expect(open.item).toEqual([{ state: "open" }]);
      expect(open.flags.length).toBeGreaterThan(0);
      const input = {
        slot: await slotId(),
        table: await compiled("lunches"),
        row,
        sources: [await sourceOf("ten, not 9.5")],
        actor: USER,
        now: now(),
      };
      await confirmDeletion(s.store, { ...input, superseded: [item] });
      expect(await itemState()).toEqual({ item: [{ state: "superseded" }], flags: [] });
      await cancelDeletion(s.store, { ...input, restoredItems: [item], now: now() });
      expect(await itemState()).toEqual(open);
      await replaysTheSame();
    },
    T,
  );

  it(
    "an item put back that the deletion did not supersede stops the cancellation as inconsistent",
    async () => {
      const a = await w([{ intent: "insert", table: "lunches", set: { amount: "9" } }], "nine");
      const row = a.ops[0].target.row as string;
      const ver = a.ops[0].ver as string;
      await w([{ intent: "update", table: "lunches", row, ver, set: { amount: "9.5" } }], "9.5");
      const c = await w(
        [{ intent: "update", table: "lunches", row, ver, set: { amount: "10" } }],
        "ten, not 9.5",
      );
      const item = c.pending[0]?.id as string;
      const input = {
        slot: await slotId(),
        table: await compiled("lunches"),
        row,
        sources: [await sourceOf("9.5")],
        actor: USER,
        now: now(),
      };
      await confirmDeletion(s.store, input);
      const e = await cancelDeletion(s.store, {
        ...input,
        restoredItems: [item],
        now: now(),
      }).catch((x: unknown) => x);
      expect(String((e as Error).message)).toContain(`item ${item} to put back is open`);
    },
    T,
  );

  it(
    "a state entity: the middle write's words deleted, the stretches and gaps as the results say",
    async () => {
      const first = await w(
        [
          {
            intent: "insert",
            table: "budget",
            set: { amount: "5000" },
            valid_from: "2026-10-01",
          },
        ],
        "5000 from October",
      );
      const e = first.ops[0].target.entity as string;
      await w(
        [
          {
            intent: "update",
            table: "budget",
            entity: e,
            set: { amount: "3000" },
            valid_from: "2026-11-02",
            valid_to: "2026-11-20",
          },
        ],
        "3000 for most of November",
      );
      const middle = await sourceOf("3000 for most");
      const made = await confirmDeletion(s.store, {
        slot: await slotId(),
        table: await compiled("budget"),
        row: e,
        sources: [middle],
        actor: USER,
        now: now(),
      });
      expect(made.blocks["results/0/target"]).toMatchObject({ entity: e });
      const read = await query(s.store, ctx(), { table: "budget" });
      // Back to one stretch of 5000 from October: the business rows of the entity.
      expect(
        read.rows.map((x: Any) => [x.values.amount, x.valid_from, x.valid_to ?? null]),
      ).toEqual([["5000", "2026-10-01", null]]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "a result made to disagree with the row: apply stops as inconsistent, nothing written",
    async () => {
      const r1 = await w(
        [{ intent: "insert", table: "lunches", set: { amount: "45" } }],
        "lunch was 45",
      );
      const row = r1.ops[0].target.row as string;
      await w([{ intent: "correct", table: "lunches", row, set: { amount: "35" } }], "no, 35");
      const correction = await sourceOf("no, 35");
      const before = await tail();
      let thrown: unknown;
      try {
        await confirmDeletion(s.store, {
          slot: await slotId(),
          table: await compiled("lunches"),
          row,
          sources: [correction],
          actor: USER,
          now: now(),
          tamper: (b) => {
            (b["results/0/fields/f1/0"] as { value: string }).value = "35";
          },
        });
      } catch (e) {
        thrown = e;
      }
      const a = thrown instanceof ApplyError ? thrown : (thrown as { cause?: unknown })?.cause;
      expect(a).toBeInstanceOf(ApplyError);
      expect((a as ApplyError).reason).toBe("inconsistent");
      expect(await tail()).toBe(before);
    },
    T,
  );
});

// A write with the version read before a deletion confirmation or a cancellation that changed its
// row or entity (07-scope-v1 §3.4: judging a write does not read deletion events in
// this version): refused as not implemented, naming the deletion; read again, the write goes on.
describe("a write with a ver read before a deletion that changed the row: refused, read again it goes on", () => {
  const refused = async (p: Promise<unknown>) => {
    let thrown: unknown;
    try {
      await p;
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(Error);
    const e = thrown as { code: string; detail: Record<string, unknown>; message: string };
    expect([e.code, e.detail["reason"], e.detail["deletions"]]).toEqual([
      "internal",
      "not_implemented",
      [`pi_${"7".repeat(16)}`],
    ]);
    expect(e.message).toMatch(/read it again/);
  };
  const deleteSource = async (table: string, row: string, text: string) =>
    confirmDeletion(s.store, {
      slot: await slotId(),
      table: await compiled(table),
      row,
      sources: [await sourceOf(text)],
      actor: USER,
      now: now(),
    });

  it(
    "a state entity: one stretch's only write deleted, then a write there with the ver before it",
    async () => {
      const first = await w(
        [
          {
            intent: "insert",
            table: "budget",
            set: { amount: "5000" },
            valid_from: "2026-10-01",
            valid_to: "2026-10-20",
          },
        ],
        "5000 for October",
      );
      const e = first.ops[0].target.entity as string;
      const second = await w(
        [
          {
            intent: "update",
            table: "budget",
            entity: e,
            ver: first.ops[0].ver,
            set: { amount: "3000" },
            valid_from: "2026-12-01",
            valid_to: "2026-12-20",
          },
        ],
        "3000 for December",
      );
      const made = await deleteSource("budget", e, "3000 for December");
      const stale = (from: string, to: string) =>
        w(
          [
            {
              intent: "update",
              table: "budget",
              entity: e,
              ver: second.ops[0].ver,
              set: { amount: "4000" },
              valid_from: from,
              valid_to: to,
            },
          ],
          "4000",
        );
      await refused(stale("2026-12-05", "2026-12-10"));
      // Read again: the deletion's version, and the write goes on.
      const read = await query(s.store, ctx(), { table: "budget", valid_at: "2026-10-05" });
      expect(read.rows.map((x: Any) => x.ver)).toEqual([`v${made.self}.0`]);
      const again = await w(
        [
          {
            intent: "update",
            table: "budget",
            entity: e,
            ver: (read.rows[0] as Any).ver,
            set: { amount: "4000" },
            valid_from: "2026-12-05",
            valid_to: "2026-12-10",
          },
        ],
        "4000",
      );
      expect(again.ops[0].fields.amount[0].result).toBe("applied");
    },
    T,
  );

  it(
    "a state entity: a correction's words deleted, the amount back, then a write with the ver before it",
    async () => {
      const first = await w(
        [{ intent: "insert", table: "budget", set: { amount: "45" }, valid_from: "2026-10-01" }],
        "45 from October",
      );
      const e = first.ops[0].target.entity as string;
      const second = await w(
        [
          {
            intent: "correct",
            table: "budget",
            entity: e,
            ver: first.ops[0].ver,
            set: { amount: "35" },
            valid_from: "2026-10-01",
          },
        ],
        "no, 35 from October",
      );
      const made = await deleteSource("budget", e, "no, 35 from October");
      await refused(
        w(
          [
            {
              intent: "update",
              table: "budget",
              entity: e,
              ver: second.ops[0].ver,
              set: { amount: "40" },
              valid_from: "2026-11-01",
            },
          ],
          "40 from November",
        ),
      );
      const read = await query(s.store, ctx(), { table: "budget", valid_at: "2026-10-05" });
      expect(read.rows.map((x: Any) => [x.values.amount, x.ver])).toEqual([
        ["45", `v${made.self}.0`],
      ]);
    },
    T,
  );

  it(
    "a timeless row: a field's only write deleted, then a write with the ver before it",
    async () => {
      const r1 = await w([{ intent: "insert", table: "meals", set: { amount: "45" } }], "45");
      const row = r1.ops[0].target.row as string;
      const r2 = await w(
        [{ intent: "update", table: "meals", row, ver: r1.ops[0].ver, set: { note: "noodles" } }],
        "it was noodles",
      );
      const made = await deleteSource("meals", row, "it was noodles");
      await refused(
        w(
          [{ intent: "update", table: "meals", row, ver: r2.ops[0].ver, set: { note: "rice" } }],
          "it was rice",
        ),
      );
      const read = await query(s.store, ctx(), { table: "meals" });
      expect(read.rows.map((x: Any) => [x.values.note ?? null, x.ver])).toEqual([
        [null, `v${made.self}.0`],
      ]);
      const again = await w(
        [
          {
            intent: "update",
            table: "meals",
            row,
            ver: (read.rows[0] as Any).ver,
            set: { note: "rice" },
          },
        ],
        "it was rice",
      );
      expect(again.ops[0].fields.note.result).toBe("applied");
    },
    T,
  );

  it(
    "a timeless row: a correction's words deleted, 45 again, then a write with the ver before it",
    async () => {
      const r1 = await w(
        [{ intent: "insert", table: "lunches", set: { amount: "45" } }],
        "lunch was 45",
      );
      const row = r1.ops[0].target.row as string;
      const r2 = await w(
        [{ intent: "correct", table: "lunches", row, set: { amount: "35" } }],
        "no, lunch was 35",
      );
      await deleteSource("lunches", row, "no, lunch was 35");
      await refused(
        w(
          [{ intent: "update", table: "lunches", row, ver: r2.ops[0].ver, set: { amount: "40" } }],
          "lunch was 40",
        ),
      );
    },
    T,
  );

  it(
    "a timeless row: a deletion cancelled, then a write with the ver read between the two",
    async () => {
      const r1 = await w(
        [{ intent: "insert", table: "lunches", set: { amount: "45" } }],
        "lunch was 45",
      );
      const row = r1.ops[0].target.row as string;
      await w(
        [{ intent: "correct", table: "lunches", row, set: { amount: "35" } }],
        "no, lunch was 35",
      );
      const input = {
        slot: await slotId(),
        table: await compiled("lunches"),
        row,
        sources: [await sourceOf("no, lunch was 35")],
        actor: USER,
        now: now(),
      };
      await confirmDeletion(s.store, input);
      const between = await query(s.store, ctx(), { table: "lunches" });
      await cancelDeletion(s.store, { ...input, now: now() });
      await refused(
        w(
          [
            {
              intent: "update",
              table: "lunches",
              row,
              ver: (between.rows[0] as Any).ver,
              set: { amount: "40" },
            },
          ],
          "lunch was 40",
        ),
      );
    },
    T,
  );

  it(
    "a write with the ver read after the deletion: judged as ever, not refused",
    async () => {
      const r1 = await w(
        [{ intent: "insert", table: "lunches", set: { amount: "45" } }],
        "lunch was 45",
      );
      const row = r1.ops[0].target.row as string;
      await w(
        [{ intent: "correct", table: "lunches", row, set: { amount: "35" } }],
        "no, lunch was 35",
      );
      await deleteSource("lunches", row, "no, lunch was 35");
      const read = await query(s.store, ctx(), { table: "lunches" });
      const r = await w(
        [
          {
            intent: "update",
            table: "lunches",
            row,
            ver: (read.rows[0] as Any).ver,
            set: { amount: "40" },
          },
        ],
        "lunch was 40",
      );
      expect(r.ops[0].fields.amount.result).toBe("applied");
    },
    T,
  );

  it(
    "a row revoked before and after a deletion: listed by no result, a cell opened; an update with an old ver is answered revoked, undo waits",
    async () => {
      const first = await w(
        [{ intent: "insert", table: "lunches", set: { amount: "7" } }],
        "lunch at home, 7",
      );
      const row = first.ops[0].target.row as string;
      const second = await w(
        [{ intent: "update", table: "lunches", row, ver: first.ops[0].ver, set: { amount: "10" } }],
        "lunch at the cafe, 10",
      );
      const revoke = await w(
        [{ intent: "revoke", table: "lunches", row, ver: second.ops[0].ver }],
        "no lunch after all",
      );
      const made = await deleteSource("lunches", row, "lunch at the cafe, 10");
      // The confirmation lists no result of the row; apply settles it to 7 all the same, from a
      // cell opened at the confirmation (09-event-format §5.9 «列哪些»).
      const listed = await s.store.read(async (tx) => {
        const r = await tx.query<{ body: string }>(
          `SELECT body FROM log_content WHERE seq = $1 AND path LIKE 'results/%/target'`,
          [made.self],
        );
        return r.rows.map((x) => (JSON.parse(x.body) as Any).row);
      });
      expect(listed).not.toContain(row);
      const read = (await query(s.store, ctx(), {
        table: "lunches",
        include_revoked: true,
      } as never)) as Any;
      const mine = read.rows.find((x: Any) => x.row === row);
      expect([mine.ver, mine.values.amount]).toEqual([`v${made.self}.0`, "7"]);
      // So the confirmation is no change of the row (the criterion's one exception: a cell opened
      // with no result listing it). The only write on a revoked row is an undo, which waits for the
      // deletion to run: nothing to compare before it runs; the undo with the revoke's ver after it
      // runs goes with the deletion's execution.
      let refused: Any;
      try {
        await w(
          [{ table: "lunches", row, ver: revoke.ops[0].ver, revert: { undo: revoke.seq } }],
          "lunch after all",
        );
      } catch (e) {
        refused = e;
      }
      expect(refused?.detail?.reason).toBe("pending_deletion_target");
      // An ordinary write with the revoke's ver: no deletion missed (the confirmation is no change
      // of the row), so it is answered as the revoked row it is, as without a ver; main refused it
      // as missing the deletion (`not_implemented`).
      let update: Any;
      try {
        await w(
          [
            {
              intent: "update",
              table: "lunches",
              row,
              ver: revoke.ops[0].ver,
              set: { amount: "8" },
            },
          ],
          "lunch was 8",
        );
      } catch (e) {
        update = e;
      }
      expect(update?.code).toBe("revoked");
    },
    T,
  );

  it(
    "a deletion that only restated a value as it was (sources_changed): the ver before it is current, not refused",
    async () => {
      // Made by hand, as above: a deletion listing the meal with its amount restated as it was.
      const r1 = await w(
        [{ intent: "insert", table: "meals", set: { amount: "45", note: "soup" } }],
        "lunch was 45",
      );
      const row = r1.ops[0].target.row as string;
      const meals = await compiled("meals");
      const amount = meals.fields.find((f: Any) => f.name === "amount").id as string;
      await w([{ intent: "insert", table: "lunches", set: { amount: "9" } }], "a snack of 9");
      const said = await sourceOf("a snack of 9");
      const base = await s.store.read(async (tx) => {
        const r = await tx.query<{ seq: unknown }>(
          "SELECT seq FROM log_events WHERE type = 'write.base' AND target_row = $1",
          [row],
        );
        return Number(r.rows[0]?.seq);
      });
      const self = (await tail()) + 1;
      const carried = { event: base, field: amount, k: 0 };
      const slot = await slotId();
      await s.store.write(async (tx) => {
        const op = await appendOperation(tx, {
          actor: USER as never,
          now: now() as never,
          events: [
            {
              type: "deletion.confirmed",
              slot,
              blocks: {
                ctx: { now: now(), today: "2026-11-10", ruleset_version: 1, policy_version: 1 },
                target: {
                  deletion: `pi_${"7".repeat(16)}`,
                  kind: "privacy",
                  due_at: "2026-12-31T00:00:00.000Z",
                  sources: [said],
                  origin: "request",
                },
                positions: [{ seq: self, path: "summary" }],
                summary: { hash: "c".repeat(64) },
                "results/0/target": { table: meals.id, row, outcome: "sources_changed" },
                [`results/0/fields/${amount}/0`]: {
                  value: "45",
                  sources: [{ kind: "value", carried }],
                },
                "restated/0": {
                  ...carried,
                  status: "applied",
                  value: "45",
                  sources: [{ kind: "value", carried }],
                  deps: [carried],
                },
              },
            },
          ] as never,
        });
        await applyEvents(tx, eventsOf(op));
      });
      // The value and its interval as they were: no cell opened, the ver as it was. A guard: the
      // criterion counts no such deletion as a change either (main did not, by the cells).
      const read = await query(s.store, ctx(), { table: "meals" });
      expect((read.rows[0] as Any).ver).toBe(r1.ops[0].ver);
      const r = await w(
        [{ intent: "update", table: "meals", row, ver: r1.ops[0].ver, set: { note: "stew" } }],
        "it was stew",
      );
      expect(r.ops[0].fields.note.result).toBe("applied");
      expect(r.ops[0].merged).toBeUndefined();
    },
    T,
  );

  it(
    "a deletion that only swapped a value's giver (sources_changed): the ver before it is current, not refused",
    async () => {
      const first = await w(
        [{ intent: "insert", table: "lunches", set: { amount: "12" } }],
        "lunch 12, said by A",
      );
      const row = first.ops[0].target.row as string;
      // The same value again, pointing at its evidence: a corroboration, the ver as it was.
      await write(s.store, ctx(), {
        sv: 1,
        evidence: [{ kind: "user_message", text: "lunch 12, said by B" }],
        ops: [
          {
            intent: "update",
            table: "lunches",
            row,
            ver: first.ops[0].ver,
            set: { amount: "12" },
            evidence_by_field: { amount: [0] },
          },
        ],
      } as never);
      const made = await deleteSource("lunches", row, "lunch 12, said by A");
      // The deletion swapped the giver (B's now) and so opened a cell: a read gives its ver.
      const outcome = await s.store.read(async (tx) => {
        const r = await tx.query<{ body: string }>(
          `SELECT body FROM log_content WHERE seq = $1 AND path LIKE 'results/%/target'`,
          [made.self],
        );
        return r.rows.map((x) => (JSON.parse(x.body) as Any).outcome);
      });
      expect(outcome).toEqual(["sources_changed"]);
      const read = await query(s.store, ctx(), { table: "lunches" });
      expect((read.rows[0] as Any).ver).toBe(`v${made.self}.0`);
      // The ver from before it: current (the value the same), judged as such, not refused.
      const r = await w(
        [{ intent: "update", table: "lunches", row, ver: first.ops[0].ver, set: { amount: "20" } }],
        "lunch was 20",
      );
      expect(r.ops[0].fields.amount.result).toBe("applied");
      expect(r.ops[0].merged).toBeUndefined();
      const current = await s.store.read(async (tx) => {
        const x = await tx.query<{ body: string }>(
          `SELECT c.body FROM log_content c JOIN log_events e ON e.seq = c.seq
           WHERE e.type = 'write.head' AND e.seq = $1 AND c.path = 'ops/0/target'`,
          [r.seq],
        );
        return (JSON.parse((x.rows[0] as { body: string }).body) as Any).ver?.current;
      });
      expect(current).toBe(true);
    },
    T,
  );
});

// A deletion that only closes cells (the only write of one stretch of a state entity deleted, the
// other stretch as it was) changes the entity: its `ver` is the deletion's (04-contract §2 `ver`;
// 03-deletion «重放规则»), on a read, a read as of then, and as a version of the entity a write
// may carry.
describe("a deletion that only closes a state entity's cells: its ver is the deletion's", () => {
  it(
    "query, history as of the deletion, and a write carrying it",
    async () => {
      const first = await w(
        [
          {
            intent: "insert",
            table: "budget",
            set: { amount: "5000" },
            valid_from: "2026-10-01",
            valid_to: "2026-10-20",
          },
        ],
        "5000 for October",
      );
      const e = first.ops[0].target.entity as string;
      await w(
        [
          {
            intent: "update",
            table: "budget",
            entity: e,
            ver: first.ops[0].ver,
            set: { amount: "3000" },
            valid_from: "2026-12-01",
            valid_to: "2026-12-20",
          },
        ],
        "3000 for December",
      );
      const made = await confirmDeletion(s.store, {
        slot: await slotId(),
        table: await compiled("budget"),
        row: e,
        sources: [await sourceOf("3000 for December")],
        actor: USER,
        now: now(),
      });
      const ver = `v${made.self}.0`;
      const read = await query(s.store, ctx(), { table: "budget", valid_at: "2026-10-05" });
      expect(read.rows.map((x: Any) => x.ver)).toEqual([ver]);
      const asOf = await history(s.store, ctx(), {
        table: "budget",
        entity: e,
        mode: "as_of",
        as_of: made.self,
        valid_at: "2026-10-05",
      });
      expect((asOf as Any).rows.map((x: Any) => x.ver)).toEqual([`h${made.self}.0`]);
      // The deletion's version is the entity's: a write carrying it is judged, not refused.
      const r = await w(
        [
          {
            intent: "update",
            table: "budget",
            entity: e,
            ver,
            set: { amount: "4000" },
            valid_from: "2026-12-05",
            valid_to: "2026-12-10",
          },
        ],
        "4000 for a week of December",
      );
      expect(r.ops[0].fields.amount[0].result).toBe("applied");
    },
    T,
  );
});

// A premise declared with the version read before a deletion that only closed the entity's cells:
// it changed by that deletion, and the reason is the deletion's (02-integrity «什么算前提变了»).
describe("a premise declared with a version from before a deletion: changed, by the deletion", () => {
  it(
    "a state entity's December stretch deleted, then a premise on it with the ver before",
    async () => {
      const first = await w(
        [
          {
            intent: "insert",
            table: "budget",
            set: { amount: "5000" },
            valid_from: "2026-10-01",
            valid_to: "2026-10-20",
          },
        ],
        "5000 for October",
      );
      const e = first.ops[0].target.entity as string;
      const second = await w(
        [
          {
            intent: "update",
            table: "budget",
            entity: e,
            ver: first.ops[0].ver,
            set: { amount: "3000" },
            valid_from: "2026-12-01",
            valid_to: "2026-12-20",
          },
        ],
        "3000 for December",
      );
      const made = await confirmDeletion(s.store, {
        slot: await slotId(),
        table: await compiled("budget"),
        row: e,
        sources: [await sourceOf("3000 for December")],
        actor: USER,
        now: now(),
      });
      const declared = await w(
        [
          {
            intent: "insert",
            table: "lunches",
            set: { amount: "12" },
            premises: [{ table: "budget", entity: e, ver: second.ops[0].ver }],
          },
        ],
        "12, within the budget",
      );
      const decls = await s.store.read((tx) =>
        tx.query("SELECT state, reason, since::int FROM premise_decls WHERE op = $1", [
          declared.seq,
        ]),
      );
      expect(decls.rows).toEqual([{ state: "changed", reason: "deleted", since: made.self }]);
    },
    T,
  );
});

// The refusal's edges: a `ver` taken by fallback; one op of several; a write with the `ver` read
// after the deletion judged against later writes as ever; a cancellation as a version; several
// deletions named once each, in order; a version seen at the deletion itself not refused.
describe("a write with a version seen before a deletion: the edges", () => {
  const D1 = `pi_${"7".repeat(16)}`;
  const D2 = `pi_${"8".repeat(16)}`;
  const thrownBy = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      return e as { code: string; detail: Record<string, unknown> };
    }
    return undefined;
  };
  /** A lunch of 45, corrected to 35; its row and the correction's receipt. */
  const lunch = async () => {
    const r1 = await w(
      [{ intent: "insert", table: "lunches", set: { amount: "45" } }],
      "lunch was 45",
    );
    const row = r1.ops[0].target.row as string;
    const r2 = await w(
      [{ intent: "correct", table: "lunches", row, set: { amount: "35" } }],
      "no, lunch was 35",
    );
    return { row, r2 };
  };
  const del = async (row: string, text: string, id?: string) =>
    confirmDeletion(s.store, {
      slot: await slotId(),
      table: await compiled("lunches"),
      row,
      sources: [await sourceOf(text)],
      actor: USER,
      now: now(),
      ...(id !== undefined ? { id } : {}),
    });

  it(
    "a ver taken by fallback, from a read before the deletion: refused",
    async () => {
      const { row } = await lunch();
      await query(s.store, ctx(), { table: "lunches" });
      await del(row, "no, lunch was 35");
      const e = await thrownBy(
        w([{ intent: "update", table: "lunches", row, set: { amount: "40" } }], "lunch was 40"),
      );
      expect([e?.detail["reason"], e?.detail["param"], e?.detail["deletions"]]).toEqual([
        "not_implemented",
        "ops/0/ver",
        [D1],
      ]);
    },
    T,
  );

  it(
    "several ops: the refusal names the op whose version is before the deletion",
    async () => {
      const { row, r2 } = await lunch();
      const other = await w([{ intent: "insert", table: "lunches", set: { amount: "9" } }], "9");
      await del(row, "no, lunch was 35");
      const e = await thrownBy(
        w(
          [
            {
              intent: "update",
              table: "lunches",
              row: other.ops[0].target.row,
              ver: other.ops[0].ver,
              set: { amount: "10" },
            },
            { intent: "update", table: "lunches", row, ver: r2.ops[0].ver, set: { amount: "40" } },
          ],
          "10 and 40",
        ),
      );
      expect([e?.detail["param"], e?.detail["deletions"]]).toEqual(["ops/1/ver", [D1]]);
    },
    T,
  );

  it(
    "a ver read at the deletion itself is not refused, and a later write still makes it a candidate",
    async () => {
      const { row } = await lunch();
      const made = await del(row, "no, lunch was 35");
      const read = await query(s.store, ctx(), { table: "lunches" });
      // The version seen is the deletion's own: not earlier than it (`>`, not `>=`).
      expect((read.rows[0] as Any).ver).toBe(`v${made.self}.0`);
      await w(
        [
          {
            intent: "update",
            table: "lunches",
            row,
            ver: (read.rows[0] as Any).ver,
            set: { amount: "50" },
          },
        ],
        "lunch was 50",
      );
      const r = await w(
        [
          {
            intent: "update",
            table: "lunches",
            row,
            ver: (read.rows[0] as Any).ver,
            set: { amount: "40" },
          },
        ],
        "lunch was 40",
      );
      expect(r.ops[0].fields.amount.result).toBe("candidate");
    },
    T,
  );

  it(
    "a cancellation is a version of the row; the deletion and its cancellation named once",
    async () => {
      const { row, r2 } = await lunch();
      const input = {
        slot: await slotId(),
        table: await compiled("lunches"),
        row,
        sources: [await sourceOf("no, lunch was 35")],
        actor: USER,
        now: now(),
      };
      await confirmDeletion(s.store, input);
      const back = await cancelDeletion(s.store, { ...input, now: now() });
      const read = await query(s.store, ctx(), { table: "lunches" });
      expect((read.rows[0] as Any).ver).toBe(`v${back.self}.0`);
      const e = await thrownBy(
        w(
          [{ intent: "update", table: "lunches", row, ver: r2.ops[0].ver, set: { amount: "40" } }],
          "lunch was 40",
        ),
      );
      expect(e?.detail["deletions"]).toEqual([D1]);
    },
    T,
  );

  it(
    "a deletion, its cancellation and another deletion after the version seen: each named once, in order",
    async () => {
      const { row, r2 } = await lunch();
      const r3 = await w(
        [{ intent: "update", table: "lunches", row, ver: r2.ops[0].ver, set: { amount: "30" } }],
        "no, it was 30",
      );
      const first = {
        slot: await slotId(),
        table: await compiled("lunches"),
        row,
        sources: [await sourceOf("no, it was 30")],
        actor: USER,
        now: now(),
        id: D2,
      };
      await confirmDeletion(s.store, first);
      await cancelDeletion(s.store, { ...first, now: now() });
      // The same words deleted again, another deletion: it changes the row (30 back to 35).
      await del(row, "no, it was 30", D1);
      const e = await thrownBy(
        w(
          [{ intent: "update", table: "lunches", row, ver: r3.ops[0].ver, set: { amount: "40" } }],
          "lunch was 40",
        ),
      );
      expect(e?.detail["deletions"]).toEqual([D2, D1]);
    },
    T,
  );
});
