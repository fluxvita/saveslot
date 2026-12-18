// Which rows a deletion confirmation or cancellation is held to its results on, in a replay from
// empty storage after deletions are carried out (03-deletion «The version table when a deletion is executed», "replay"): a
// result block a deletion event gives a row is changed in the live log (a value it gives with its
// sources; on a state table, its gaps; else its outcome, said deleted), and the replay must stop at
// that event where the row is held, and must not where it is relaxed (a later deletion settles it
// again, and the replay gives the live tables). A result dropped on a row with a contribution block
// cleared ahead, case (2), is not held to staying as it is: the replay goes on, and the comparison
// of the tables after it finds the difference. Without the change, every case replays to the live
// tables. Fictional names.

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
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 240_000;
const TENANT = `tn_${"9".repeat(26)}`;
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
/** Previews and confirms the deletion of the sources said as `texts`: its ID and seq. */
const deleteSaid = async (texts: readonly string[]): Promise<{ id: string; seq: number }> => {
  const sources = await Promise.all(texts.map(sourceId));
  const { binding } = await previewDeletion(s.store, { sources });
  const r: Any = await confirmDeletion(s.store, anchor, ctx(), {
    binding,
    handle: `dc_${++handles}`,
  });
  return { id: r.deletion.id as string, seq: r.seq as number };
};
const verOf = async (table: string, id: string): Promise<string> => {
  const r: Any = await query(s.store, ctx(), { table, include_revoked: true } as never);
  return (r.rows as Any[]).find((x) => JSON.stringify(x).includes(id))?.ver as string;
};
const upd = (q: string, params: unknown[]) =>
  s.store.write(async (tx: Any) => {
    await tx.query(q, params as never);
  });
/** The replay against the live tables: its mismatches, or where it stopped. */
const replay = async (): Promise<unknown[] | string> => {
  await scratch.reset();
  try {
    return [...(await reconcileLog({ live: s.store, scratch: scratch.store })).mismatches];
  } catch (e) {
    return String((e as Error).message);
  }
};

/**
 * Changes what deletion event `seq` gives `rowId`, keeping the event valid. `change`: one result
 * block, a value it gives with its sources; on a state table, its gaps; else its outcome, said
 * deleted (every level but the third checks these). `drop`: every result block of the row, which
 * is then touched and not listed (only the first level checks that it does not change). What it did.
 */
const tamper = async (seq: number, rowId: string, how: Tamper = "change"): Promise<string> => {
  const t = await rows(
    "SELECT path, body FROM log_content WHERE seq = $1 AND path LIKE 'results/%/target' AND body IS NOT NULL",
    [seq],
  );
  const hit = t.find((x) => {
    const b = JSON.parse(x["body"] as string);
    return (b.row ?? b.entity) === rowId;
  });
  if (hit === undefined) throw new Error(`event ${seq} gives no result for ${rowId}`);
  const n = (hit["path"] as string).split("/")[1];
  if (how === "drop") {
    await upd("DELETE FROM log_content WHERE seq = $1 AND path LIKE $2", [seq, `results/${n}/%`]);
    return "dropped";
  }
  const f = await rows(
    "SELECT path, body FROM log_content WHERE seq = $1 AND path LIKE $2 AND body IS NOT NULL ORDER BY path",
    [seq, `results/${n}/fields/%`],
  );
  const valued = f.find((x) => (JSON.parse(x["body"] as string).sources ?? []).length > 0);
  if (valued !== undefined) {
    const b = JSON.parse(valued["body"] as string);
    b.value = "changed";
    await upd("UPDATE log_content SET body = $1 WHERE seq = $2 AND path = $3", [
      JSON.stringify(b),
      seq,
      valued["path"],
    ]);
    return "value";
  }
  const ex = await rows(
    "SELECT body FROM log_content WHERE seq = $1 AND path = $2 AND body IS NOT NULL",
    [seq, `results/${n}/existence`],
  );
  if (ex[0] !== undefined) {
    const b = JSON.parse(ex[0]["body"] as string);
    b.gaps = [{ from: "1900-01-01", to: "1900-01-02" }];
    await upd("UPDATE log_content SET body = $1 WHERE seq = $2 AND path = $3", [
      JSON.stringify(b),
      seq,
      `results/${n}/existence`,
    ]);
    return "gaps";
  }
  const b = JSON.parse(hit["body"] as string);
  if (b.outcome === "deleted") throw new Error(`event ${seq} gives ${rowId} nothing to change`);
  b.outcome = "deleted";
  await upd("UPDATE log_content SET body = $1 WHERE seq = $2 AND path = $3", [
    JSON.stringify(b),
    seq,
    hit["path"],
  ]);
  return "outcome";
};

