// A replay from empty storage after deletions are carried out (03-deletion «The version table when a deletion is executed»,
// «Replay»; 09 §3.2): the log carries every tombstone already, so a write or a deletion event meets
// items whose blocks were there when it was first applied and are cleared now. Each shape is
// written, its deletions confirmed (some cancelled), carried out in the order given, and replayed
// into an empty storage twice, the whole log in one batch and one operation per batch: both give
// the live tables (K12). Fictional names.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  previewDeletion,
  query,
  type ReadTx,
  reconcileLog,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 240_000;
const TENANT = `tn_${"8".repeat(26)}`;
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

let s: ReusableStore;
let scratch: ReusableStore;
let dir: string | undefined;
let anchor: AnchorStore;
let minute = 0;
let ik = 0;
const now = () =>
  `2026-11-10T${String(8 + Math.floor(++minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}:00.000Z`;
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
/** A write said by one piece of evidence or several. */
const w = (ops: unknown[], evidence: string | string[]): Promise<Any> =>
  write(s.store, ctx(), {
    sv: 1,
    idempotency_key: `k-${++ik}`,
    evidence: (Array.isArray(evidence) ? evidence : [evidence]).map((text) => ({
      kind: "user_message",
      text,
    })),
    ops,
  });
const rows = async (q: string, params: unknown[] = []) =>
  (await s.store.read((tx: ReadTx) => tx.query(q, params as never))).rows as Record<
    string,
    unknown
  >[];
const sourceId = async (text: string) =>
  (
    await rows(
      `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
       WHERE c.path = 'text' AND c.body LIKE $1`,
      [`%${JSON.stringify(text)}%`],
    )
  )[0]?.["source_id"] as string;
let handles = 0;
/** Previews and confirms the deletion of the sources said as `texts`: its ID. */
const deleteSaid = async (texts: readonly string[]): Promise<string> => {
  const sources = await Promise.all(texts.map(sourceId));
  const { binding } = await previewDeletion(s.store, { sources });
  const r: Any = await confirmDeletion(s.store, anchor, ctx(), {
    binding,
    handle: `dc_${++handles}`,
  });
  return r.deletion.id as string;
};
const cancel = (id: string) =>
  resolve(s.store, ctx(), { id, decision: "cancel" } as never, { anchor } as never);
const execute = (id: string) =>
  executeDeletion(s.store, anchor, { tenant: TENANT as never, id, now: now() });
const verOf = async (table: string, id: string): Promise<string> => {
  const r: Any = await query(s.store, ctx(), { table, include_revoked: true } as never);
  return (r.rows as Any[]).find((x) => JSON.stringify(x).includes(id))?.ver as string;
};
/** The live tables against a replay from empty storage, in one batch and one operation per batch. */
const replays = async () => {
  const out: Record<string, unknown> = {};
  for (const batch of [undefined, 1]) {
    await scratch.reset();
    const r = await reconcileLog({
      live: s.store,
      scratch: scratch.store,
      ...(batch !== undefined ? { batch } : {}),
    });
    out[batch === undefined ? "whole" : "batch1"] = r.mismatches;
  }
  return out;
};

let row = "";
let row2 = "";
let entity = "";
const B = (from: string, to: string | null, amount: string) => ({
  intent: "update",
  table: "budget",
  entity,
  valid_from: from,
  ...(to === null ? {} : { valid_to: to }),
  set: { amount },
});
/** Timeless: insert 20 (by `a`), correct to 35 (by `b`), undo the correction (by `c`). */
const undoCarried = (a: string | string[], b: string, c: string) => async () => {
  const x = await w([{ intent: "insert", table: "lunches", set: { amount: "20" } }], a);
  row = x.ops[0].target.row;
  const y = await w([{ intent: "correct", table: "lunches", row, set: { amount: "35" } }], b);
  await w(
    [{ table: "lunches", row, ver: await verOf("lunches", row), revert: { undo: y.seq } }],
    c,
  );
};
/** State: insert 5000 from October; 4000 on the first half of October. */
const stateTwo = async () => {
  const a = await w(
    [{ intent: "insert", table: "budget", valid_from: "2026-10-01", set: { amount: "5000" } }],
    "A",
  );
  entity = a.ops[0].target.entity;
  await w([B("2026-10-01", "2026-10-15", "4000")], "B");
};

