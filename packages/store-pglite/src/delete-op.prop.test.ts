// The deletion as the `delete` operation works it out and appends it (../kernel ops/deletion-plan.ts
// `planDeletionOf`, ops/deletion.ts `appendDeletion`), against judge's deletion replay
// (03-deletion «Definition of the result of a deletion»; 09-event-format §5.9): judged scenarios are written into storage as
// in apply-deletion.prop.test.ts, then one or two of the sources their writes cite are deleted.
//
// - The plan's replay of the row is judge's replay of the same records with the same deleted set;
//   its positions are those the `delete` module gives for them.
// - The event it appends has the blocks `encodeDeletion` gives judge's replay (the same ID, due
//   time and impact summary).
// - Applied: the version table and the source table are judge's replay, the blocks listed pending,
//   the deletion registered; replaying the log into an empty storage gives the same tables.
//
// - Then one of the deletions pending is cancelled, as `resolve` `cancel` works it out and appends
//   it (ops/deletion-cancel.ts): its replay of the row is the model of several deletions'
//   (`DeletionSessionForTests.cancel`), its event the blocks `encodeCancellation` gives that, and
//   applied, the version and source tables are that replay; replayed into an empty storage, the
//   same.
//
// A shape this version refuses (`not_implemented`, by kind) or judge refuses skips the sample and
// is counted. The order of the checks at confirmation and the sources' IDs are the fixed cases'
// (delete-op.test.ts): here the plan is worked out from the sources' seqs.

import { appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  ApplyError,
  appendCancellation,
  appendDeletion,
  appendOperation,
  applyEvents,
  createOpsContext,
  createTenant,
  deletionRow,
  encodeCancellation,
  encodeDeletion,
  eventsOf,
  executeDeletion,
  JudgeError,
  type NewEvent,
  planDeletionOf,
  positionsOf,
  type ReadTx,
  readCitations,
  readEvents,
  readPositionIndex,
  readTail,
  reconcileLog,
  takenAway,
  view,
  WriteError,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import {
  asWritten,
  COMPILED_V1,
  createSlotEvents,
  type Decision,
  DeletionSessionForTests,
  deletionReplayForTests,
  eventsOfSteps,
  judged,
  ListedUnknownForTests,
  previewRows,
  restatedAloneForTests,
  SLOT,
  scenario,
  shape,
  withConfirmations,
} from "@fluxvita/saveslot-kernel/testing";
import type { Op, TableSchema } from "@fluxvita/saveslot-reference";
import { EVENT, propRuns, STATE } from "@fluxvita/saveslot-reference/testing";
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PgliteTenantStore } from "./backend.ts";
import { confirmationsOver } from "./testing/confirmed-entries.fixture.ts";
import { openReusable, type ReusableStore, snapshot } from "./testing/reusable-store.fixture.ts";

vi.setConfig({ testTimeout: 600_000 });
fc.configureGlobal({ interruptAfterTimeLimit: 550_000, markInterruptAsFailure: true });

const RUNS = propRuns(40);
const SEED = process.env["PROP_SEED"] === undefined ? undefined : Number(process.env["PROP_SEED"]);

/** What a history searched for what only the deleted requests said may hold besides its writes. */
const DECIDED = [
  "take_previous",
  "undo",
  "take_candidate",
  "keep_effective",
  "confirm",
  "reject",
  "revoke",
];
/** The histories so searched: one with each of these in turn, then one that restates; each twice. */
const MARKED_KINDS = DECIDED.length + 1;
const MARKED_RUNS = Math.max(2 * MARKED_KINDS, propRuns(2 * MARKED_KINDS));
/** One whose later deletion, its list cut, leaves a mark (the check of the search). */
const CUT_SEED = 1731;