let rowA = "";
let rowB = "";
let entA = "";
let entB = "";
const B = (entity: string, from: string, to: string | null, amount: string) => ({
  intent: "update",
  table: "budget",
  entity,
  valid_from: from,
  ...(to === null ? {} : { valid_to: to }),
  set: { amount },
});
/** Timeless: insert 20 (by `a`), correct to 35 (by `b`), undo the correction (by `c`): the row. */
const undoCarried = async (a: string | string[], b: string, c: string): Promise<string> => {
  const x = await w([{ intent: "insert", table: "lunches", set: { amount: "20" } }], a);
  const row = x.ops[0].target.row as string;
  const y = await w([{ intent: "correct", table: "lunches", row, set: { amount: "35" } }], b);
  await w(
    [{ table: "lunches", row, ver: await verOf("lunches", row), revert: { undo: y.seq } }],
    c,
  );
  return row;
};
/** State: insert 5000 from October (A); 4000 on its first half (B). */
const stateTwo = async () => {
  const a = await w(
    [{ intent: "insert", table: "budget", valid_from: "2026-10-01", set: { amount: "5000" } }],
    "A",
  );
  entA = a.ops[0].target.entity;
  await w([B(entA, "2026-10-01", "2026-10-15", "4000")], "B");
};
/** Two state entities; one write sets a stretch on each (Q2). */
const twoEntities = async () => {
  const a = await w(
    [{ intent: "insert", table: "budget", valid_from: "2026-10-01", set: { amount: "5000" } }],
    "Q0",
  );
  entA = a.ops[0].target.entity;
  const b = await w(
    [{ intent: "insert", table: "budget", valid_from: "2026-10-01", set: { amount: "7000" } }],
    "Q1",
  );
  entB = b.ops[0].target.entity;
  await w(
    [B(entA, "2026-10-05", "2026-10-15", "4000"), B(entB, "2026-10-05", "2026-10-15", "6000")],
    "Q2",
  );
};
/** Two timeless rows, each with an undo carrying its first value; the first row's insert by two pieces. */
const twoRows = async () => {
  rowA = await undoCarried(["G1a", "G1b"], "G2", "G3 undo");
  rowB = await undoCarried("H0", "H1", "H2 undo");
};