interface Shape {
  readonly setup: () => Promise<void>;
  /** Each deletion: the evidence it deletes. */
  readonly deletes: readonly (readonly string[])[];
  /** The deletions cancelled once all are confirmed. */
  readonly cancels?: readonly number[];
  /** Writes on the row after the deletions and before any is carried out. */
  readonly after?: () => Promise<void>;
  /** Each order the deletions are carried out in (a fresh store each). */
  readonly orders: readonly (readonly number[])[];
}

const shapes: Record<string, Shape> = {
  // One deletion: a state update whose interval a later correction's default interval rests on;
  // the update's interval block is cleared while the correction's value block is not.
  "an interval block cleared alone (one deletion)": {
    setup: async () => {
      const a = await w(
        [{ intent: "insert", table: "budget", valid_from: "2026-10-01", set: { amount: "5000" } }],
        "V0",
      );
      entity = a.ops[0].target.entity;
      await w([B("2026-10-10", null, "4000")], "V1");
      await w([{ intent: "correct", table: "budget", entity, set: { amount: "4500" } }], "V2");
    },
    deletes: [["V1"]],
    orders: [[0]],
  },
  // One deletion: the insert's words, an undo having carried the insert's value back: the
  // write-back's own blocks are cleared, and the deletion restates it as having no value.
  "a write-back whose own blocks are cleared, restated as no value (one deletion)": {
    setup: undoCarried("U0", "U1", "U2 undo"),
    deletes: [["U0"]],
    orders: [[0]],
  },
  // The insert's two pieces of evidence deleted apart; the later deletion lists the earlier one's
  // restatement of the write-back.
  "an earlier deletion's own restatement cleared by a later one": {
    setup: undoCarried(["L1a", "L1b"], "L2", "L3 undo"),
    deletes: [["L1a"], ["L1b"]],
    orders: [[1], [0, 1], [1, 0]],
  },
  // A correction back to the first value; the middle write's two pieces of evidence deleted apart:
  // live nothing changes at the later deletion, in the replay the row changes there.
  "a stale judgement until the later deletion (timeless)": {
    setup: async () => {
      const a = await w([{ intent: "insert", table: "lunches", set: { amount: "10" } }], "A0");
      row = a.ops[0].target.row;
      await w(
        [{ intent: "correct", table: "lunches", row, set: { amount: "20" } }],
        ["A1a", "A1b"],
      );
      await w([{ intent: "correct", table: "lunches", row, set: { amount: "10" } }], "A2");
    },
    deletes: [["A1a"], ["A1b"]],
    orders: [[1], [0, 1], [1, 0]],
  },
  "a stale judgement until the later deletion (state)": {
    setup: async () => {
      const a = await w(
        [{ intent: "insert", table: "budget", valid_from: "2026-10-01", set: { amount: "5000" } }],
        "A0",
      );
      entity = a.ops[0].target.entity;
      await w([B("2026-10-01", null, "4000")], ["A1a", "A1b"]);
      await w([B("2026-10-01", null, "5000")], "A2");
    },
    deletes: [["A1a"], ["A1b"]],
    orders: [[1], [0, 1], [1, 0]],
  },
  // The later write deleted first, the insert next: the replay in batches meets the earlier
  // confirmation before the tombstone that cleared its blocks is in the scratch storage.
  "a state entity's later write and its insert deleted apart, every order": {
    setup: stateTwo,
    deletes: [["B"], ["A"]],
    orders: [[0, 1], [1, 0], [1], [0]],
  },
  "an undo chain: the corrected value's words, then the insert's": {
    setup: async () => {
      const a = await w([{ intent: "insert", table: "lunches", set: { amount: "10" } }], "M0");
      row = a.ops[0].target.row;
      await w([{ intent: "correct", table: "lunches", row, set: { amount: "20" } }], "M1");
      const c = await w(
        [{ intent: "correct", table: "lunches", row, set: { amount: "35" } }],
        "M2",
      );
      await w(
        [{ table: "lunches", row, ver: await verOf("lunches", row), revert: { undo: c.seq } }],
        "M3 undo",
      );
    },
    deletes: [["M1"], ["M0"]],
    orders: [[1]],
  },
  "the undo's words deleted first, then the corrected write's": {
    setup: async () => {
      const a = await w([{ intent: "insert", table: "lunches", set: { amount: "10" } }], "N0");
      row = a.ops[0].target.row;
      const c = await w(
        [{ intent: "correct", table: "lunches", row, set: { amount: "35" } }],
        "N1",
      );
      await w(
        [{ table: "lunches", row, ver: await verOf("lunches", row), revert: { undo: c.seq } }],
        "N2 undo",
      );
    },
    deletes: [["N2 undo"], ["N0"]],
    orders: [[1]],
  },
  "the carried write's three pieces of evidence deleted one by one": {
    setup: undoCarried(["Y1a", "Y1b", "Y1c"], "Y2", "Y3 undo"),
    deletes: [["Y1a"], ["Y1b"], ["Y1c"]],
    orders: [[2, 0]],
  },
  "the earlier deletion cancelled, the later carried out (an undo carried)": {
    setup: undoCarried(["L1a", "L1b"], "L2", "L3 undo"),
    deletes: [["L1a"], ["L1b"]],
    cancels: [0],
    orders: [[1]],
  },
  "a state undo carrying the insert's value, its two pieces of evidence deleted apart": {
    setup: async () => {
      const a = await w(
        [{ intent: "insert", table: "budget", valid_from: "2026-10-01", set: { amount: "5000" } }],
        ["S0a", "S0b"],
      );
      entity = a.ops[0].target.entity;
      const b = await w([B("2026-10-10", null, "4000")], "S1");
      await w(
        [{ table: "budget", entity, ver: await verOf("budget", entity), revert: { undo: b.seq } }],
        "S2 undo",
      );
    },
    deletes: [["S0a"], ["S0b"]],
    orders: [[1]],
  },
  "a state undo of a correction, the corrected write's words and the insert's": {
    setup: async () => {
      const a = await w(
        [{ intent: "insert", table: "budget", valid_from: "2026-10-01", set: { amount: "5000" } }],
        "T0",
      );
      entity = a.ops[0].target.entity;
      await w([B("2026-10-10", null, "4000")], "T1");
      const c = await w(
        [{ intent: "correct", table: "budget", entity, set: { amount: "4500" } }],
        "T2",
      );
      await w(
        [{ table: "budget", entity, ver: await verOf("budget", entity), revert: { undo: c.seq } }],
        "T3 undo",
      );
    },
    deletes: [["T1"], ["T0"]],
    orders: [[1]],
  },
  "two rows in one deletion, a later one touching only the first": {
    setup: async () => {
      await undoCarried(["G1a", "G1b"], "G2", "G3 undo")();
      const o = await w([{ intent: "insert", table: "lunches", set: { amount: "7" } }], "H0");
      row2 = o.ops[0].target.row;
      const c = await w(
        [{ intent: "correct", table: "lunches", row: row2, set: { amount: "8" } }],
        "H1",
      );
      await w(
        [
          {
            table: "lunches",
            row: row2,
            ver: await verOf("lunches", row2),
            revert: { undo: c.seq },
          },
        ],
        "H2 undo",
      );
    },
    deletes: [["G1a", "H0"], ["G1b"]],
    orders: [[0, 1]],
  },
  "three deletions, the first cancelled, the last carried out (an undo carried)": {
    setup: undoCarried(["Y1a", "Y1b", "Y1c"], "Y2", "Y3 undo"),
    deletes: [["Y1a"], ["Y1b"], ["Y1c"]],
    cancels: [0],
    orders: [[2]],
  },
  "three deletions, the middle cancelled, the others carried out (a default interval)": {
    setup: async () => {
      const a = await w(
        [{ intent: "insert", table: "budget", valid_from: "2026-10-01", set: { amount: "5000" } }],
        ["P0a", "P0b"],
      );
      entity = a.ops[0].target.entity;
      await w([B("2026-10-10", null, "4000")], "P1");
      await w([{ intent: "correct", table: "budget", entity, set: { amount: "4500" } }], "P2");
    },
    deletes: [["P1"], ["P0a"], ["P2"]],
    cancels: [1],
    orders: [[0, 2]],
  },
  "three deletions, the last cancelled, the others carried out (a state undo)": {
    setup: async () => {
      const a = await w(
        [{ intent: "insert", table: "budget", valid_from: "2026-10-01", set: { amount: "5000" } }],
        ["T0a", "T0b"],
      );
      entity = a.ops[0].target.entity;
      await w([B("2026-10-10", null, "4000")], "T1");
      const c = await w(
        [{ intent: "correct", table: "budget", entity, set: { amount: "4500" } }],
        "T2",
      );
      await w(
        [{ table: "budget", entity, ver: await verOf("budget", entity), revert: { undo: c.seq } }],
        "T3 undo",
      );
    },
    deletes: [["T1"], ["T0a"], ["T0b"]],
    cancels: [2],
    orders: [[0, 1]],
  },
  // Over the API: a state entity from November 5 (version C); 9000 from October on; 4000 on
  // November 1 to 3; a write over those days having seen C opens a conflict, and taking the previous
  // writes back C's: no value there, a gap of the entity. Deleting the 4000's words restates the
  // write-back, its interval block cleared: in a replay from empty storage, until the deletion's
  // event, 9000 shows through on those days.
  "a write-back of no value making a gap, restated (state)": {
    setup: async () => {
      const a = await w(
        [{ intent: "insert", table: "budget", valid_from: "2026-11-05", set: { amount: "5000" } }],
        "G0",
      );
      entity = a.ops[0].target.entity;
      const created = await verOf("budget", entity);
      await w([{ ...B("2026-10-01", null, "9000"), ver: created }], "G1");
      await w(
        [{ ...B("2026-11-01", "2026-11-03", "4000"), ver: await verOf("budget", entity) }],
        "G2",
      );
      const c = await w([{ ...B("2026-11-01", "2026-11-03", "7000"), ver: created }], "G3");
      const item = c.pending[0]?.id as string;
      expect(item).toBeDefined();
      await resolve(s.store, ctx(), {
        id: item,
        decision: "take_previous",
        item_ver: c.pending[0]?.item_ver,
      } as never);
    },
    deletes: [["G2"]],
    orders: [[0]],
  },
  // A timeless row is written again after its deletion is confirmed, before it is carried out. No
  // item of it is restated by the deletion (a write on a row an item of which a pending deletion
  // restates is not judged in this version, 07-scope-v1 §7): the insert, then a correction.
  "a correction after the deletion, before the tombstone": {
    setup: async () => {
      const x = await w([{ intent: "insert", table: "lunches", set: { amount: "20" } }], "W0");
      row = x.ops[0].target.row;
      await w([{ intent: "correct", table: "lunches", row, set: { amount: "35" } }], "W1");
    },
    deletes: [["W0"]],
    after: async () => {
      await w([{ intent: "correct", table: "lunches", row, set: { amount: "50" } }], "W9");
    },
    orders: [[0]],
  },
};

const fresh = async () => {
  await s.reset();
  minute = 0;
  handles = 0;
  ik = 0;
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  dir = mkdtempSync(join(tmpdir(), "saveslot-replay-cleared-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version: null, timezone: "UTC", tables: [LUNCH, BUDGET] },
  });
};

beforeAll(async () => {
  s = await openReusable("saveslot-replay-cleared-");
  scratch = await openReusable("saveslot-replay-cleared-scratch-");
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
}, T);
beforeEach(() => {
  minute = 0;
});
afterEach(() => {
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

describe("a replay from empty storage meets blocks cleared by tombstones later in the log", () => {
  for (const [name, shape] of Object.entries(shapes)) {
    for (const order of shape.orders) {
      it(
        `${name}, carried out [${order.join(", ")}]: the same tables, in one batch and one operation per batch`,
        async () => {
          await fresh();
          await shape.setup();
          const ids: string[] = [];
          for (const texts of shape.deletes) ids.push(await deleteSaid(texts));
          for (const i of shape.cancels ?? []) await cancel(ids[i] as string);
          await shape.after?.();
          for (const i of order) await execute(ids[i] as string);
          expect(await replays()).toEqual({ whole: [], batch1: [] });
        },
        T,
      );
    }
  }
});