const TENANT = `tn_${"8".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const ROW = `r_${"6".repeat(26)}`;
const ENTITY = `e_${"7".repeat(26)}`;
const FILLER = `e_${"9".repeat(26)}`;
const DECOY = { state: `e_${"5".repeat(26)}`, event: `r_${"5".repeat(26)}` };
/** The decoy row's evidence: never deleted, so nothing of the decoy may be listed. */
const DECOY_SOURCE = 7;

const fields = [
  { id: "f2", name: "b", type: "text", required: true, description: "b" },
  { id: "f3", name: "c", type: "text", description: "c" },
];
const COMPILED = {
  ...COMPILED_V1,
  tables: [
    {
      id: "t1",
      name: "rows",
      kind: "base",
      description: "rows",
      time: { type: "none" },
      physical: { table: "t_t1_v1" },
      fields,
    },
    {
      id: "t2",
      name: "entities",
      kind: "base",
      description: "entities over time",
      time: { type: "state", granularity: "date" },
      physical: { table: "t_t2_v1" },
      fields,
    },
  ],
};
const CHANGES = [
  { target: { slot: true }, change: "create_slot" },
  { target: { table: "t1" }, change: "add_table" },
  { target: { table: "t2" }, change: "add_table" },
].map((c) => ({
  ...c,
  class: "create",
  compatible_with_old_writes: true,
  destructive: false,
  auto: true,
}));
const CTX = {
  now: "2026-11-10T05:00:00.000Z",
  today: "2026-11-10",
  ruleset_version: 1,
  policy_version: 1,
  literal_checker: "literal@1",
};

let minute = 0;
const nextNow = () => {
  minute++;
  return `2026-11-10T${String(5 + (Math.floor(minute / 60) % 18)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}:00.000Z` as never;
};

const run = (s: PgliteTenantStore, events: NewEvent[]) =>
  s.write(async (tx) => {
    const op = await appendOperation(tx, {
      actor: USER as never,
      now: nextNow(),
      events: await withConfirmations(tx, events),
    });
    await applyEvents(tx, eventsOf(op));
    return op;
  });

/** Another row of the same table, written first from its own evidence: never listed. */
function decoy(isState: boolean): NewEvent[] {
  const target = isState ? { table: "t2", entity: DECOY.state } : { table: "t1", row: DECOY.event };
  const valid = { from: { mode: "given", value: "2026-10-01" }, to: { mode: "open" } };
  return [
    {
      type: "write.head",
      slot: SLOT,
      blocks: {
        ctx: CTX,
        request: { sv: 1, sv_basis: "explicit", op_count: 1 },
        "ops/0/target": { ...target, intent: "insert", created: true },
        "ops/0/set/f2": "z",
        ...(isState ? { "ops/0/valid": valid } : {}),
      },
    },
    {
      type: "write.base",
      slot: SLOT,
      blocks: {
        target: {
          ...target,
          intent: "insert",
          sv: 1,
          created: true,
          cause: "request",
          op_index: 0,
        },
        "fields/f2/0": { status: "applied", value: "z" },
        "sources/f2/0": [{ kind: "value", source: DECOY_SOURCE }],
        ...(isState ? { "span/f2/0": { valid: { from: "2026-10-01" } } } : {}),
      },
    },
  ] as NewEvent[];
}

const filler: NewEvent = {
  type: "write.head",
  slot: SLOT,
  blocks: {
    ctx: CTX,
    request: { sv: 1, sv_basis: "explicit", op_count: 1 },
    "ops/0/target": { table: "t2", entity: FILLER, intent: "update" },
  },
};

type Stretch = {
  valid: { from: string | null; to: string | null }[];
  value: unknown;
  by?: { event: number; target: string; k: number };
};
type View = { exists: boolean; gaps: unknown; fields: Record<string, Stretch[]> };

const WHOLE = { from: null, to: null };

/** The complement of sorted, disjoint intervals. */
function gapsOf(has: { from: string | null; to: string | null }[]) {
  const out: { from: string | null; to: string | null }[] = [];
  let at: string | null = null;
  let started = false;
  for (const x of has) {
    if (!started) {
      if (x.from !== null) out.push({ from: null, to: x.from });
    } else if (at !== x.from) out.push({ from: at, to: x.from });
    started = true;
    at = x.to;
    if (at === null) return out;
  }
  if (!started) return [WHOLE];
  out.push({ from: at, to: null });
  return out;
}

/**
 * Runs touching stretches of the same value and item together, as judge's view does (a null
 * cell's item is not compared: two empty cells from different no-value items read as one).
 */
function merged(xs: readonly Stretch[]): Stretch[] {
  const out: Stretch[] = [];
  for (const x of xs) {
    const last = out.at(-1);
    const a = last?.valid[0];
    const b = x.valid[0];
    if (
      last !== undefined &&
      a !== undefined &&
      b !== undefined &&
      a.to !== null &&
      a.to === b.from &&
      JSON.stringify([last.value, last.by]) === JSON.stringify([x.value, x.by])
    ) {
      out[out.length - 1] = { ...last, valid: [{ from: a.from, to: b.to }] };
    } else out.push(x);
  }
  return out;
}

/** Joins touching intervals (business rows split where any field changes). */
function joined(xs: { from: string | null; to: string | null }[]) {
  const out: { from: string | null; to: string | null }[] = [];
  for (const x of xs) {
    const last = out.at(-1);
    if (last !== undefined && last.to === x.from) last.to = x.to;
    else out.push({ ...x });
  }
  return out;
}

/** The row or entity as the version table holds it as of operation `at` (open cells if none). */
async function fromCells(tx: ReadTx, isState: boolean, ids: readonly string[], at?: number) {
  const table = isState ? "t_t2_v1__ver" : "t_t1_v1__ver";
  const id = isState ? ENTITY : ROW;
  const when =
    at === undefined
      ? "rec_to IS NULL"
      : `rec_from <= ${at} AND (rec_to IS NULL OR rec_to > ${at})`;
  const r = await tx.query<{
    field_id: string;
    vf: string | null;
    vt: string | null;
    src_event: unknown;
    src_field: string | null;
    src_k: number | null;
    f_f2: string | null;
    f_f3: string | null;
    revoked: boolean | null;
  }>(
    `SELECT field_id, ${isState ? "valid_from::text" : "NULL"} AS vf, ${isState ? "valid_to::text" : "NULL"} AS vt,
       src_event, src_field, src_k, f_f2, f_f3, revoked
     FROM ${table} WHERE row_id = $1 AND ${when} ORDER BY field_id, vf`,
    [id],
  );
  const cells = r.rows;
  // A null cell names the no-value item emptying it; judge's view gives an empty stretch no item.
  const stretch = (c: (typeof cells)[number]): Stretch => {
    const value = c.field_id === "f2" ? c.f_f2 : c.f_f3;
    return {
      valid: [isState ? { from: c.vf, to: c.vt } : WHOLE],
      value,
      ...(c.src_event !== null && value !== null
        ? {
            by: { event: Number(c.src_event), target: c.src_field as string, k: c.src_k as number },
          }
        : {}),
    };
  };
  const fieldCells = cells.filter((c) => c.field_id !== "existence");
  if (isState) {
    // The entity has a value where the required f2 has one; elsewhere cells only say why not.
    const valued = fieldCells.filter((c) => c.field_id !== "f2" || c.f_f2 !== null);
    const has = joined(
      valued.filter((c) => c.field_id === "f2").map((c) => ({ from: c.vf, to: c.vt })),
    );
    const byField = (f: string) => merged(valued.filter((c) => c.field_id === f).map(stretch));
    return {
      exists: has.length > 0,
      gaps: gapsOf(has),
      fields: Object.fromEntries(ids.map((f) => [f, byField(f)])),
    };
  }
  const revoked = cells.some((c) => c.field_id === "existence" && c.revoked === true);
  const exists = fieldCells.length > 0 && !revoked;
  const byField = (f: string) => fieldCells.filter((c) => c.field_id === f).map(stretch);
  return {
    exists,
    gaps: [],
    fields: exists ? Object.fromEntries(ids.map((f) => [f, byField(f)])) : {},
  };
}

async function storedRegs(tx: ReadTx, id: string) {
  const r = await tx.query<{ event_seq: unknown; field_id: string; k: number; reverted: string }>(
    "SELECT event_seq, field_id, k, reverted FROM base_sources WHERE row_id = $1 AND n = 0 AND reverted <> '[]'",
    [id],
  );
  return Object.fromEntries(
    r.rows
      .map((x) => [`${Number(x.event_seq)}/${x.field_id}/${x.k}`, JSON.parse(x.reverted)] as const)
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );
}

/** What a read shows of a row: `plain`, less the fields empty all along with no giver. */
const readable = (v: { exists: boolean; gaps: unknown; fields: object }) => {
  const p = plain(v);
  const fields = Object.fromEntries(
    Object.entries(p.fields).filter(([, xs]) =>
      (xs as Stretch[]).some((x) => x.value !== null || x.by !== undefined),
    ),
  );
  return { ...p, fields };
};

const plain = (v: { exists: boolean; gaps: unknown; fields: object }) =>
  JSON.parse(JSON.stringify({ exists: v.exists, gaps: v.gaps, fields: v.fields })) as View;

/**
 * Event table: a row no event marks the first creation of. Its first write gives no required field,
 * which no store takes; it is revoked, and exists once a candidate written over that is taken.
 * Deleting what gives no value of it has the deletion record the first creation, and so list the row
 * in full. Found by the property (seed 2020575273), which makes no such history any more.
 */
const CREATION_UNMARKED = {
  ops: [
    {
      kind: "write",
      op: 20,
      event: 21,
      seen: 10,
      fields: { f3: { value: "1", sources: ["S5"], explicit: false } },
      acknowledge: ["overwrite"],
    },
    {
      kind: "write",
      op: 30,
      event: 31,
      seen: 20,
      fields: { f2: { value: "1", sources: ["S1"], explicit: false } },
    },
    {
      kind: "write",
      op: 40,
      event: 41,
      seen: 30,
      fields: { f2: { value: "1", sources: ["S1"], explicit: false } },
      acknowledge: ["overwrite"],
    },
    {
      kind: "write",
      op: 50,
      event: 51,
      seen: 40,
      fields: { f2: { value: "1", sources: ["S3"], explicit: false } },
      acknowledge: ["overwrite"],
    },
  ] as unknown as Op[],
  decisions: [
    { after: 0, pick: 0, kind: "revoke", flag: 0, focus: false },
    { after: 1624997, pick: 0, kind: "take", flag: 0, focus: false },
  ] as Decision[],
  pick: 15088736,
};

/**
 * Event table: #30 a candidate against #20, taken (#50); #60 a candidate against that, taken too
 * (the generator's decision, op 63, carrying #60's value). Deleting #20's words makes #60 a no-op,
 * restated as dropped; the take's item stays in effect, carrying it, and its sources without an
 * interval are on the list (09 §3.5 rule 1): restated as it is. Found by the property (seed
 * -1136674429).
 */
const CARRIED_DROPPED = {
  ops: [
    {
      kind: "write",
      op: 10,
      event: 11,
      seen: 0,
      fields: { f2: { value: "1", sources: ["S10"] }, f3: { value: "a", sources: ["S10"] } },
      acknowledge: ["overwrite"],
    },
    {
      kind: "write",
      op: 20,
      event: 21,
      seen: 10,
      fields: { f2: { value: "2", sources: ["S20"] } },
      acknowledge: ["overwrite"],
    },
    {
      kind: "write",
      op: 30,
      event: 31,
      seen: 10,
      fields: { f2: { value: "3", sources: ["S30"] } },
    },
    {
      kind: "resolve",
      op: 50,
      event: 51,
      decision: "take_candidate",
      candidates: [31],
      take: 31,
      unit: "f2",
    },
    {
      kind: "write",
      op: 60,
      event: 61,
      seen: 20,
      fields: { f2: { value: "1", sources: ["S6"], explicit: false } },
      acknowledge: ["overwrite"],
    },
    {
      kind: "write",
      op: 70,
      event: 71,
      seen: 30,
      fields: { f2: { value: "9", sources: ["S5"], explicit: false } },
    },
  ],
  decisions: [{ after: 1516442422, pick: 0, kind: "take", flag: 0, focus: false }],
  pick: 6,
} as unknown as { ops: Op[]; decisions: Decision[]; pick: number };

/**
 * State table (seed -336036144): #81, merged into #41's conflict when written, is taken out of it
 * by an earlier deletion still pending (applied with it); this deletion brings #81 back to pending
 * as awaiting, another kind than its original item's. The conflict's other members are applied
 * after: it is superseded, and #81 gets a new awaiting item succeeding it one to one
 * (03-deletion «Definition of the result of a deletion», «Corollaries»).
 */
const RETURNS_AS_ANOTHER_KIND = {
  ops: [
    {
      kind: "write",
      op: 10,
      event: 11,
      seen: 0,
      valid: { from: { mode: "given", value: "2026-10-01" }, to: { mode: "open" } },
      fields: { f2: { value: "9", sources: ["S2"] } },
    },
    {
      kind: "write",
      op: 20,
      event: 21,
      seen: 0,
      valid: { from: { mode: "given", value: "2026-11-01" }, to: { mode: "open" } },
      fields: { f3: { value: "1", sources: ["S6"], explicit: false } },
      acknowledge: ["overwrite"],
    },
    {
      kind: "write",
      op: 30,
      event: 31,
      seen: 0,
      valid: { from: { mode: "given", value: "2026-11-01" }, to: { mode: "open" } },
      fields: { f2: { value: "1", sources: ["S6"], explicit: false } },
      acknowledge: ["overwrite"],
    },
    {
      kind: "write",
      op: 40,
      event: 41,
      seen: 30,
      valid: { from: { mode: "given", value: "2026-11-07" }, to: { mode: "next_change" } },
      fields: { f2: { value: "1", sources: ["S6"], explicit: false } },
      acknowledge: ["overwrite"],
    },
    {
      kind: "write",
      op: 50,
      event: 51,
      seen: 40,
      valid: {
        from: { mode: "given", value: "2026-11-01" },
        to: { mode: "given", value: "2026-11-09" },
      },
      fields: { f2: { value: "1", sources: ["S1"], explicit: false } },
      acknowledge: ["overwrite"],
    },
    {
      kind: "write",
      op: 60,
      event: 61,
      seen: 20,
      valid: { from: { mode: "given", value: "2026-11-01" }, to: { mode: "next_change" } },
      fields: { f2: { value: "9", sources: ["S5"], explicit: true } },
    },
    {
      kind: "undo",
      op: 70,
      event: 71,
      target: 60,
      includeLater: false,
      seen: 60,
      acknowledge: ["overwrite"],
    },
    {
      kind: "write",
      op: 80,
      event: 81,
      seen: 40,
      valid: {
        from: { mode: "given", value: "2026-11-07" },
        to: { mode: "given", value: "2026-11-09" },
      },
      fields: { f2: { value: "9", sources: ["S2"], explicit: false } },
    },
    {
      kind: "write",
      op: 90,
      event: 91,
      seen: 80,
      valid: { from: { mode: "given", value: "2026-11-01" }, to: { mode: "open" } },
      fields: { f2: { value: "1", sources: ["S1"], explicit: false } },
    },
  ],
  decisions: [
    { after: 1562162141, pick: 27, kind: "previous", flag: 2, focus: false },
    { after: 3, pick: 2008996644, kind: "confirm", flag: 6, focus: false },
    { after: 721097253, pick: 281118603, kind: "take", flag: 0, focus: false },
    { after: 26, pick: 582305424, kind: "keep", flag: 1, focus: false },
  ],
  pick: 1162701414,
} as unknown as { ops: Op[]; decisions: Decision[]; pick: number };

/**
 * State table: #51, stale, stops at the start of #21 and is taken (#64). An earlier deletion, still
 * pending, gives the stretch taken again, naming only #51 for its end; deleting #21 lists that
 * block, though nothing it names is deleted or restated (09-event-format §3.5). Found by the
 * property (seed 1518236120).
 */
const FOLLOWED_RESTATED = {
  ops: [
    {
      kind: "write",
      op: 10,
      event: 11,
      seen: 0,
      valid: { from: { mode: "given", value: "2026-11-01" }, to: { mode: "open" } },
      fields: { f2: { value: "1", sources: ["S10"] }, f3: { value: "a", sources: ["S10"] } },
      acknowledge: ["overwrite"],
    },
    {
      kind: "write",
      op: 20,
      event: 21,
      valid: { from: { mode: "given", value: "2026-11-09" }, to: { mode: "open" } },
      fields: { f2: { value: "7", sources: ["S12"] } },
      acknowledge: ["overwrite"],
    },
    {
      kind: "write",
      op: 30,
      event: 31,
      seen: 20,
      valid: {
        from: { mode: "given", value: "2026-11-03" },
        to: { mode: "given", value: "2026-11-05" },
      },
      fields: { f2: { value: "2", sources: ["S20"] } },
      acknowledge: ["overwrite"],
    },
    {
      kind: "revoke",
      op: 40,
      event: 41,
      seen: 30,
      valid: { from: { mode: "given", value: "2026-11-11" }, to: { mode: "open" } },
      validSources: ["S30"],
    },
    {
      kind: "write",
      op: 50,
      event: 51,
      seen: 20,
      valid: { from: { mode: "given", value: "2026-11-03" }, to: { mode: "next_change" } },
      fields: { f2: { value: "5", sources: ["S40"] }, f3: { value: "b", sources: ["S40"] } },
    },
    {
      kind: "write",
      op: 60,
      event: 61,
      seen: 20,
      valid: { from: { mode: "given", value: "2026-11-01" }, to: { mode: "open" } },
      fields: { f2: { value: "9", sources: ["S3"], explicit: false } },
    },
    {
      kind: "write",
      op: 70,
      event: 71,
      seen: 60,
      valid: { from: { mode: "given", value: "2026-11-01" }, to: { mode: "open" } },
      fields: { f2: { value: "9", sources: ["S1"], explicit: false } },
      acknowledge: ["overwrite"],
    },
  ] as unknown as Op[],
  decisions: [
    { after: 1346299204, pick: 88914997, kind: "take", flag: 0, focus: false },
    { after: 111331874, pick: 1416803570, kind: "confirm", flag: 2, focus: true },
    { after: 1677670785, pick: 4297865, kind: "confirm", flag: 6, focus: true },
  ] as Decision[],
  pick: 25,
};

const CTX_DELETE = {
  now: "2026-11-10T06:00:00.000Z",
  today: "2026-11-10",
  ruleset_version: 1,
  policy_version: 1,
};
const DELETION = `pi_${"7".repeat(16)}`;
/** An earlier deletion of the row, still pending when the one checked is worked out. */
const EARLIER = `pi_${"6".repeat(16)}`;
const DUE = "2026-11-11T06:00:00.000Z";
let newItems = 0;

/**
 * State table: #20 2 on [11-01, 11-05); #30 3 on [11-05, 11-11), having seen #20; #50 undoes #30,
 * writing back "no value" on [11-05, 11-11) (none was there before #30). Deleting #30's words (pick 41: the second source cited, alone) leaves #50's record
 * nothing to take back: its write-back is restated as dropped, and the stretch it gave "no value"
 * is given by nothing. Its giver changed, so the row is listed, though no stretch is there after
 * (09 §5.9 «Which to list»).
 */
const NO_VALUE_GONE = {
  ops: [
    {
      kind: "write",
      op: 20,
      event: 21,
      seen: 0,
      valid: {
        from: { mode: "given", value: "2026-11-01" },
        to: { mode: "given", value: "2026-11-05" },
      },
      fields: { f2: { value: "2", sources: ["S20"] } },
      acknowledge: ["overwrite"],
    },
    {
      kind: "write",
      op: 30,
      event: 31,
      seen: 20,
      valid: {
        from: { mode: "given", value: "2026-11-05" },
        to: { mode: "given", value: "2026-11-11" },
      },
      fields: { f2: { value: "3", sources: ["S30"] } },
      acknowledge: ["overwrite"],
    },
    {
      kind: "undo",
      op: 50,
      event: 51,
      target: 30,
      includeLater: false,
      seen: 31,
      acknowledge: ["overwrite"],
    },
  ],
  decisions: [],
  pick: 41,
} as unknown as { ops: Op[]; decisions: Decision[]; pick: number };
const item = (x: { event: number; target: string; k: number }) => `${x.event}/${x.target}/${x.k}`;

/** The source table's items in effect: status and interval, by item. */
async function storedItems(tx: ReadTx, id: string) {
  const r = await tx.query<{
    event_seq: unknown;
    field_id: string;
    k: number;
    status: string;
    valid_from: string | null;
    valid_to: string | null;
  }>(
    "SELECT event_seq, field_id, k, status, valid_from, valid_to FROM base_sources WHERE row_id = $1 AND n = 0",
    [id],
  );
  return r.rows
    .map(
      (x) =>
        `${Number(x.event_seq)}/${x.field_id}/${x.k} ${x.status} ${x.valid_from}..${x.valid_to}`,
    )
    .sort();
}

let main: ReusableStore;
let scratch: ReusableStore;
let anchorDir: string;
let anchor: AnchorStore;
beforeAll(async () => {
  main = await openReusable("saveslot-delete-op-prop-");
  scratch = await openReusable("saveslot-delete-op-prop-scratch-");
  anchorDir = mkdtempSync(join(tmpdir(), "saveslot-delete-op-prop-anchor-"));
  anchor = openFileAnchorStore(join(anchorDir, "anchor.json"));
}, 120_000);
afterAll(async () => {
  await main?.close();
  await scratch?.close();
  if (anchorDir !== undefined) rmSync(anchorDir, { recursive: true, force: true });
}, 120_000);

const both = [
  ["state", STATE, true],
  ["event", EVENT, false],
] as const;

/** A row as a replay leaves it. */
type RowOfReplay = ReturnType<DeletionSessionForTests["confirm"]>["replay"]["state"];

/**
 * The `restated/<k>` an earlier deletion gave that this one lists though their `deps` name nothing
 * it takes away: those lead to it, link by link, through contributions with the same end on the
 * replay with the earlier one pending (09-event-format §3.5). Worked out here on the model's
 * replay, not by the kernel's function.
 */
async function restatedFollowed(
  tx: ReadTx,
  row: RowOfReplay,
  deleted: ReadonlySet<string>,
  own: readonly { readonly item: { event: number; target: string; k: number } }[],
) {
  const restated = new Set(own.map((r) => `${r.item.event}/${r.item.target}/${r.item.k}`));
  const given = await tx.query<{ seq: unknown; path: string; body: string }>(
    `SELECT c.seq, c.path, c.body FROM log_events e JOIN log_content c ON c.seq = e.seq
     WHERE e.type = 'deletion.confirmed' AND c.path LIKE 'restated/%'`,
  );
  type Ref = { event: number; field?: string; existence?: number; k?: number };
  type Span = { from?: string | null; to?: string | null };
  const at = (r: Ref) =>
    r.existence !== undefined
      ? { event: r.event, target: "existence", k: r.existence }
      : { event: r.event, target: r.field as string, k: r.k as number };
  return given.rows.flatMap((x) => {
    const b = JSON.parse(x.body) as { deps?: Ref[]; valid?: Span; seen_valid?: Span };
    const v = b.valid ?? b.seen_valid;
    const reaches = [v?.from, v?.to].some((day) => {
      if (day === undefined || day === null) return false;
      const met = new Set<string>();
      const walk = (r: { event: number; target: string; k: number }): boolean => {
        const key = `${r.event}/${r.target}/${r.k}`;
        if (met.has(key)) return false;
        met.add(key);
        const gone = deleted.has(`${r.event}/${r.target}`) || restated.has(key);
        const item = row.items.find(
          (y) => y.event === r.event && y.target === r.target && y.k === r.k,
        );
        return (
          item?.valid.some((s) => s.from === day || s.to === day) === true &&
          (gone || item.deps.some(walk))
        );
      };
      return (b.deps ?? []).map(at).some(walk);
    });
    return reaches ? [{ seq: Number(x.seq) as never, path: x.path }] : [];
  });
}

/**
 * The results and the item entries an earlier deletion gave whose value comes from what this one
 * takes away, by an item carried (09-event-format §3.5 rule 1): with the earlier one pending, a
 * write-back can have its value from another write than it does with this one alone. Worked out on
 * the model's replay, from item to item carried, not by the kernel's function.
 */
async function valuesFollowed(
  tx: ReadTx,
  row: RowOfReplay,
  deleted: ReadonlySet<string>,
  own: readonly { readonly item: { event: number; target: string; k: number } }[],
  isState: boolean,
) {
  type Ref = { event: number; field?: string; existence?: number; k?: number };
  const key = (r: { event: number; target: string; k: number }) => `${r.event}/${r.target}/${r.k}`;
  const restated = new Set(own.map((r) => key(r.item)));
  const items = new Map(row.items.map((x) => [key(x), x]));
  const met = (r: { event: number; target: string; k: number }): boolean =>
    deleted.has(`${r.event}/${r.target}`) ||
    restated.has(key(r)) ||
    (items.get(key(r))?.carried ?? []).some(met);
  const given = await tx.query<{ seq: unknown; path: string; body: string }>(
    `SELECT c.seq, c.path, c.body FROM log_events e JOIN log_content c ON c.seq = e.seq
     WHERE e.op IN (SELECT op FROM log_events WHERE type = 'deletion.confirmed')
       AND (c.path LIKE 'results/%/fields/%'
         OR split_part(c.path, '/', 1) IN ('current', 'previous', 'impact', 'proposed'))`,
  );
  return given.rows.flatMap((x) => {
    const b = JSON.parse(x.body) as {
      field?: string;
      value?: unknown;
      valid?: { from?: string; to?: string };
      deps?: Ref[];
      sources?: { carried?: Ref }[];
    };
    const at = (r: Ref) => ({
      event: r.event,
      target: r.field ?? "existence",
      k: r.k ?? r.existence ?? 0,
    });
    const carried = (b.sources ?? []).flatMap((y) => (y.carried ? [at(y.carried)] : []));
    // On a state table a dep may give an end alone: of an entry's, those with its value over all
    // of its stretch. A result names what gives its value among its sources.
    const deps = (b.deps ?? []).map(at).filter((r) => {
      if (!isState) return true;
      const y = items.get(key(r));
      return (
        !x.path.startsWith("results/") &&
        b.value !== undefined &&
        b.value !== null &&
        y !== undefined &&
        y.target === b.field &&
        (y.status === "applied" || y.status === "corroborated") &&
        y.content.kind === "value" &&
        JSON.stringify(y.content.value) === JSON.stringify(b.value) &&
        y.valid.some(
          (v) =>
            (v.from === null || (b.valid?.from !== undefined && v.from <= b.valid.from)) &&
            (v.to === null || (b.valid?.to !== undefined && b.valid.to <= v.to)),
        )
      );
    });
    return [...carried, ...deps].some(met) ? [{ seq: Number(x.seq) as never, path: x.path }] : [];
  });
}

describe.each(both)("%s table", (_, schema: TableSchema, isState) => {
  const seen = {
    samples: 0,
    skipped: 0,
    refused: 0,
    notYet: 0,
    applyNotYet: 0,
    superseded: 0,
    opened: 0,
    earlier: 0,
    refreshed: 0,
    listed: 0,
    restated: 0,
    cancelled: 0,
    cancelRefused: 0,
    listedUnknown: 0,
    followed: 0,
    revokedRows: 0,
    emptyKept: 0,
    executed: 0,
  };
  const notYet: Record<string, number> = {};

  /** After confirmation, one deletion pending is cancelled, or every one pending is carried out. */
  const checkSample = async (
    ops: readonly Op[],
    decisions: readonly Decision[],
    pick: number,
    then: "cancel" | "execute" = "cancel",
    unmarked = false,
  ) => {
    const { steps } = judged(schema, ops.map(asWritten), decisions);
    const ctx = {
      table: (isState ? "t2" : "t1") as never,
      target: isState ? { entity: ENTITY as never } : { row: ROW as never },
      shape: shape(schema),
      granularity: "date" as const,
    };
    const perStep = eventsOfSteps(ctx, steps, (after, n) => after + 1 + n);
    const collides = perStep.some((evs, k) => {
      const next = perStep[k + 1]?.[0]?.seq;
      return next !== undefined && (evs.at(-1)?.seq ?? 0) >= next;
    });
    if (collides) {
      seen.skipped++;
      return;
    }
    await main.reset();
    const store = main.store;
    expect(await store.read(snapshot)).toEqual(main.blank);
    await createTenant(
      store,
      createOpsContext({
        tenant: TENANT,
        actor: USER,
        trigger: null,
        task: null,
        visibility: { kind: "all" },
        idempotency_key_window: 86_400_000,
        idempotency_window: 86_400_000,
        now: "2026-11-10T04:00:00.000Z",
        confirmation: null,
      }),
    );
    await run(store, createSlotEvents({ compiled: COMPILED as never, changes: CHANGES as never }));
    await run(store, decoy(isState));
    for (const evs of perStep) {
      const head = evs[0]?.seq as number;
      for (let tail = (await store.read(readTail))?.seq ?? 0; tail < head - 1; tail++) {
        await run(store, [filler]);
      }
      await run(
        store,
        evs.map((e) => ({ type: e.type as never, slot: SLOT, blocks: e.blocks as never })),
      );
    }

    // The sources the row's writes cite, in seq order.
    const citedNow = () =>
      store.read(async (tx) =>
        [
          ...new Set(
            (
              await tx.query<{ body: string }>(
                `SELECT c.body FROM log_events e JOIN log_content c ON c.seq = e.seq
                 WHERE e.type = 'write.base' AND e.target_row = $1 AND c.path LIKE 'sources/%'`,
                [isState ? ENTITY : ROW],
              )
            ).rows.flatMap((x) =>
              (JSON.parse(x.body) as { source?: number }[]).flatMap((e) =>
                typeof e.source === "number" ? [e.source] : [],
              ),
            ),
          ),
        ].sort((a, b) => a - b),
      );
    // An earlier deletion, still pending, in a third of the samples: one source the deletion
    // checked does not delete, confirmed as the operation makes it. The model of several deletions
    // (`DeletionSessionForTests`) replays it too.
    const records = steps.map((x) => x.judgement.record);
    // The first creation the log marks, which the deletion tells a change from (03-deletion
    // «First-creation mark (recomputed)»): none where a decision made the row exist.
    const creationMarked = {
      origin: perStep
        .flat()
        .findLast((e) => (e.blocks["target"] as { created?: boolean } | undefined)?.created)?.seq,
    };
    const session = new DeletionSessionForTests(shape(schema));
    let earlier: readonly number[] = [];
    let afterEarlier: RowOfReplay | undefined;
    {
      const all = await citedNow();
      if ((pick >> 5) % 3 === 0 && all.length >= 2) {
        const src = all[(pick >> 7) % all.length] as number;
        const ok = await store.write(async (tx) => {
          try {
            const plan = await planDeletionOf(tx, { slot: SLOT, sources: [src] });
            await appendDeletion(tx, plan, {
              id: EARLIER,
              dueAt: DUE,
              newId: () => `pi_YY${String(++newItems).padStart(14, "0")}`,
              actor: USER as never,
              now: CTX_DELETE.now as never,
            });
            return true;
          } catch (e) {
            if (e instanceof JudgeError || e instanceof WriteError) return false;
            throw e;
          }
        });
        if (ok) {
          earlier = [src];
          const bases = await store.read((tx) => readCitations(tx, SLOT, [src]));
          // The model's table shape does not say whether the table may be referred to: a sample
          // it cannot replay is skipped (the kernel's replay of the same is refused there too).
          try {
            afterEarlier = session.confirm(records, EARLIER, takenAway(bases, new Set([src])))
              .replay.state;
          } catch (e) {
            if (!(e instanceof JudgeError)) throw e;
            seen.skipped++;
            return;
          }
          seen.earlier++;
        }
      }
    }

    // The deletion, as the `delete` operation works it out.
    const made = await store.read(async (tx) => {
      const cited = [
        ...new Set(
          (
            await tx.query<{ body: string }>(
              `SELECT c.body FROM log_events e JOIN log_content c ON c.seq = e.seq
               WHERE e.type = 'write.base' AND e.target_row = $1 AND c.path LIKE 'sources/%'`,
              [isState ? ENTITY : ROW],
            )
          ).rows.flatMap((x) =>
            (JSON.parse(x.body) as { source?: number }[]).flatMap((e) =>
              typeof e.source === "number" ? [e.source] : [],
            ),
          ),
        ),
      ].sort((a, b) => a - b);
      const left = cited.filter((x) => !earlier.includes(x));
      if (left.length === 0) return undefined;
      cited.splice(0, cited.length, ...left);
      const first = cited[pick % cited.length] as number;
      const second = cited[(pick >> 3) % cited.length] as number;
      const sources = [...new Set(pick % 2 === 0 ? [first] : [first, second])];
      const bases = await readCitations(tx, SLOT, sources);
      const deleted = takenAway(bases, new Set(sources));
      // The event: with the earlier deletion pending (the session's replay); the list of
      // positions: this deletion alone.
      let replay: ReturnType<typeof deletionReplayForTests>;
      let alone: ReturnType<typeof deletionReplayForTests>;
      let own: ReturnType<typeof restatedAloneForTests>;
      try {
        alone = deletionReplayForTests(
          shape(schema),
          records,
          deleted,
          undefined,
          undefined,
          creationMarked,
        );
        // The mark is the one the records give, or this would take a missing one for right: with
        // nothing deleted, no first creation changes. `unmarked`: a history known to have none.
        const nothing = deletionReplayForTests(
          shape(schema),
          records,
          new Set(),
          undefined,
          undefined,
          creationMarked,
        );
        expect(nothing.result.recreated.length > 0).toBe(unmarked);
        // With another deletion pending, its own list goes by what it restates against the row with
        // nothing deleted (09 §3.5 rule 1); alone on the row, by what its event restates.
        own =
          earlier.length > 0
            ? restatedAloneForTests(shape(schema), records, deleted)
            : alone.replay.restated;
        // Its own list clears blocks the event restates as they are (09 §5.9 rule 2): by a dep
        // or a carried item deleted or restated alone.
        const byRef = new Map(own.map((r) => [`${r.item.event}/${r.item.target}/${r.item.k}`, r]));
        const ref = (d: { event: number; target: string; k: number }) =>
          `${d.event}/${d.target}/${d.k}`;
        const here = (d: { event: number; target: string }) =>
          deleted.has(`${d.event}/${d.target}`);
        replay =
          earlier.length > 0
            ? session.confirm(records, DELETION, deleted, undefined, {
                dep: (d) => here(d) || byRef.has(ref(d)),
                carried: (d) => here(d) || byRef.has(ref(d)),
              })
            : alone;
      } catch (e) {
        if (e instanceof JudgeError) return "refused" as const;
        throw e;
      }
      let plan: Awaited<ReturnType<typeof planDeletionOf>>;
      try {
        plan = await planDeletionOf(tx, { slot: SLOT, sources });
      } catch (e) {
        if (e instanceof JudgeError) return "refused" as const;
        if (
          e instanceof WriteError &&
          (e.detail as { reason?: string }).reason === "not_implemented"
        ) {
          return { kind: String((e.detail as { kind?: unknown }).kind) };
        }
        throw e;
      }
      const restated = replay.replay.restated;
      const self = ((await readTail(tx))?.seq ?? 0) + 1;
      const index = await readPositionIndex(tx, {
        slot: SLOT,
        sources,
        bases,
        deleted,
        restated: own,
      });
      const byDeps = positionsOf({ sources, deleted, restated: own, index, self });
      const has = new Set(byDeps.map((p) => `${p.seq} ${p.path}`));
      const reached = new Map(
        afterEarlier === undefined
          ? []
          : [
              ...(await restatedFollowed(tx, afterEarlier, deleted, own)),
              ...(await valuesFollowed(tx, afterEarlier, deleted, own, isState)),
            ].map((p) => [`${p.seq} ${p.path}`, p] as const),
      );
      const followed = [...reached].flatMap(([at, p]) => (has.has(at) ? [] : [p]));
      seen.followed += followed.length;
      // The hashes of the decisions that confirmed an entry listed (09 §5.8, §5.9).
      const decisions = (await confirmationsOver(tx, [...byDeps, ...followed])).map((at) => ({
        seq: Number(at.split(" ")[0]) as never,
        path: "confirmation",
      }));
      const positions = [...byDeps, ...followed, ...decisions].sort(
        (a, b) => a.seq - b.seq || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0),
      );
      const r = replay.result;
      const blocks = encodeDeletion({
        id: DELETION,
        // The operation lists the sources in seq order.
        sources: [...sources].sort((a, b) => a - b),
        dueAt: DUE,
        origin: "request",
        positions,
        summaryHash: plan.hash,
        results: r.listed
          ? [
              {
                table: isState ? "t2" : "t1",
                id: isState ? ENTITY : ROW,
                outcome: replay.outcome as string,
                stretches: r.stretches,
                ...(r.gaps !== undefined ? { gaps: r.gaps } : {}),
              },
            ]
          : [],
        restated,
        recreated: r.recreated,
        // The items superseded, by the log's IDs (judge's item layer on the log's items).
        superseded: plan.items.flatMap((x) => x.superseded).sort(),
      });
      return { replay, plan, positions, self, listed: r.listed, blocks, deleted };
    });
    if (made === undefined) {
      seen.skipped++;
      return;
    }
    if (made === "refused") {
      seen.refused++;
      return;
    }
    if ("kind" in made) {
      notYet[made.kind] = (notYet[made.kind] ?? 0) + 1;
      seen.notYet++;
      return;
    }
    // The plan: the row's replay is judge's, its positions the `delete` module's.
    expect(made.plan.self).toBe(made.self);
    expect(made.plan.positions.map((p) => `${p.seq} ${p.path}`)).toEqual(
      made.positions.map((p) => `${p.seq} ${p.path}`),
    );
    const planned = made.plan.rows.find((x) => x.id === (isState ? ENTITY : ROW));
    expect(plain(view(planned?.result.replay.state ?? made.replay.before))).toEqual(
      plain(view(made.replay.replay.state)),
    );
    expect(made.plan.rows.every((x) => x.id === (isState ? ENTITY : ROW))).toBe(true);
    // What the words of a preview's row rest on (04-contract-types `DeletionRowResult.after`): a row
    // not deleted gives `after` exactly when it exists after; one with none does not exist before
    // either (else it is `deleted`): revoked throughout, which the CLI and MCP say so. One that
    // exists with every field empty gives `after.values` empty.
    if (!isState) {
      for (const p of previewRows(made.plan)) {
        if (p.result === "deleted") continue;
        const given = p.after !== undefined;
        expect({ given, exists: view(made.replay.replay.state).exists }).toEqual({
          given,
          exists: given,
        });
        if (!given) {
          expect(view(made.replay.before).exists).toBe(false);
          seen.revokedRows++;
        } else if (Object.keys(p.after?.values ?? {}).length === 0) seen.emptyKept++;
      }
    }
    // A row not listed reads the same after (09 §5.9 «Which to list»): its values, givers and gaps. A field
    // empty all along with no giver reads as one the view does not name (the view names a field
    // only when an item gives it or it defines existence): left out on both sides.
    if (!made.listed) {
      expect(readable(view(made.replay.replay.state))).toEqual(readable(view(made.replay.before)));
    }
    // Each item on the row before that is open, or that an earlier deletion superseded, with its
    // members, read from the log's blocks: a conflict item's candidates' (event, target), an
    // awaiting item's proposal (its origin's items awaiting before). Not from the item layer under
    // test. `ever`: those it ever had, the candidates a refresh dropped and the origin's items in
    // any state included. An item a deletion superseded has no members.
    const rowId = isState ? ENTITY : ROW;
    const membersBefore = await store.read(async (tx) => {
      const items = await tx.query<{ id: string; type: string; state: string }>(
        `SELECT i.id, i.type, i.state FROM pending_items i
         WHERE i.target_row = $1 AND (i.state = 'open' OR (i.state = 'superseded' AND EXISTS (
           SELECT 1 FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path = 'target'
           WHERE e.type = 'item.superseded' AND c.body LIKE '%"reason":"deleted"%'
             AND c.body LIKE '%"item":"' || i.id || '"%')))`,
        [rowId],
      );
      const out = new Map<
        string,
        { type: string; open: boolean; members: string[]; ever: string[] }
      >();
      for (const it of items.rows) {
        const open = it.state === "open";
        if (it.type === "conflict") {
          const all = await tx.query<{ body: string }>(
            `SELECT c.body FROM log_content c
             WHERE c.path LIKE 'candidates/%' AND c.body IS NOT NULL AND c.seq IN (
               SELECT t.seq FROM log_content t WHERE t.path = 'target' AND t.body LIKE $1)`,
            [`%"item":"${it.id}"%`],
          );
          const ever = all.rows.flatMap((x) => {
            const b = JSON.parse(x.body) as { event: number; items: { field?: string }[] };
            return b.items.map((y) => `${b.event}/${y.field ?? "existence"}`);
          });
          const c = await tx.query<{ body: string }>(
            `SELECT c.body FROM pending_entries e
             JOIN log_content c ON c.seq = e.content_seq AND c.path = e.content_path
             WHERE e.item_id = $1 AND e.content_path LIKE 'candidates/%' AND c.body IS NOT NULL`,
            [it.id],
          );
          const members = c.rows.flatMap((x) => {
            const b = JSON.parse(x.body) as { event: number; items: { field?: string }[] };
            return b.items.map((y) => `${b.event}/${y.field ?? "existence"}`);
          });
          out.set(it.id, {
            type: it.type,
            open,
            members: open ? [...new Set(members)].sort() : [],
            ever: [...new Set([...members, ...ever])].sort(),
          });
        } else if (it.type === "awaiting_confirmation") {
          const t = await tx.query<{ body: string }>(
            `SELECT c.body FROM log_content c JOIN log_events e ON e.seq = c.seq
             WHERE e.type = 'item.created' AND c.path = 'target' AND c.body LIKE $1`,
            [`%"item":"${it.id}"%`],
          );
          const origin = (JSON.parse(t.rows[0]?.body ?? "{}") as { origin_event?: number })
            .origin_event;
          const mine = (planned?.result.before.items ?? []).filter((x) => x.event === origin);
          const members = mine
            .filter((x) => x.status === "awaiting")
            .map((x) => `${x.event}/${x.target}`);
          out.set(it.id, {
            type: it.type,
            open,
            members: open ? [...new Set(members)].sort() : [],
            ever: [...new Set(mine.map((x) => `${x.event}/${x.target}`))].sort(),
          });
        }
      }
      return out;
    });
    try {
      await store.write((tx) =>
        appendDeletion(tx, made.plan, {
          id: DELETION,
          dueAt: DUE,
          newId: () => `pi_ZZ${String(++newItems).padStart(14, "0")}`,
          actor: USER as never,
          now: CTX_DELETE.now as never,
        }),
      );
    } catch (e) {
      const a = e instanceof ApplyError ? e : (e as { cause?: unknown }).cause;
      if (a instanceof ApplyError && a.reason === "not_implemented") {
        seen.applyNotYet++;
        return;
      }
      throw e;
    }
    // The item layer against its members (03-deletion «Corollaries», 09 §5.8): by the replay's statuses
    // after, a member stays when still pending of its item's kind (candidate / awaiting). An item
    // none of whose members stays is superseded; one some of whose members leave stays open and is
    // refreshed; each item a member of which turns from a candidate to awaiting is succeeded by a
    // new awaiting item.
    {
      const after = new Map<string, Set<string>>();
      for (const x of made.replay.replay.state.items) {
        const key = `${x.event}/${x.target}`;
        after.set(key, new Set([...(after.get(key) ?? []), x.status]));
      }
      const pendingAs = (key: string, status: string) => after.get(key)?.has(status) === true;
      const stored = await store.read(async (tx) => {
        const r = await tx.query<{ id: string; state: string }>(
          "SELECT id, state FROM pending_items WHERE target_row = $1",
          [rowId],
        );
        const refreshed = await tx.query<{ body: string }>(
          `SELECT c.body FROM log_content c JOIN log_events e ON e.seq = c.seq
           WHERE e.op = $1 AND e.type = 'item.refreshed' AND c.path = 'target'`,
          [made.self],
        );
        return {
          state: new Map(r.rows.map((x) => [x.id, x.state])),
          refreshed: new Set(
            refreshed.rows.map((x) => (JSON.parse(x.body) as { item: string }).item),
          ),
        };
      });
      /** The writes a new awaiting item is opened for, and the conflicts opened. */
      const awaitingFor: number[] = [];
      let conflicts = 0;
      for (const [id, it] of membersBefore) {
        const kind = it.type === "conflict" ? "candidate" : "awaiting";
        // A new item succeeds an original item one to one (03-deletion «Definition of the result of a deletion» deviation
        // two, «Corollaries»): for its members pending of the other kind after (a conflict this deletion
        // supersedes turned to awaiting), and for those an earlier deletion took out of it that
        // come back pending of the other kind, unless an earlier deletion opened them an item of
        // that kind already (they stay there).
        const other = it.type === "conflict" ? "awaiting" : "candidate";
        const otherType = it.type === "conflict" ? "awaiting_confirmation" : "conflict";
        const succeededBy = (m: string) =>
          [...membersBefore.values()].some(
            (x) => x.open && x.type === otherType && x.members.includes(m),
          );
        const returning = it.ever.filter(
          (m) => !it.members.includes(m) && pendingAs(m, other) && !succeededBy(m),
        );
        const turned = it.members.filter((m) => pendingAs(m, other));
        // A successor awaiting confirmation holds one write: one for each write that turns so, now
        // or coming back. A conflict succeeds the item itself.
        const moved = [...turned, ...returning];
        if (other === "awaiting")
          awaitingFor.push(...new Set(moved.map((m) => Number(m.split("/")[0]))));
        else if (moved.length > 0) conflicts++;
        // Superseded by an earlier deletion: what it is succeeded by is all there is to check
        // (one coming back of its own kind restores it, refused in this version: items_restored).
        if (!it.open) continue;
        const stays = it.members.filter((m) => pendingAs(m, kind));
        // A member an earlier deletion took out of the item, pending of its kind again: it goes
        // back into the item (03-deletion «Writes that took effect only because of an earlier deletion and will return to pending this time»), which stays open
        // and is refreshed. Refused in this version (`items_restored`): not reached here.
        const back = it.ever.filter((m) => !it.members.includes(m) && pendingAs(m, kind));
        const stillOpen = stays.length > 0 || back.length > 0;
        expect([id, stored.state.get(id)]).toEqual([id, stillOpen ? "open" : "superseded"]);
        if ((stays.length > 0 && stays.length < it.members.length) || back.length > 0) {
          expect([id, stored.refreshed.has(id)]).toEqual([id, true]);
        }
        if (!stillOpen) seen.superseded++;
        if (stored.refreshed.has(id)) seen.refreshed++;
      }
      const created = [...stored.state].filter(
        ([id, st]) => st === "open" && !membersBefore.has(id),
      );
      expect(created.length).toBe(awaitingFor.length + conflicts);
      // Each new awaiting item is opened for one of those writes, and proposes nothing of another
      // write awaiting.
      const blocks = await store.read((tx) =>
        tx.query<{ seq: unknown; path: string; body: string }>(
          `SELECT c.seq, c.path, c.body FROM log_content c JOIN log_events e ON e.seq = c.seq
           WHERE e.op = $1 AND e.type = 'item.created'
             AND (c.path = 'target' OR c.path LIKE 'proposed/%')`,
          [made.self],
        ),
      );
      const awaitingNow = new Set(
        made.replay.replay.state.items.filter((x) => x.status === "awaiting").map((x) => x.event),
      );
      const openedFor: number[] = [];
      for (const b of blocks.rows) {
        if (b.path !== "target") continue;
        const t = JSON.parse(b.body) as { type: string; origin_event: number };
        if (t.type !== "awaiting_confirmation") continue;
        openedFor.push(t.origin_event);
        const proposes = blocks.rows
          .filter((x) => x.seq === b.seq && x.path !== "target")
          .flatMap((x) => (JSON.parse(x.body) as { deps: { event: number }[] }).deps)
          .map((x) => x.event)
          .filter((e) => awaitingNow.has(e as never));
        expect([t.origin_event, [...new Set(proposes)]]).toEqual([
          t.origin_event,
          [t.origin_event],
        ]);
      }
      const inOrder = (xs: readonly number[]) => [...xs].sort((a, b) => a - b);
      expect(inOrder(openedFor)).toEqual(inOrder(awaitingFor));
      if (created.length > 0) seen.opened++;
    }
    // The event appended: the blocks judge's replay encodes to.
    await store.read(async (tx) => {
      const [ev] = await readEvents(tx, made.self, made.self);
      // Its own blocks it lists (the summary) are pending from the start: not compared.
      const own = new Set(made.positions.filter((p) => p.seq === made.self).map((p) => p.path));
      const got = Object.fromEntries(
        [...(ev?.blocks ?? [])]
          .filter(([p, b]) => p !== "ctx" && (b as { state: string }).state === "present")
          .map(([p, b]) => [p, (b as { value?: unknown }).value]),
      );
      const want = Object.fromEntries(
        Object.entries(JSON.parse(JSON.stringify(made.blocks)) as Record<string, unknown>).filter(
          ([p]) => !own.has(p),
        ),
      );
      expect(got).toEqual(want);
    });
    seen.samples++;
    if (made.listed) seen.listed++;
    if (made.replay.replay.restated.length > 0) seen.restated++;
    const state = made.replay.replay.state;
    const id = isState ? ENTITY : ROW;

    // The version table is judge's view of the replay's state.
    const v = plain(view(state));
    const ids = Object.keys(v.fields).sort();
    expect(plain(await store.read((tx) => fromCells(tx, isState, ids)))).toEqual(v);
    // The source table: the items in effect, their intervals and registrations.
    const effective = state.items
      .filter((x) => x.status === "applied" || x.status === "corroborated")
      .map((x) => {
        const w = x.valid[0];
        const iv = isState ? `${w?.from ?? null}..${w?.to ?? null}` : "null..null";
        return `${item(x)} ${x.status} ${iv}`;
      })
      .sort();
    expect(await store.read((tx) => storedItems(tx, id))).toEqual(effective);
    const judgeRegs = Object.fromEntries(
      [...state.regs]
        .filter(([, rs]) => rs.length > 0)
        .map(([k, rs]) => [k, rs.map((x) => ({ op: x.op, valid: x.valid }))] as const)
        .sort(([a], [b]) => (a < b ? -1 : 1)),
    );
    expect(await store.read((tx) => storedRegs(tx, id))).toEqual(
      JSON.parse(JSON.stringify(judgeRegs)),
    );
    // The blocks listed are pending: read no more through the log; the deletion is registered.
    await store.read(async (tx) => {
      const evs = await readEvents(tx, 1, made.self);
      const pending = evs.flatMap((e) =>
        [...e.blocks].filter(([, b]) => b.state === "pending").map(([p]) => `${e.seq} ${p}`),
      );
      // With an earlier deletion pending, its positions are pending too.
      const earlierRow = (
        await tx.query<{ confirmed_seq: unknown }>(
          "SELECT confirmed_seq FROM deletions WHERE id = $1",
          [EARLIER],
        )
      ).rows[0];
      const earlierPositions =
        earlierRow === undefined
          ? []
          : (
              JSON.parse(
                (
                  await tx.query<{ body: string }>(
                    "SELECT body FROM log_content WHERE seq = $1 AND path = 'positions'",
                    [Number(earlierRow.confirmed_seq)],
                  )
                ).rows[0]?.body ?? "[]",
              ) as { seq: number; path: string }[]
            ).map((p) => `${p.seq} ${p.path}`);
      expect(pending.sort()).toEqual(
        [
          ...new Set([...made.positions.map((p) => `${p.seq} ${p.path}`), ...earlierPositions]),
        ].sort(),
      );
      const d = await tx.query("SELECT id, state, confirmed_seq FROM deletions ORDER BY id");
      expect(d.rows.filter((x) => (x as { id: string }).id === DELETION)).toEqual([
        { id: DELETION, state: "pending", confirmed_seq: made.self },
      ]);
      expect(d.rows.length).toBe(earlier.length > 0 ? 2 : 1);
    });
    // Replayed into an empty storage: the same tables.
    await scratch.reset();
    const r = await reconcileLog({ live: store, scratch: scratch.store });
    expect(r.mismatches).toEqual([]);

    // Or every deletion pending carried out (03-deletion «The version table when a deletion is
    // executed»): the current state does not change, so the version table is still judge's view
    // of the replay; replayed into an empty storage, the same.
    if (then === "execute") {
      const pending = await store.read(async (tx) =>
        (
          await tx.query<{ id: string }>(
            "SELECT id FROM deletions WHERE state = 'pending' ORDER BY id",
          )
        ).rows.map((x) => x.id),
      );
      expect(pending.length).toBe(earlier.length > 0 ? 2 : 1);
      for (const pid of pending) {
        await executeDeletion(store, anchor, {
          tenant: TENANT as never,
          id: pid,
          now: CTX_DELETE.now as never,
        });
      }
      expect(plain(await store.read((tx) => fromCells(tx, isState, ids)))).toEqual(v);
      await store.read(async (tx) => {
        const d = await tx.query<{ state: string }>("SELECT state FROM deletions");
        expect(d.rows.map((x) => x.state)).toEqual(pending.map(() => "executed"));
      });
      seen.executed++;
      await scratch.reset();
      const rx = await reconcileLog({ live: store, scratch: scratch.store });
      expect(rx.mismatches).toEqual([]);
      return;
    }

    // One of the deletions pending cancelled: the earlier one or this one, by the pick.
    if (earlier.length === 0) session.confirm(records, DELETION, made.deleted);
    const which = earlier.length > 0 && ((pick >> 9) & 1) === 1 ? EARLIER : DELETION;
    // 09 §5.9 rule 1, second half: the positions the other deletion still pending lists, against
    // the block that last gave an item the cancellation brings back. Its block as written is read
    // by the write's paths; a restatement in force is a deletion's block this check does not
    // locate, so a listed one is not known while the other deletion lists any restatement (the
    // sample is skipped and counted below).
    const otherPositions =
      earlier.length === 0
        ? new Set<string>()
        : which === EARLIER
          ? new Set(made.positions.map((p) => `${p.seq} ${p.path}`))
          : new Set(
              await store.read(async (tx) => {
                const row = (
                  await tx.query<{ confirmed_seq: unknown }>(
                    "SELECT confirmed_seq FROM deletions WHERE id = $1",
                    [EARLIER],
                  )
                ).rows[0];
                const body = (
                  await tx.query<{ body: string }>(
                    "SELECT body FROM log_content WHERE seq = $1 AND path = 'positions'",
                    [Number(row?.confirmed_seq)],
                  )
                ).rows[0]?.body;
                return (JSON.parse(body ?? "[]") as { seq: number; path: string }[]).map(
                  (p) => `${p.seq} ${p.path}`,
                );
              }),
            );
    const listsRestatement = [...otherPositions].some((p) => / restated\//.test(p));
    const listed = (key: string, restated: boolean): boolean | undefined => {
      if (restated) return listsRestatement ? undefined : false;
      const [event, target, k] = key.split("/");
      return (
        ["fields", "sources", "span"].some((b) =>
          otherPositions.has(`${event} ${b}/${target}/${k}`),
        ) ||
        (target === "existence" && otherPositions.has(`${event} existence/${k}`))
      );
    };
    let back: ReturnType<DeletionSessionForTests["cancel"]>;
    try {
      back = session.cancel(records, which, undefined, listed);
    } catch (e) {
      if (e instanceof ListedUnknownForTests) {
        seen.listedUnknown++;
        return;
      }
      if (!(e instanceof JudgeError)) throw e;
      seen.cancelRefused++;
      return;
    }
    const cancelled = await store.write(async (tx) => {
      try {
        const d = await deletionRow(tx, which);
        if (d === undefined) throw new Error(`no deletion ${which}`);
        const { plan, seq } = await appendCancellation(tx, d, {
          actor: USER as never,
          now: CTX_DELETE.now as never,
        });
        return { plan, seq };
      } catch (e) {
        const a = e instanceof ApplyError ? e : (e as { cause?: unknown }).cause;
        if (a instanceof ApplyError && a.reason === "not_implemented") return "refused" as const;
        if (
          e instanceof WriteError &&
          (e.detail as { reason?: string }).reason === "not_implemented"
        ) {
          return "refused" as const;
        }
        throw e;
      }
    });
    if (cancelled === "refused") {
      seen.cancelRefused++;
      return;
    }
    const cs = back.replay.state;
    const crow = cancelled.plan.rows.find((x) => x.id === id);
    expect(plain(view(crow?.result.replay.state ?? cs))).toEqual(plain(view(cs)));
    // Its event: the blocks the model's replay encodes to, the items restored the log's.
    await store.read(async (tx) => {
      const [ev] = await readEvents(tx, cancelled.seq, cancelled.seq);
      const got = Object.fromEntries(
        [...(ev?.blocks ?? [])]
          .filter(([p, b]) => p !== "ctx" && (b as { state: string }).state === "present")
          .map(([p, b]) => [p, (b as { value?: unknown }).value]),
      );
      const br = back.result;
      const want = encodeCancellation({
        id: which,
        origin: "request",
        results: br.listed
          ? [
              {
                table: isState ? "t2" : "t1",
                id,
                outcome: back.outcome as string,
                stretches: br.stretches,
                ...(br.gaps !== undefined ? { gaps: br.gaps } : {}),
              },
            ]
          : [],
        restated: back.replay.restated,
        recreated: br.recreated,
        restoredItems: [...new Set(cancelled.plan.rows.flatMap((x) => x.items.restored))].sort(),
        keptSuperseded: [],
        keptEffective: [],
      });
      expect(got).toEqual(JSON.parse(JSON.stringify(want)));
    });
    // Applied: the version table and the source table are the model's replay.
    const cv = plain(view(cs));
    expect(
      plain(await store.read((tx) => fromCells(tx, isState, Object.keys(cv.fields).sort()))),
    ).toEqual(cv);
    expect(await store.read((tx) => storedItems(tx, id))).toEqual(
      cs.items
        .filter((x) => x.status === "applied" || x.status === "corroborated")
        .map((x) => {
          const w = x.valid[0];
          const iv = isState ? `${w?.from ?? null}..${w?.to ?? null}` : "null..null";
          return `${item(x)} ${x.status} ${iv}`;
        })
        .sort(),
    );
    await store.read(async (tx) => {
      const d = await tx.query<{ state: string }>("SELECT state FROM deletions WHERE id = $1", [
        which,
      ]);
      expect(d.rows[0]?.state).toBe("cancelled");
    });
    seen.cancelled++;
    await scratch.reset();
    const r2 = await reconcileLog({ live: store, scratch: scratch.store });
    expect(r2.mismatches).toEqual([]);
  };

  // Seed -521849246 (09 §3.5 rule 1): deleting #40's words turns #70, a candidate, awaiting, and gives
  // its item impact entries on the row without #40 and its decision. #20's deletion after it lists
  // none of them: only on the row as written do those stretches rest on #20.
  it.runIf(isState)(
    "entries an earlier deletion gave are listed by the row as it left it",
    async () => {
      const earlier = seen.earlier;
      const said = (
        op: number,
        saw: number,
        value: string,
        source: string,
        [from, to]: readonly [string, string?],
        acknowledged = true,
      ) => ({
        kind: "write",
        op,
        event: op + 1,
        seen: saw,
        valid: {
          from: { mode: "given", value: from },
          to: to === undefined ? { mode: "open" } : { mode: "given", value: to },
        },
        fields: { f2: { value, sources: [source], explicit: !acknowledged } },
        ...(acknowledged ? { acknowledge: ["overwrite"] } : {}),
      });
      await checkSample(
        [
          said(10, 0, "1", "S10", ["2026-10-01"]),
          said(20, 10, "2", "S20", ["2026-11-01", "2026-11-03"]),
          said(30, 20, "2", "S30", ["2026-11-07", "2026-11-09"]),
          said(40, 10, "1", "S40", ["2026-11-01", "2026-11-09"], false),
          {
            kind: "resolve",
            op: 50,
            event: 51,
            decision: "take_candidate",
            candidates: [41],
            take: 41,
            unit: "f2",
          },
          said(60, 50, "3", "S1", ["2026-11-01", "2026-11-03"]),
          {
            ...said(70, 30, "9", "S3", ["2026-11-03"], false),
            fields: { f2: { value: "9", sources: ["S3"], explicit: false } },
          },
        ] as unknown as Op[],
        [],
        2147483616,
      );
      expect(seen.earlier).toBe(earlier + 1);
    },
  );

  // Seed -1467521347 (03-deletion «Corollaries»): #20 deleted, #70 and #80, two candidates of one
  // conflict, both turn awaiting, each in an item of its own.
  it.runIf(isState).each(["cancel", "execute"] as const)(
    "two candidates of one conflict turned awaiting: an item for each, then %s",
    async (then) => {
      const given = (from: string, to?: string) => ({
        from: { mode: "given", value: from },
        to: to === undefined ? { mode: "open" } : { mode: "given", value: to },
      });
      const said = (op: number, saw: number, value: string, source: string, valid: unknown) => ({
        kind: "write",
        op,
        event: op + 1,
        seen: saw,
        valid,
        fields: { f2: { value, sources: [source] } },
      });
      const over = { acknowledge: ["overwrite"] };
      const opened = seen.opened;
      await checkSample(
        [
          { ...said(10, 0, "1", "S10", given("2026-10-01")), ...over },
          { ...said(20, 10, "2", "S20", given("2026-11-01", "2026-11-05")), ...over },
          { ...said(30, 20, "3", "S30", given("2026-11-03", "2026-11-09")), ...over },
          { kind: "undo", op: 40, event: 41, target: 20, includeLater: true },
          { kind: "confirm", op: 50, event: 51, target: 41 },
          { kind: "undo", op: 60, event: 61, target: 40 },
          said(70, 30, "9", "S1", given("2026-11-01", "2026-11-05")),
          said(80, 40, "9", "S6", given("2026-11-01")),
        ] as unknown as Op[],
        [],
        0,
        then,
      );
      expect(seen.opened).toBe(opened + 1);
    },
  );

  // Seed -998368447 (09 §3.5 rule 1): #44, the undo of #41, carries #21's value. The earlier deletion
  // takes #21 away, so #44 has #11's value, and its result says so. #11's deletion after it lists
  // that result, though with this deletion alone #44 still has #21's value.
  it.runIf(!isState)(
    "a result an earlier deletion gave is listed by the value it holds",
    async () => {
      const w = (op: number, saw: number, fields: object, acknowledged = true) => ({
        kind: "write",
        op,
        event: op + 1,
        seen: saw,
        fields,
        ...(acknowledged ? { acknowledge: ["overwrite"] } : {}),
      });
      const at = { earlier: seen.earlier, followed: seen.followed };
      await checkSample(
        [
          w(10, 0, {
            f2: { value: "1", sources: ["S10"] },
            f3: { value: "a", sources: ["S10"] },
          }),
          w(20, 10, { f2: { value: "5", sources: ["S20"] } }),
          w(
            30,
            10,
            { f2: { value: "1", sources: ["S30"] }, f3: { value: "b", sources: ["S30f3"] } },
            false,
          ),
          w(40, 30, { f2: { value: "3", sources: ["S1"], explicit: false } }, false),
        ] as unknown as Op[],
        [{ after: 11, pick: 2035555071, kind: "undo", flag: 0, focus: false }] as Decision[],
        86246031,
      );
      expect(seen.earlier).toBe(at.earlier + 1);
      expect(seen.followed).toBeGreaterThan(at.followed);
    },
  );

  it("the deletion the operation works out and appends is judge's replay, applied and replayed the same", async () => {
    if (!isState) {
      const x = CARRIED_DROPPED;
      await checkSample(x.ops, x.decisions, x.pick);
      const y = CREATION_UNMARKED;
      await checkSample(y.ops, y.decisions, y.pick, "cancel", true);
    }
    await fc.assert(
      fc.asyncProperty(scenario(isState), fc.nat(), ({ ops, decisions }, pick) =>
        checkSample(ops, decisions, pick),
      ),
      {
        numRuns: RUNS,
        ...(SEED !== undefined ? { seed: SEED } : {}),
        ...(process.env["PROP_PATH"] ? { path: process.env["PROP_PATH"], endOnFailure: true } : {}),
      },
    );
    if (process.env["DELETION_COUNTS"] !== undefined)
      appendFileSync(
        process.env["DELETION_COUNTS"],
        `${isState ? "state" : "event"} ${JSON.stringify({ seen, notYet })}\n`,
      );
    // A sample whose cancellation would bring an item back while the other pending deletion lists
    // a restatement, which the check of 09 §5.9 rule 1 above cannot place, is skipped: never more
    // than this many. Measured with seeds 1 to 20 at 40 runs: 0 on both kinds of table in every
    // run, so the bound (1.5 times the largest) is 0, and a skip shows as a failure to look at.
    process.stderr.write(
      `delete-op ${isState ? "state" : "event"}: listed restatement not placed ${seen.listedUnknown}\n`,
    );
    expect(seen.listedUnknown, "samples skipped as not placed").toBeLessThanOrEqual(0);
    // The generator is not degenerate as a whole: most samples are checked, and cancelled.
    expect(seen.samples).toBeGreaterThan(RUNS / 4);
    expect(seen.cancelled).toBeGreaterThan(RUNS / 8);
    // The rest of what the samples must reach is built in, each counted by its own case, not left
    // to the samples hitting it.
    const from = { mode: "given", value: "2026-10-01" } as never;
    const valid = isState ? { valid: { from, to: { mode: "open" } } } : {};
    const w = (op: number, seen: number, value: string, src: string) =>
      ({
        kind: "write",
        op,
        event: op + 1,
        seen,
        ...valid,
        fields: { f2: { value, sources: [src], explicit: false } },
      }) as unknown as Op;
    // Built in: #30, stale against #20, is the one candidate of its item. Deleting #20's source
    // (S2, the second source cited) gives the row #30's value (listed), restates #30 as in effect
    // (restated), and the item's only member leaves it (superseded).
    {
      const at = { ...seen };
      await checkSample([w(10, 0, "1", "S1"), w(20, 10, "2", "S2"), w(30, 10, "3", "S3")], [], 4);
      expect({
        listed: seen.listed - at.listed,
        restated: seen.restated - at.restated,
        superseded: seen.superseded - at.superseded,
      }).toEqual({ listed: 1, restated: 1, superseded: 1 });
    }
    // Built in: two stale candidates against #20 in one item; deleting #30's source (S3, the third
    // source cited) takes one away and the item stays open, refreshed. An awaiting item opened is
    // built in the fixed cases (delete-op.test.ts); the samples rarely reach it.
    {
      const at = seen.refreshed;
      await checkSample(
        [w(10, 0, "1", "S1"), w(20, 10, "2", "S2"), w(30, 10, "3", "S3"), w(40, 10, "4", "S4")],
        [],
        2,
      );
      expect(seen.refreshed).toBe(at + 1);
    }
    // Built in (state table): A deletes #10's words and is pending; B deletes #20's and #30's.
    // B's own list clears the blocks of #50 (a take carrying #41), which the replay with A leaves
    // as they were: the event restates them as they are (09 §5.9 rule 2), or apply loses #50.
    // Found by the property (seed -227213934).
    if (isState) {
      const g = (from: string, to: string | null) => ({
        valid: {
          from: { mode: "given", value: from },
          to: to === null ? { mode: "open" } : { mode: "given", value: to },
        },
      });
      const ops = [
        {
          kind: "write",
          op: 10,
          event: 11,
          seen: 0,
          ...g("2026-10-01", null),
          fields: { f2: { value: "1", sources: ["S10"] } },
          acknowledge: ["overwrite"],
        },
        {
          kind: "write",
          op: 20,
          event: 21,
          seen: 10,
          ...g("2026-11-01", "2026-11-03"),
          fields: { f2: { value: "2", sources: ["S20"] } },
          acknowledge: ["overwrite"],
        },
        {
          kind: "write",
          op: 30,
          event: 31,
          seen: 20,
          ...g("2026-11-07", "2026-11-09"),
          fields: { f2: { value: "2", sources: ["S30"] } },
          acknowledge: ["overwrite"],
        },
        {
          kind: "write",
          op: 40,
          event: 41,
          seen: 10,
          ...g("2026-11-01", "2026-11-09"),
          fields: { f2: { value: "1", sources: ["S40"], explicit: true } },
        },
        {
          kind: "resolve",
          op: 50,
          event: 51,
          decision: "take_candidate",
          candidates: [41],
          take: 41,
          unit: "f2",
        },
      ] as unknown as Op[];
      const e0 = seen.earlier;
      await checkSample(ops, [], 1);
      expect(seen.earlier).toBe(e0 + 1);
    }
    expect(seen.listed).toBeGreaterThan(0);
    expect(seen.restated).toBeGreaterThan(0);
    expect(seen.superseded).toBeGreaterThan(0);
    expect(seen.refreshed).toBeGreaterThan(0);
    if (isState) {
      const listed = seen.listed;
      await checkSample(NO_VALUE_GONE.ops, NO_VALUE_GONE.decisions, NO_VALUE_GONE.pick);
      expect(seen.listed).toBe(listed + 1);
    }
    // Samples with an earlier deletion pending (a third are drawn so).
    expect(seen.earlier).toBeGreaterThan(0);
    // Built in (event table): #73 takes #61's candidate; the take's blocks have no interval and no
    // deps, their value's source names #61 as carried. A deletes #10's words and is pending; B
    // deletes #40's and #20's. Alone, B drops #61, so its own list clears #73's blocks by the
    // carried item; with A pending #73 is as it was, and the event restates it as it is (09 §5.9
    // rule 2), or apply loses it. Found by a search over generated logs with a pending deletion.
    if (!isState) {
      const v = (op: number, seen: number, value: string, source: string, ack = false) => ({
        kind: "write",
        op,
        event: op + 1,
        seen,
        fields: { f2: { value, sources: [source] } },
        ...(ack ? { acknowledge: ["overwrite"] } : {}),
      });
      const take = (op: number, candidates: number[], chosen: number) => ({
        kind: "resolve",
        op,
        event: op + 1,
        decision: "take_candidate",
        candidates,
        take: chosen,
        unit: "f2",
      });
      const e0 = seen.earlier;
      const s0 = seen.samples;
      await checkSample(
        [
          v(10, 0, "1", "S10", true),
          v(20, 10, "2", "S20", true),
          v(30, 20, "3", "S30", true),
          v(40, 10, "4", "S40"),
          take(43, [41], 41),
          v(50, 20, "5", "S50"),
          {
            kind: "write",
            op: 60,
            event: 61,
            seen: 20,
            fields: { f2: { value: "1", sources: ["S6"], explicit: false } },
          },
          take(73, [51, 61], 61),
        ] as unknown as Op[],
        [],
        7,
      );
      expect([seen.earlier, seen.samples]).toEqual([e0 + 1, s0 + 1]);
    }
    // Built in (event table, seed -314894654): #20 and #50, stale, are candidates of one conflict
    // item. A deletes #40's words and is pending: #50 is in effect, dropped from the item. B
    // deletes #10's: #50 is a candidate again and goes back into the item, still open, while #20
    // leaves it. Refused in this version (`items_restored`), not an open item with no candidate.
    if (!isState) {
      const w = (
        op: number,
        seen: number,
        value: string,
        source: string,
        o: { explicit?: boolean; ack?: boolean } = {},
      ) => ({
        kind: "write",
        op,
        event: op + 1,
        seen,
        fields: {
          f2: {
            value,
            sources: [source],
            ...(o.explicit !== undefined ? { explicit: o.explicit } : {}),
          },
        },
        ...(o.ack ? { acknowledge: ["overwrite"] } : {}),
      });
      const before = notYet["items_restored"] ?? 0;
      const e0 = seen.earlier;
      await checkSample(
        [
          w(10, 0, "1", "S1", { ack: true }),
          w(20, 0, "9", "S2", { explicit: false }),
          w(30, 20, "1", "S1", { explicit: true, ack: true }),
          w(40, 30, "3", "S1", { explicit: false }),
          w(50, 10, "9", "S2", { explicit: false }),
          w(60, 50, "1", "S1", { explicit: false, ack: true }),
        ] as unknown as Op[],
        [],
        278014085,
      );
      expect(seen.earlier).toBe(e0 + 1);
      expect(notYet["items_restored"]).toBe(before + 1);
    }
    // Built in (state table, seed 1558045689): A deletes #10's words and is pending; #81, awaiting
    // when written, is applied with A, which supersedes its item. B deletes more and #81 awaits
    // again: an item an earlier deletion superseded comes back, refused in this version
    // (`items_restored`), not a pending item without one.
    if (isState) {
      const before = notYet["items_restored"] ?? 0;
      await checkSample(
        [
          {
            kind: "write",
            op: 10,
            event: 11,
            seen: 0,
            valid: { from: { mode: "given", value: "2026-10-01" }, to: { mode: "open" } },
            fields: { f2: { value: "1", sources: ["S10"] } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "write",
            op: 20,
            event: 21,
            seen: 10,
            valid: {
              from: { mode: "given", value: "2026-11-03" },
              to: { mode: "given", value: "2026-11-05" },
            },
            fields: { f2: { value: "2", sources: ["S20"] } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "write",
            op: 30,
            event: 31,
            seen: 20,
            valid: {
              from: { mode: "given", value: "2026-11-09" },
              to: { mode: "given", value: "2026-11-11" },
            },
            fields: { f2: { value: "2", sources: ["S30"] } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "write",
            op: 40,
            event: 41,
            valid: {
              from: { mode: "given", value: "2026-11-03" },
              to: { mode: "given", value: "2026-11-11" },
            },
            fields: { f2: { value: "1", sources: ["S40"], explicit: true } },
          },
          {
            kind: "resolve",
            op: 50,
            event: 51,
            decision: "take_candidate",
            candidates: [41],
            take: 41,
            unit: "f2",
          },
          {
            kind: "write",
            op: 60,
            event: 61,
            seen: 50,
            valid: {
              from: { mode: "given", value: "2026-11-01" },
              to: { mode: "given", value: "2026-11-05" },
            },
            fields: { f2: { value: "1", sources: ["S1"], explicit: false } },
          },
          {
            kind: "write",
            op: 70,
            event: 71,
            seen: 60,
            valid: { from: { mode: "given", value: "2026-11-05" }, to: { mode: "open" } },
            fields: { f2: { value: "1", sources: ["S1"], explicit: false } },
          },
          {
            kind: "write",
            op: 80,
            event: 81,
            seen: 70,
            valid: {
              from: { mode: "given", value: "2026-11-03" },
              to: { mode: "given", value: "2026-11-05" },
            },
            fields: { f2: { value: "1", sources: ["S1"], explicit: false } },
          },
        ] as unknown as Op[],
        [],
        13,
      );
      expect(notYet["items_restored"]).toBe(before + 1);
    }
    // Built in (state table): a block the earlier deletion gave, reached through what it names.
    if (isState) {
      const at = seen.followed;
      const x = FOLLOWED_RESTATED;
      await checkSample(x.ops, x.decisions, x.pick);
      expect(seen.followed).toBeGreaterThan(at);
    }
    // Built in (state table): a write an earlier deletion took out of its conflict comes back as
    // awaiting; the conflict, superseded, is succeeded by a new awaiting item.
    if (isState) {
      const at = seen.opened;
      const x = RETURNS_AS_ANOTHER_KIND;
      await checkSample(x.ops, x.decisions, x.pick);
      expect(seen.opened).toBe(at + 1);
    }
  });

  it.runIf(!isState)(
    "replays a taken candidate as revoked after both sources are removed (seed -77128156)",
    async () => {
      const x = {
        ops: [
          {
            kind: "write",
            op: 10,
            event: 11,
            seen: 0,
            fields: { f2: { value: "1", sources: ["S10"] }, f3: { value: "a", sources: ["S10"] } },
            acknowledge: ["overwrite"],
          },
          { kind: "revoke", op: 20, event: 21, seen: 10 },
          {
            kind: "write",
            op: 30,
            event: 31,
            seen: 10,
            fields: { f2: { value: "2", sources: ["S30"] } },
          },
          {
            kind: "resolve",
            op: 40,
            event: 41,
            decision: "take_candidate",
            candidates: [31],
            take: 31,
            unit: "existence",
          },
          {
            kind: "write",
            op: 50,
            event: 51,
            seen: 10,
            fields: { f2: { value: "9", sources: ["S3"], explicit: false } },
          },
        ],
        decisions: [
          { after: 121917464, pick: 0, kind: "previous", flag: 0, focus: false },
          { after: 1993955029, pick: 757026617, kind: "undo", flag: 0, focus: false },
        ],
      } as unknown as { ops: Op[]; decisions: Decision[] };
      // After the first deletion, the undo at #56 restores the row. The second
      // deletion restates that same existence item as a revoke. Held when one of the deletions
      // is cancelled, and when both are carried out instead.
      const before = { cancelled: seen.cancelled, executed: seen.executed };
      await checkSample(x.ops, x.decisions, 0);
      await checkSample(x.ops, x.decisions, 0, "execute");
      expect({ cancelled: seen.cancelled, executed: seen.executed }).toEqual({
        cancelled: before.cancelled + 1,
        executed: before.executed + 1,
      });
    },
  );

  // An event row revoked throughout: #11 writes f2, #21 revokes the row, and the deletion takes
  // #11's source away. The row exists neither before nor after: its preview row is
  // `sources_changed` with no `after` (04-contract-types `DeletionRowResult.after`), which the CLI
  // and MCP say as staying revoked.
  it.runIf(!isState)("a row revoked throughout gives no after", async () => {
    const ops = [
      {
        kind: "write",
        op: 10,
        event: 11,
        seen: 0,
        fields: { f2: { value: "1", sources: ["S10"] } },
      },
      { kind: "revoke", op: 20, event: 21, seen: 10 },
    ] as unknown as Op[];
    const at = seen.revokedRows;
    await checkSample(ops, [], 0);
    expect(seen.revokedRows).toBe(at + 1);
  });

  // An event row kept with its field empty: #11, #21 and #31 write f2 in turn, and an undo of #21
  // with those after it (op 40) writes back no value; deleting a source leaves the row existing on
  // #11's value, its f2 empty. Its preview row gives `after.values` empty, not no `after` (that
  // says the row does not exist after). Found by the property (seed -1258222752).
  it.runIf(!isState)("a row kept with every field empty gives after.values empty", async () => {
    const w = (op: number, seen: number, value: string) =>
      ({
        kind: "write",
        op,
        event: op + 1,
        seen,
        fields: { f2: { value, sources: [`S${op}`] } },
        acknowledge: ["overwrite"],
      }) as unknown as Op;
    const ops = [
      w(10, 0, "1"),
      w(20, 10, "2"),
      w(30, 20, "3"),
      { kind: "undo", op: 40, event: 41, target: 20, includeLater: true } as unknown as Op,
    ];
    const at = seen.emptyKept;
    await checkSample(ops, [], 1289690013);
    expect(seen.emptyKept).toBe(at + 1);
  });

  // Two deletions pending on one state row; the earlier, which deletes #71's source, is cancelled.
  // #71 comes back as written (2026-11-01 .. 2026-11-07), its judgement unchanged; but its block
  // as written is one the other pending deletion lists (through its deps, as it restates #51), and
  // that deletion clears it when carried out. So the cancellation restates #71 whatever its
  // judgement (09 §5.9 «Which items are restated» item 1), with the interval its replay gives and the version
  // table holds. Found by the property (seed -1288913286, path "6:0:0:0:0:0:0:0:1:4:4:4:33"),
  // where the model of several deletions did not restate it.
  it.runIf(isState)(
    "a cancellation restates an item it brings back whose last block another pending deletion lists",
    async () => {
      const g = (from: string, to?: string) => ({
        valid: {
          from: { mode: "given", value: from },
          to: to === undefined ? { mode: "open" } : { mode: "given", value: to },
        },
      });
      const ops = [
        {
          kind: "write",
          op: 10,
          event: 11,
          seen: 0,
          ...g("2026-10-01"),
          fields: { f2: { value: "1", sources: ["S10"] } },
          acknowledge: ["overwrite"],
        },
        {
          kind: "write",
          op: 20,
          event: 21,
          seen: 10,
          ...g("2026-11-03", "2026-11-07"),
          fields: { f2: { value: "2", sources: ["S20"] } },
          acknowledge: ["overwrite"],
        },
        {
          kind: "write",
          op: 30,
          event: 31,
          seen: 20,
          ...g("2026-11-05", "2026-11-11"),
          fields: { f2: { value: "3", sources: ["S30"] } },
          acknowledge: ["overwrite"],
        },
        { kind: "undo", op: 40, event: 41, target: 20, includeLater: true },
        { kind: "confirm", op: 50, event: 51, target: 41 },
        { kind: "undo", op: 60, event: 61, target: 40 },
        {
          kind: "write",
          op: 70,
          event: 71,
          seen: 30,
          valid: { from: { mode: "given", value: "2026-11-01" }, to: { mode: "next_change" } },
          fields: { f2: { value: "9", sources: ["S2"], explicit: false } },
        },
      ] as unknown as Op[];
      const at = { earlier: seen.earlier, cancelled: seen.cancelled };
      await checkSample(ops, [], 2147483616);
      // Not skipped: two deletions were pending, and the cancellation was appended and checked.
      expect({ earlier: seen.earlier, cancelled: seen.cancelled }).toEqual({
        earlier: at.earlier + 1,
        cancelled: at.cancelled + 1,
      });
      // The block itself, read back from the cancellation event.
      const restated = await main.store.read(async (tx) => {
        const seq = (
          await tx.query<{ seq: unknown }>(
            "SELECT max(seq) AS seq FROM log_events WHERE type = 'deletion.cancelled'",
          )
        ).rows[0]?.seq;
        return (
          await tx.query<{ path: string; body: string }>(
            "SELECT path, body FROM log_content WHERE seq = $1 AND path LIKE 'restated/%' ORDER BY path",
            [Number(seq)],
          )
        ).rows.map((x) => ({ path: x.path, ...(JSON.parse(x.body) as object) }));
      });
      expect(restated).toEqual([
        expect.objectContaining({
          path: "restated/0",
          event: 71,
          field: "f2",
          k: 0,
          status: "applied",
          valid: { from: "2026-11-01", to: "2026-11-07" },
        }),
      ]);
    },
  );

  // Two deletions pending on one state row. #72 is the earlier one's to restate: with nothing
  // deleted a replay restates it too, as its days' end is also #24's, which its `deps` as written
  // do not name. So the later deletion, which touches neither, does not list what the earlier gave
  // for it (09 §3.5 rule 1: against the replay with no pending deletion). Found by the property
  // (seed -62473076), where the model compared with the blocks as written and listed them.
  it.runIf(isState)(
    "what a replay restates with nothing deleted is not listed as the deletion's own",
    async () => {
      const g = (from: string, to?: string) => ({
        valid: {
          from: { mode: "given", value: from },
          to: to === undefined ? { mode: "open" } : { mode: "given", value: to },
        },
      });
      const ops = [
        {
          kind: "write",
          op: 10,
          event: 11,
          seen: 0,
          ...g("2026-11-01"),
          fields: { f2: { value: "1", sources: ["S10"] } },
          acknowledge: ["overwrite"],
        },
        { kind: "revoke", op: 20, event: 21, seen: 10, ...g("2026-11-03", "2026-11-05") },
        {
          kind: "write",
          op: 30,
          event: 31,
          ...g("2026-11-01", "2026-11-07"),
          fields: { f2: { value: "5", sources: ["S30"] } },
          acknowledge: ["overwrite"],
        },
        {
          kind: "write",
          op: 40,
          event: 41,
          seen: 20,
          ...g("2026-11-01", "2026-11-07"),
          fields: { f2: { value: "3", sources: ["S40"] } },
        },
        {
          kind: "resolve",
          op: 50,
          event: 51,
          decision: "take_candidate",
          candidates: [41],
          unit: "f2",
          take: 41,
        },
        {
          kind: "write",
          op: 60,
          event: 61,
          seen: 50,
          ...g("2026-11-01"),
          fields: { f2: { value: "1", sources: ["S6"], explicit: true } },
          acknowledge: ["overwrite"],
        },
        {
          kind: "write",
          op: 70,
          event: 71,
          seen: 60,
          ...g("2026-11-01", "2026-11-03"),
          fields: { f2: { value: "1", sources: ["S4"], explicit: true } },
          acknowledge: ["overwrite"],
        },
      ] as unknown as Op[];
      const decisions = [
        { after: 1207959546, pick: 0, kind: "previous", flag: 0, focus: false },
        { after: 8, pick: 0, kind: "undo", flag: 0, focus: true },
      ] as unknown as Decision[];
      const earlier = seen.earlier;
      await checkSample(ops, decisions, 2147483634);
      expect(seen.earlier).toBe(earlier + 1);
    },
  );

  /**
   * A history of a state row, and two of its requests to delete, drawn from `seed`: each request
   * says a value and days of its own, some days and values another has said too.
   */
  const markedHistory = (seed: number) => {
    let h = seed >>> 0;
    const rnd = (n: number) => {
      h = (h + 0x6d2b79f5) >>> 0;
      let t = Math.imul(h ^ (h >>> 15), h | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) % n;
    };
    const day = (d: number) => new Date(Date.UTC(2027, 0, 1 + d)).toISOString().slice(0, 10);
    const used: number[] = [];
    const pickDay = (lo: number, hi: number) => {
      const near = used.filter((d) => d >= lo && d <= hi);
      const d =
        near.length > 0 && rnd(100) < 35
          ? (near[rnd(near.length)] as number)
          : lo + rnd(hi - lo + 1);
      used.push(d);
      return d;
    };
    const ops: { op: number; kind: string; said: string[]; value?: string; as: Op }[] = [];
    const n = 4 + rnd(4);
    for (let i = 0; i < n; i++) {
      const op = (i + 1) * 10;
      const from = pickDay(0, 60);
      const to = rnd(100) < 70 ? pickDay(from + 1, 90) : undefined;
      const valid = {
        from: { mode: "given", value: day(from) },
        to:
          to === undefined
            ? { mode: rnd(4) === 0 ? "next_change" : "open" }
            : { mode: "given", value: day(to) },
      };
      const days = [day(from), ...(to === undefined ? [] : [day(to)])];
      if (i > 0 && rnd(100) < 22) {
        const as = { kind: "revoke", op, event: op + 1, seen: op - 10, valid } as unknown as Op;
        ops.push({ op, kind: "revoke", said: days, as });
        continue;
      }
      const before = i > 0 && rnd(100) < 30 ? ops.filter((o) => o.kind === "write") : [];
      const value = before.length > 0 ? (before[rnd(before.length)]?.value as string) : `said${op}`;
      const stale = i > 1 && rnd(100) < 35;
      const as = {
        kind: "write",
        op,
        event: op + 1,
        seen: stale ? Math.max(0, op - 10 * (2 + rnd(i))) : op - 10,
        valid,
        fields: {
          f2: { value, sources: [`S${op}`], ...(rnd(2) === 0 ? { explicit: true } : {}) },
        },
        ...(stale ? {} : { acknowledge: ["overwrite"] }),
      } as unknown as Op;
      ops.push({ op, kind: "write", said: [...days, value], value, as });
    }
    const kinds: readonly Decision["kind"][] = [
      "previous",
      "previous",
      "undo",
      "undo",
      "take",
      "keep",
      "confirm",
      "reject",
    ];
    const decisions = Array.from(
      { length: 1 + rnd(3) },
      (): Decision => ({
        after: rnd(40),
        pick: rnd(3),
        kind: kinds[rnd(kinds.length)] as Decision["kind"],
        flag: rnd(2),
        focus: rnd(2) === 0,
      }),
    );
    const writes = ops.filter((o) => o.kind === "write").map((o) => o.op);
    const a = writes[rnd(writes.length)] as number;
    const left = writes.filter((x) => x !== a);
    return { ops, decisions, a, b: left[rnd(Math.max(1, left.length))], swap: rnd(2) === 0 };
  };

  const skipped: Record<string, number> = {};
  /**
   * The history of `seed` written, both deletions confirmed and carried out, and every table and
   * the export searched for what only their requests said. Undefined for one not searched: it
   * cannot be written so, one of the deletions is refused, what `taken` names is not in it, or
   * (`restating`) a replay with nothing deleted restates none of its items. `cut`: the later
   * deletion's list leaves out what the earlier gave, for the check of the search itself.
   */
  const searchLeft = async (
    seed: number,
    o: { restating?: boolean; cut?: boolean; taken?: string } = {},
  ) => {
    const { ops, decisions, a, b, swap } = markedHistory(seed);
    /** Not searched, and why: told with the counts, so that none is passed over unseen. */
    const skip = (why: string): undefined => {
      skipped[why] = (skipped[why] ?? 0) + 1;
    };
    const refusal = (at: string, e: JudgeError | WriteError) =>
      skip(`${at}: ${(e.detail as { kind?: string } | undefined)?.kind ?? e.message}`);
    if (b === undefined) return skip("one write only");
    const ctx = {
      table: "t2" as never,
      target: { entity: ENTITY as never },
      shape: shape(schema),
      granularity: "date" as const,
    };
    let perStep: ReturnType<typeof eventsOfSteps>;
    let taken: readonly string[];
    try {
      const { steps } = judged(
        schema,
        ops.map((x, i) => asWritten(x.as, i)),
        decisions,
      );
      // What the history came to besides its writes: a decision drawn may find no item to decide.
      taken = steps.flatMap(({ judgement: { record } }) =>
        record.kind === "write" ? [] : [record.kind],
      );
      if (o.taken !== undefined && !taken.includes(o.taken)) return skip("without the decision");
      const records = steps.map((x) => x.judgement.record);
      const idle = deletionReplayForTests(shape(schema), records, new Set()).replay.restated;
      if (o.restating === true && idle.length === 0) return skip("restates nothing");
      perStep = eventsOfSteps(ctx, steps, (after, k) => after + 1 + k);
    } catch (e) {
      if (e instanceof JudgeError) return refusal("written", e);
      throw e;
    }
    // A request that changed nothing has no base write to name its evidence: as a real one, it has
    // the evidence in an event of its own, which is what a deletion of it deletes.
    const evidence = new Map<number, number>();
    const written = perStep.map((evs) => {
      const head = evs[0];
      const events = evs.map((e) => ({ type: e.type, blocks: e.blocks as object }));
      const last = evs.at(-1)?.seq ?? 0;
      if (head?.type !== "write.head" || evs.some((e) => e.type === "write.base"))
        return { head: head?.seq ?? 0, last, events };
      evidence.set(head.seq, last + 1);
      const target = {
        kind: "user_message",
        level: "user_stated",
        source_id: `s_${String(head.seq).padStart(16, "0")}`,
      };
      const words = { target, text: { text: `words of ${head.seq}` } };
      events.push({ type: "source.recorded", blocks: words });
      return { head: head.seq, last: last + 1, events };
    });
    if (written.some((x, k) => x.last >= (written[k + 1]?.head ?? Number.POSITIVE_INFINITY)))
      return skip("numbers that meet");
    await main.reset();
    const store = main.store;
    await createTenant(
      store,
      createOpsContext({
        tenant: TENANT,
        actor: USER,
        trigger: null,
        task: null,
        visibility: { kind: "all" },
        idempotency_key_window: 86_400_000,
        idempotency_window: 86_400_000,
        now: "2026-11-10T04:00:00.000Z",
        confirmation: null,
      }),
    );
    await run(store, createSlotEvents({ compiled: COMPILED as never, changes: CHANGES as never }));
    await run(store, decoy(isState));
    for (const x of written) {
      for (let tail = (await store.read(readTail))?.seq ?? 0; tail < x.head - 1; tail++)
        await run(store, [filler]);
      await run(
        store,
        x.events.map((e) => ({ type: e.type as never, slot: SLOT, blocks: e.blocks as never })),
      );
    }
    for (const [op, id] of [
      [a, EARLIER],
      [b, DELETION],
    ] as const) {
      try {
        await store.write(async (tx) => {
          const made = await planDeletionOf(tx, { slot: SLOT, sources: [evidence.get(op) ?? op] });
          const given = await tx.query<{ seq: unknown }>(
            "SELECT seq FROM log_events WHERE type = 'deletion.confirmed'",
          );
          const first = Number(given.rows[0]?.seq);
          const positions = made.positions.filter(
            (p) => !(o.cut === true && p.seq === first && /^(restated|results)\//.test(p.path)),
          );
          await appendDeletion(
            tx,
            { ...made, positions },
            {
              id,
              dueAt: DUE,
              newId: () => `pi_YY${String(++newItems).padStart(14, "0")}`,
              actor: USER as never,
              now: CTX_DELETE.now as never,
            },
          );
        });
      } catch (e) {
        if (e instanceof JudgeError || e instanceof WriteError) return refusal("deleted", e);
        throw e;
      }
    }
    const gone = (x: { op: number }) => x.op === a || x.op === b;
    const kept = new Set(ops.filter((x) => !gone(x)).flatMap((x) => x.said));
    const marks = [...new Set(ops.filter(gone).flatMap((x) => x.said))].filter((m) => !kept.has(m));
    const holding = async () => {
      const lines: string[] = [];
      await store.read((tx) =>
        writeExport(
          tx,
          { exportedAt: CTX_DELETE.now as never, includePendingDeletion: true },
          async (l) => {
            lines.push(l);
          },
        ),
      );
      const places = { ...(await store.read(snapshot)), export: lines };
      return Object.entries(places).flatMap(([place, rows]) =>
        marks.filter((m) => rows.some((x) => x.includes(m))).map((m) => `${place}: ${m}`),
      );
    };
    const before = await holding();
    for (const id of swap ? [DELETION, EARLIER] : [EARLIER, DELETION])
      await executeDeletion(store, anchor, {
        tenant: TENANT as never,
        id,
        now: CTX_DELETE.now as never,
      });
    return { marks, taken, before, left: await holding() };
  };

  it.runIf(isState)(
    "what only two deleted requests said is nowhere once both are carried out",
    async () => {
      // The search finds what a list leaves out: with the list cut the same history leaves marks.
      const whole = await searchLeft(CUT_SEED, { restating: true });
      expect(whole?.left).toEqual([]);
      const cut = await searchLeft(CUT_SEED, { restating: true, cut: true });
      expect(cut?.left).not.toEqual([]);
      // Each of these in turn, in a history that came to it: none is left to chance.
      const taken: Record<string, number> = {};
      const count = { searched: 0, marked: 0, restating: 0 };
      // The history is its seed's alone: a smaller seed is no smaller history, so none is shrunk.
      await fc.assert(
        fc.asyncProperty(fc.noShrink(fc.nat(1_000_000_000)), async (from) => {
          const kind = DECIDED[count.searched % MARKED_KINDS];
          const restating = kind === undefined;
          for (let seed = from; seed < from + 20_000; seed++) {
            const found = await searchLeft(seed, {
              restating,
              ...(restating ? {} : { taken: kind }),
            });
            if (found === undefined) continue;
            count.searched++;
            if (restating) count.restating++;
            for (const k of new Set(found.taken)) taken[k] = (taken[k] ?? 0) + 1;
            if (found.marks.length > 0) {
              count.marked++;
              // The marks are where the search looks, the log and the export, before.
              for (const place of ["log_content", "export"])
                for (const m of found.marks) expect(found.before).toContain(`${place}: ${m}`);
            }
            const history = found.left.length > 0 ? markedHistory(seed) : undefined;
            expect({ seed, left: found.left, history }).toEqual({ seed, left: [] });
            return;
          }
          throw new Error(`no history with ${kind ?? "a restatement"} from seed ${from} on`);
        }),
        { numRuns: MARKED_RUNS, ...(SEED !== undefined ? { seed: SEED } : {}) },
      );
      process.stderr.write(`delete-op marks: ${JSON.stringify({ ...count, taken, skipped })}\n`);
      expect(count.marked).toBeGreaterThan(MARKED_RUNS / 2);
      expect(count.restating).toBeGreaterThan(0);
      for (const kind of DECIDED) expect({ kind, n: taken[kind] ?? 0 }).not.toEqual({ kind, n: 0 });
    },
  );
});