/** Held, relaxed (replays to the live tables), or the tables found differing after the replay. */
type Held = "held" | "relaxed" | `differs: ${string}`;
type Tamper = "change" | "drop";
interface Case {
  readonly setup: () => Promise<void>;
  readonly deletes: readonly (readonly string[])[];
  readonly cancels?: readonly number[];
  readonly exec: readonly number[];
  /** [the deletion (its index) or the cancellation whose result is changed, the row, expected]. */
  readonly tampers: readonly (readonly [number | "cancel", () => string, Held, Tamper?])[];
}
const A = () => entA;
const A2 = () => entB;
const L = () => rowA;
const L2 = () => rowB;
const cases: Record<string, Case> = {
  // The blocks are in the deletion's own positions: one deletion carried out.
  "an interval block in the deletion's own positions": {
    setup: async () => {
      const a = await w(
        [{ intent: "insert", table: "budget", valid_from: "2026-10-01", set: { amount: "5000" } }],
        "V0",
      );
      entA = a.ops[0].target.entity;
      await w([B(entA, "2026-10-10", null, "4000")], "V1");
      await w(
        [{ intent: "correct", table: "budget", entity: entA, set: { amount: "4500" } }],
        "V2",
      );
    },
    deletes: [["V1"]],
    exec: [0],
    // Blocks of the row are cleared ahead (all in the deletion's own positions): case (2), held to
    // the stretches its result lists, its gaps and its outcome, so a value changed there stops the
    // replay; not to the row touched and not listed staying as it is, so a result dropped does not
    // (the row before the confirmation is not the one it first met). The tables compared after a
    // replay are what catches the dropped result: the deletion's versions, the blocks' deps, and
    // the latest operation on the result's table (its only result gone, the deletion no longer
    // touches it).
    tampers: [
      [0, A, "held"],
      [0, A, "differs: block_deps, deletion_versions, table_activity", "drop"],
    ],
  },
  "a write-back's blocks in the deletion's own positions": {
    setup: async () => {
      rowA = await undoCarried("U0", "U1", "U2 undo");
    },
    deletes: [["U0"]],
    exec: [0],
    // As above: case (2), the dropped result not seen at the event; the comparison after the
    // replay finds the deletion's versions, and the latest operation on its table, differing.
    tampers: [
      [0, L, "held"],
      [0, L, "differs: deletion_versions, table_activity", "drop"],
    ],
  },
  // The second level: at the later deletion, the earlier one's restatement on the row is cleared
  // ahead (by the later one's own tombstone). Live nothing changes there, so the later deletion
  // gives the row no result: it is touched and not listed, and in the replay it changes there. It
  // replays as it is only because the second level does not hold it to staying as it is; at the
  // first level it stops (the rows of the first level above, their results dropped, stop).
  "a stale judgement, the later carried out": {
    setup: async () => {
      const a = await w([{ intent: "insert", table: "lunches", set: { amount: "10" } }], "A0");
      rowA = a.ops[0].target.row;
      await w(
        [{ intent: "correct", table: "lunches", row: rowA, set: { amount: "20" } }],
        ["A1a", "A1b"],
      );
      await w([{ intent: "correct", table: "lunches", row: rowA, set: { amount: "10" } }], "A2");
    },
    deletes: [["A1a"], ["A1b"]],
    exec: [1],
    tampers: [],
  },
  // Blocks cleared by a deletion confirmed before the later one: the later held, the earlier not.
  "a state entity, both carried out": {
    setup: stateTwo,
    deletes: [["B"], ["A"]],
    exec: [0, 1],
    tampers: [
      [1, A, "held"],
      [0, A, "relaxed"],
    ],
  },
  "a state entity, both carried out, the later first": {
    setup: stateTwo,
    deletes: [["B"], ["A"]],
    exec: [1, 0],
    tampers: [
      [1, A, "held"],
      [0, A, "relaxed"],
    ],
  },
  "a state entity, the later alone carried out": {
    setup: stateTwo,
    deletes: [["B"], ["A"]],
    exec: [1],
    tampers: [
      [1, A, "held"],
      [0, A, "relaxed"],
    ],
  },
  // Only the earlier carried out: no later deletion touches the row; both held.
  "a state entity, the earlier alone carried out": {
    setup: stateTwo,
    deletes: [["B"], ["A"]],
    exec: [0],
    tampers: [
      [1, A, "held"],
      [0, A, "held"],
    ],
  },
  // The later deletion lists only blocks the earlier lists, and the earlier's restatement.
  "the later lists only the earlier's blocks and restatement, both carried out": {
    setup: async () => {
      rowA = await undoCarried(["L1a", "L1b"], "L2", "L3 undo");
    },
    deletes: [["L1a"], ["L1b"]],
    exec: [0, 1],
    tampers: [
      [1, L, "held"],
      [0, L, "relaxed"],
    ],
  },
  "the later lists only the earlier's blocks and restatement, the later alone carried out": {
    setup: async () => {
      rowA = await undoCarried(["L1a", "L1b"], "L2", "L3 undo");
    },
    deletes: [["L1a"], ["L1b"]],
    exec: [1],
    tampers: [
      [1, L, "held"],
      [0, L, "relaxed"],
    ],
  },
  "the later lists only the earlier's blocks and restatement, the earlier alone carried out": {
    setup: async () => {
      rowA = await undoCarried(["L1a", "L1b"], "L2", "L3 undo");
    },
    deletes: [["L1a"], ["L1b"]],
    exec: [0],
    tampers: [
      [1, L, "held"],
      [0, L, "held"],
    ],
  },
  // Another row's block: the later deletion touches the second entity only.
  "another entity's block, the later alone carried out": {
    setup: twoEntities,
    deletes: [["Q2"], ["Q1"]],
    exec: [1],
    tampers: [
      [0, A, "held"],
      [0, A2, "relaxed"],
    ],
  },
  "another entity's block, both carried out": {
    setup: twoEntities,
    deletes: [["Q2"], ["Q1"]],
    exec: [0, 1],
    tampers: [
      [0, A, "held"],
      [0, A2, "relaxed"],
      [1, A2, "held"],
    ],
  },
  // An event restating an item on each of two rows; the later deletion touches the first only and
  // lists the event's restatement of it.
  "a shared event, the later alone carried out": {
    setup: twoRows,
    deletes: [["G1a", "H0"], ["G1b"]],
    exec: [1],
    tampers: [
      [0, L2, "held"],
      [0, L, "relaxed"],
      [1, L, "held"],
    ],
  },
  // Both carried out: the second row has blocks the event's own tombstone cleared, and the event's
  // cleared restatement cannot tell its row, so the second row is relaxed too (the width the spec
  // states, 03-deletion «The version table when a deletion is executed»: "(3) is wider than its reason in one place").
  "a shared event, both carried out: the second row relaxed too": {
    setup: twoRows,
    deletes: [["G1a", "H0"], ["G1b"]],
    exec: [0, 1],
    tampers: [
      [0, L2, "relaxed"],
      [0, L, "relaxed"],
      [1, L, "held"],
    ],
  },
  "a shared event, both carried out, the later first: the second row relaxed too": {
    setup: twoRows,
    deletes: [["G1a", "H0"], ["G1b"]],
    exec: [1, 0],
    tampers: [
      [0, L2, "relaxed"],
      [0, L, "relaxed"],
      [1, L, "held"],
    ],
  },
  // An earlier event's restatement on another row cleared by a later deletion: the event between,
  // on this row only, does not touch that row's earlier event, and is held.
  "an earlier event on another row whose restatement a later deletion clears": {
    setup: async () => {
      rowB = await undoCarried(["K1a", "K1b"], "K2", "K3 undo");
      const x = await w([{ intent: "insert", table: "lunches", set: { amount: "20" } }], "J0");
      rowA = x.ops[0].target.row;
      await w([{ intent: "correct", table: "lunches", row: rowA, set: { amount: "35" } }], "J1");
    },
    // The first restates the undo on the other row; the second deletes this row's correction; the
    // third lists the first's restatement.
    deletes: [["K1a"], ["J1"], ["K1b"]],
    exec: [1, 2],
    tampers: [[1, L, "held"]],
  },
  "an earlier event on another row whose restatement a later deletion clears, the later first": {
    setup: async () => {
      rowB = await undoCarried(["K1a", "K1b"], "K2", "K3 undo");
      const x = await w([{ intent: "insert", table: "lunches", set: { amount: "20" } }], "J0");
      rowA = x.ops[0].target.row;
      await w([{ intent: "correct", table: "lunches", row: rowA, set: { amount: "35" } }], "J1");
    },
    deletes: [["K1a"], ["J1"], ["K1b"]],
    exec: [2, 1],
    tampers: [[1, L, "held"]],
  },
  // An earlier deletion touching two rows, its restatement on the first cleared by a later one:
  // at an event between them touching only the second row, the second row is relaxed too when a
  // block of it is cleared ahead (the width the spec states, 03-deletion «The version table when a deletion is executed»:
  // a cleared restatement cannot tell its row); with that event not carried out, it is held.
  "an earlier deletion on two rows, the event between on the second, both later ones carried out": {
    setup: async () => {
      rowA = await undoCarried(["G1a", "G1b"], "G2", "G3 undo");
      rowB = await undoCarried("H0", "H1", "H2 undo");
      await w([{ intent: "correct", table: "lunches", row: rowB, set: { place: "y" } }], "H4");
    },
    deletes: [["G1a", "H0"], ["H4"], ["G1b"]],
    exec: [1, 2],
    tampers: [[1, L2, "relaxed"]],
  },
  "an earlier deletion on two rows, the event between on the second, the last alone carried out": {
    setup: async () => {
      rowA = await undoCarried(["G1a", "G1b"], "G2", "G3 undo");
      rowB = await undoCarried("H0", "H1", "H2 undo");
      await w([{ intent: "correct", table: "lunches", row: rowB, set: { place: "y" } }], "H4");
    },
    deletes: [["G1a", "H0"], ["H4"], ["G1b"]],
    exec: [2],
    tampers: [[1, L2, "held"]],
  },
  // An earlier event's restatement cleared by a later deletion, the event between restating
  // nothing on the row.
  "an earlier restatement cleared by a later deletion, the middle one carried out alone": {
    setup: async () => {
      rowA = await undoCarried(["Y1a", "Y1b"], "Y2", "Y3 undo");
      await w([{ intent: "correct", table: "lunches", row: rowA, set: { place: "y" } }], "P1");
    },
    deletes: [["Y1a"], ["P1"], ["Y1b"]],
    exec: [2],
    tampers: [
      [1, L, "relaxed"],
      [2, L, "held"],
      [0, L, "relaxed"],
    ],
  },
  "an earlier restatement cleared by a later deletion, the first two carried out": {
    setup: async () => {
      rowA = await undoCarried(["Y1a", "Y1b"], "Y2", "Y3 undo");
      await w([{ intent: "correct", table: "lunches", row: rowA, set: { place: "y" } }], "P1");
    },
    deletes: [["Y1a"], ["P1"], ["Y1b"]],
    exec: [0, 1],
    tampers: [
      [1, L, "held"],
      [2, L, "held"],
      [0, L, "relaxed"],
    ],
  },
  // A restated item given back unchanged: two updates from the same day, a correction with the
  // default interval resting on both; the first update's words deleted.
  "an item given back unchanged": {
    setup: async () => {
      const a = await w(
        [{ intent: "insert", table: "budget", valid_from: "2026-10-01", set: { amount: "5000" } }],
        "V0",
      );
      entA = a.ops[0].target.entity;
      await w([B(entA, "2026-10-10", null, "4000")], "V1");
      await w([B(entA, "2026-10-10", null, "4100")], "V1b");
      await w(
        [{ intent: "correct", table: "budget", entity: entA, set: { amount: "4500" } }],
        "V2",
      );
    },
    deletes: [["V1"]],
    exec: [0],
    tampers: [[0, A, "held"]],
  },
  // Cancellations: the later cancelled and the earlier carried out; the earlier cancelled and the
  // later carried out.
  "the later cancelled, the earlier carried out": {
    setup: stateTwo,
    deletes: [["B"], ["A"]],
    cancels: [1],
    exec: [0],
    tampers: [
      [0, A, "held"],
      [1, A, "held"],
      ["cancel", A, "held"],
    ],
  },
  "the earlier cancelled, the later carried out": {
    setup: stateTwo,
    deletes: [["B"], ["A"]],
    cancels: [0],
    exec: [1],
    tampers: [
      [0, A, "relaxed"],
      [1, A, "held"],
      ["cancel", A, "held"],
    ],
  },
};

const fresh = async () => {
  await s.reset();
  minute = 0;
  handles = 0;
  ik = 0;
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  dir = mkdtempSync(join(tmpdir(), "saveslot-replay-held-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version: null, timezone: "UTC", tables: [LUNCH, BUDGET] },
  });
};
/** Plays a case; the seq of each deletion and of the cancellation, if any. */
const play = async (c: Case) => {
  await fresh();
  await c.setup();
  const ds: { id: string; seq: number }[] = [];
  for (const texts of c.deletes) ds.push(await deleteSaid(texts));
  for (const i of c.cancels ?? []) {
    await resolve(
      s.store,
      ctx(),
      { id: ds[i]?.id, decision: "cancel" } as never,
      { anchor } as never,
    );
  }
  for (const i of c.exec) {
    await executeDeletion(s.store, anchor, {
      tenant: TENANT as never,
      id: ds[i]?.id as string,
      now: now(),
    });
  }
  const cancelled = (
    await rows("SELECT max(seq)::int AS seq FROM log_events WHERE type = 'deletion.cancelled'")
  )[0]?.["seq"] as number | null;
  return { ds, cancelled };
};

beforeAll(async () => {
  s = await openReusable("saveslot-replay-held-");
  scratch = await openReusable("saveslot-replay-held-scratch-");
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
}, T);
afterEach(() => {
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

describe("which rows a deletion event is held to its results on, in a replay", () => {
  for (const [name, c] of Object.entries(cases)) {
    it(
      `${name}: replays as it is; each result changed stops the replay at its event only where held`,
      async () => {
        await play(c);
        expect(await replay()).toEqual([]);
        for (const [which, row, expected, how] of c.tampers) {
          const { ds, cancelled } = await play(c);
          const at = which === "cancel" ? (cancelled as number) : (ds[which]?.seq as number);
          await tamper(at, row(), how);
          const r = await replay();
          // Held: the replay stops at the event. Relaxed: it replays to the live tables. Else the
          // tables the comparison after the replay finds differing.
          const got: Held | string =
            typeof r === "string" && r.startsWith(`apply stopped at seq ${at}:`)
              ? "held"
              : Array.isArray(r) && r.length === 0
                ? "relaxed"
                : Array.isArray(r)
                  ? `differs: ${[...new Set(r.map((m) => (m as { table: string }).table))].sort().join(", ")}`
                  : r;
          expect([which, how ?? "change", got]).toEqual([which, how ?? "change", expected]);
        }
      },
      T,
    );
  }
});
