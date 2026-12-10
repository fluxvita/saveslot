// A deletion written into the log and read back, three ways (03-deletion «删除结果的定义»,
// «多项删除各自列全位置»; 09-event-format §3.5, §5.9): judged scenarios are written into storage
// operation by operation, then one to three of the sources their writes cite are deleted in turn,
// each by the delete operation's two steps (`planDeletionOf`, `appendDeletion`), which append and
// apply. After each deletion:
//
// - the store as applied live, the same log replayed into an empty store (`reconcileLog`), and the
//   reference evaluator given the same writes and the same deletions agree: the row as the version
//   table's open cells give it (existence, gaps, each field's values and the items giving them),
//   and the source table's items (status and interval); live and replayed agree on the open
//   pending items too;
// - the list of positions the delete operation wrote is the one the block model gives
//   (delete/blocks.fixture.ts: each deletion's list from its replay alone, 09 §3.5 rule 1, worked
//   out apart from the delete operation's code). Paths the model does not hold are left out by name
//   (`SKIPPED`); any other path fails.
//
// Each write cites one source, its operation's number, in the store and in the reference alike
// (the reference's sources are renamed `S<op>`), so deleting a source deletes one operation's
// contributions on both sides. Indices are compared.
//
// After a deletion, in about half the samples, one deletion still pending is cancelled by the
// cancellation's own entry (`cancelDeletion`, 03-deletion «撤回与宽限期»), and the reference given
// the same cancellation: the same three ways agree again, the items held among them (an item a
// cancellation put back is open to every later deletion and cancellation); sent again, the receipt
// gives the same rows, and a row's `ver` is there exactly when the reference has the row.
//
// Not here: field groups (the compiled slot has none). A shape this version refuses is skipped and
// counted by kind; the samples carried to the end and compared have a floor.

import { createHash } from "node:crypto";
import { appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  appendDeletion,
  appendOperation,
  applyEvents,
  cancelDeletion,
  confirmDeletion,
  createOpsContext,
  createTenant,
  eventsOf,
  executeDeletion,
  history,
  JudgeError,
  type NewEvent,
  planDeletionOf,
  previewDeletion,
  type ReadTx,
  readBufferOf,
  readTail,
  reconcileLog,
  resolve as resolveOp,
  WriteError,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import {
  asWritten,
  BlockModel,
  COMPILED_V1,
  createSlotEvents,
  deletedContributions,
  eventsOfSteps,
  itemEntries,
  judged,
  SLOT,
  scenario,
  shape,
  withConfirmations,
  writeInTx,
} from "@fluxvita/saveslot-kernel/testing";
import {
  evaluateLog,
  type LogEntry,
  type Op,
  type TableSchema,
} from "@fluxvita/saveslot-reference";
import { DAYS, EVENT, propRuns, STATE } from "@fluxvita/saveslot-reference/testing";
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PgliteTenantStore } from "./backend.ts";
import { openReusable, type ReusableStore, snapshot } from "./testing/reusable-store.fixture.ts";
import { seenAsVersions } from "./testing/version.fixture.ts";

vi.setConfig({ testTimeout: 600_000 });
fc.configureGlobal({ interruptAfterTimeLimit: 550_000, markInterruptAsFailure: true });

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
async function fromCells(
  tx: ReadTx,
  isState: boolean,
  ids: readonly string[],
  at?: number,
  row?: string,
) {
  const table = isState ? "t_t2_v1__ver" : "t_t1_v1__ver";
  const id = row ?? (isState ? ENTITY : ROW);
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

const RUNS = propRuns(60);
// A fixed seed by default, so that a run says the same as the last one; the soak runs
// (`PROP_COVERAGE` set) keep fast-check's fresh random seed, `PROP_SEED` replays one.
const SEED =
  process.env["PROP_SEED"] !== undefined
    ? Number(process.env["PROP_SEED"])
    : process.env["PROP_COVERAGE"] === undefined
      ? 20261127
      : undefined;
const DUE = "2026-11-11T06:00:00.000Z";
const NOW_DELETE = "2026-11-10T06:00:00.000Z";
/** The deletions' IDs, in turn. */
const DELETIONS = [7, 8, 9].map((d) => `pi_${String(d).repeat(16)}`);
let newItems = 0;

/**
 * A write sent after the deletions with a `ver` from before at least one deletion event on the
 * row (a confirmation or a cancellation), through the write path: it missed those events, which
 * are L of the conflict criterion (09-references-conflict-sync «冲突判据»).
 */
interface StaleWrite {
  /**
   * The version sent: an index, taken modulo their number, into the row's versions earlier than
   * the last deletion event, ascending.
   */
  readonly ver: number;
  readonly fields: readonly ("f2" | "f3")[];
  readonly value: string;
  /** State tables: the interval, `to` null for open. */
  readonly from: string;
  readonly to: string | null;
  readonly acknowledge?: true;
}
/** What a stale write sent came to: its version, operation and each field's results. */
interface StaleSent {
  readonly ver: number;
  readonly op: number;
  /** The version lies between a deletion's confirmation and its cancellation. */
  readonly between: boolean;
  readonly results: Record<string, string[]>;
}
/** The days a stale write's interval is drawn from: the scenarios', and some far from them. */
const STALE_DAYS = ["2026-09-01", "2026-10-01", ...DAYS, "2026-12-01", "2027-01-01", "2027-02-01"];
const STALE_NOW = "2026-11-10T08:00:00.000Z";
const staleWrite = fc
  .record({
    ver: fc.nat(),
    fields: fc.constantFrom<readonly ("f2" | "f3")[]>(["f2"], ["f3"], ["f2", "f3"]),
    value: fc.constantFrom("1", "5", "x"),
    ends: fc.uniqueArray(fc.nat(STALE_DAYS.length - 1), { minLength: 2, maxLength: 2 }),
    open: fc.boolean(),
    acknowledge: fc.boolean(),
  })
  .map(({ ends, open, acknowledge, ...rest }): StaleWrite => {
    const [a, b] = [...ends].sort((x, y) => x - y) as [number, number];
    return {
      ...rest,
      from: STALE_DAYS[a] as string,
      to: open ? null : (STALE_DAYS[b] as string),
      ...(acknowledge ? { acknowledge: true as const } : {}),
    };
  });
/** None in some samples, one in most, two in some. */
const staleWrites = fc.oneof(
  { weight: 1, arbitrary: fc.constant([] as StaleWrite[]) },
  { weight: 3, arbitrary: fc.array(staleWrite, { minLength: 1, maxLength: 1 }) },
  { weight: 1, arbitrary: fc.array(staleWrite, { minLength: 2, maxLength: 2 }) },
);

/**
 * A scenario op as the store can hold it, each source renamed to its operation's, `S<op>`: as the store records it
 * (write/log.fixture.ts `eventsOfSteps`: every field of a write cites the write's own number, and
 * so does its interval when one is given).
 */
function bySourceOfOp(o: Op, split = false): Op {
  const s = [`S${o.op}`];
  const v = split ? [`S${o.op - 1}`] : s;
  if (o.kind === "write") {
    const { validSources: _, ...rest } = o;
    const fields = Object.fromEntries(
      Object.entries(o.fields).map(([f, x]) => [f, x === undefined ? x : { ...x, sources: s }]),
    );
    const interval = o.valid !== undefined && o.valid !== "corrected_span";
    return { ...rest, fields, ...(interval ? { validSources: v } : {}) } as Op;
  }
  if (o.kind === "revoke") {
    const { validSources: _, ...rest } = o;
    return { ...rest, ...(o.valid !== undefined ? { validSources: v } : {}) } as Op;
  }
  return o;
}

/** The sources the row's writes cite, in seq order. */
const citedOf = (store: PgliteTenantStore, isState: boolean) =>
  store.read(async (tx) =>
    [
      ...new Set(
        (
          await tx.query<{ body: string }>(
            `SELECT c.body FROM log_events e JOIN log_content c ON c.seq = e.seq
             WHERE e.type = 'write.base' AND e.target_row = $1
               AND (c.path LIKE 'sources/%' OR c.path = 'valid_sources')`,
            [isState ? ENTITY : ROW],
          )
        ).rows.flatMap((x) =>
          // A value's sources are `{ source }` objects; an interval's (`valid_sources`) bare seqs.
          (JSON.parse(x.body) as (number | { source?: number })[]).flatMap((e) =>
            typeof e === "number" ? [e] : typeof e.source === "number" ? [e.source] : [],
          ),
        ),
      ),
    ].sort((a, b) => a - b),
  );

/**
 * The row's open items by what they hold: each open conflict item's candidates, by (event, field or
 * "existence"); each open awaiting item's origin event, an undo's or take_previous's proposal left
 * out (the reference evaluator does not list those).
 */
async function itemsHeld(tx: ReadTx, row: string) {
  const open = (
    await tx.query<{ id: string; type: string }>(
      "SELECT id, type FROM pending_items WHERE state = 'open' AND target_row = $1",
      [row],
    )
  ).rows;
  const entries = await itemEntries(
    tx,
    open.map((x) => x.id),
  );
  const candidates = new Set<string>();
  const awaiting = new Set<number>();
  for (const x of open) {
    const e = entries.get(x.id);
    if (e === undefined) continue;
    // The candidates as apply holds them (its entries table), not as the events give them.
    if (x.type === "conflict") {
      const held = await tx.query<{ body: string }>(
        `SELECT c.body FROM pending_entries p JOIN log_content c
           ON c.seq = p.content_seq AND c.path = p.content_path
         WHERE p.item_id = $1 AND p.content_path LIKE 'candidates/%' AND c.body IS NOT NULL`,
        [x.id],
      );
      for (const r of held.rows) {
        const block = JSON.parse(r.body) as {
          event: number;
          items: { field?: string; existence?: number }[];
        };
        for (const it of block.items) candidates.add(`${block.event}/${it.field ?? "existence"}`);
      }
    }
    if (x.type === "awaiting_confirmation" && e.originEvent !== undefined) {
      const revert = await tx.query(
        "SELECT 1 FROM log_content WHERE seq = $1 AND path = 'revert' AND body IS NOT NULL",
        [e.originEvent],
      );
      if (revert.rows.length === 0) awaiting.add(e.originEvent);
    }
  }
  return {
    candidates: [...candidates].sort(),
    awaiting: [...awaiting].sort((a, b) => a - b),
  };
}

/** The open pending items and their entries, as a read of them gives. */
async function openItemsOf(tx: ReadTx) {
  const items = await tx.query<{ id: string; type: string; version_op: unknown }>(
    "SELECT id, type, version_op FROM pending_items WHERE state = 'open' ORDER BY id",
  );
  const entries = await tx.query<{ item_id: string; content_path: string }>(
    "SELECT item_id, content_path FROM pending_entries ORDER BY item_id, content_path",
  );
  return {
    items: items.rows.map((x) => `${x.id} ${x.type} ${Number(x.version_op)}`),
    entries: entries.rows.map((x) => `${x.item_id} ${x.content_path}`),
  };
}

/**
 * Paths a list of positions may hold that the block model does not: the blocks of a write that
 * are not an item's interval or value (its sources, its literal checks), and of its head. Matched
 * by the event's type and the path; any other path fails.
 */
const SKIPPED: readonly { type: string; path: RegExp }[] = [
  // The request's values and intervals as given (data blocks of the head), and the operation's
  // identity blocks (09 §5.1): checked apart, on the fixed histories, to be listed.
  { type: "write.head", path: /^(?:ops\/\d+\/(?:set\/f\d+|valid)|task|request_key|idempotency)$/ },
  // A source's own blocks.
  { type: "source.recorded", path: /^(?:text|request)$/ },
  // A write's value sources, its acknowledgements (listed by their `deps`) and literal checks.
  { type: "write.base", path: /^(?:(?:sources|literal)\/f\d+|ack)\/\d+$/ },
  // An earlier deletion's summary and its results, and an earlier cancellation's results.
  {
    type: "deletion.confirmed",
    path: /^(?:summary|results\/\d+\/(?:existence|fields\/f\d+\/\d+))$/,
  },
  {
    type: "deletion.cancelled",
    path: /^results\/\d+\/(?:existence|fields\/f\d+\/\d+)$/,
  },
  // An item's entries.
  {
    type: "item.created",
    path: /^(?:(?:candidates|current|previous|proposed|impact)\/\d+|scope_valid)$/,
  },
  {
    type: "item.merged",
    path: /^(?:(?:candidates|current|previous|proposed|impact)\/\d+|scope_valid)$/,
  },
  {
    type: "item.refreshed",
    path: /^(?:(?:candidates|current|previous|proposed|impact)\/\d+|scope_valid)$/,
  },
];

/** A list of positions as (giver, item): the block model's terms. Unknown paths are returned apart. */
async function listedOf(
  tx: ReadTx,
  seq: number,
  idOfSeq: ReadonlyMap<number, string>,
): Promise<{ listed: string[]; unknown: string[] }> {
  const r = await tx.query<{ body: string }>(
    "SELECT body FROM log_content WHERE seq = $1 AND path = 'positions'",
    [seq],
  );
  const positions = JSON.parse(r.rows[0]?.body ?? "[]") as { seq: number; path: string }[];
  const seqs = [...new Set(positions.map((p) => p.seq))];
  const types = new Map(
    (
      await tx.query<{ seq: unknown; type: string }>(
        "SELECT seq, type FROM log_events WHERE seq = ANY($1)",
        [seqs] as never,
      )
    ).rows.map((x) => [Number(x.seq), x.type]),
  );
  const listed = new Set<string>();
  const unknown: string[] = [];
  for (const p of positions) {
    const type = types.get(p.seq) ?? "?";
    const item = /^(?:span|fields)\/(f\d+|existence)\/(\d+)$/.exec(p.path);
    const existence = /^existence\/(\d+)$/.exec(p.path);
    const restated = /^restated\/(\d+)$/.exec(p.path);
    if (type === "write.base" && item !== null) {
      listed.add(`written ${p.seq}/${item[1]}/${item[2]}`);
    } else if (type === "write.base" && existence !== null) {
      listed.add(`written ${p.seq}/existence/${existence[1]}`);
    } else if (
      (type === "deletion.confirmed" || type === "deletion.cancelled") &&
      restated !== null
    ) {
      const b = await tx.query<{ body: string }>(
        "SELECT body FROM log_content WHERE seq = $1 AND path = $2",
        [p.seq, p.path],
      );
      const x = JSON.parse(b.rows[0]?.body ?? "{}") as {
        event: number;
        field?: string;
        k?: number;
        existence?: number;
      };
      const target = x.field ?? "existence";
      const k = x.k ?? x.existence ?? 0;
      listed.add(`${idOfSeq.get(p.seq) ?? `?${p.seq}`} ${x.event}/${target}/${k}`);
    } else if (!SKIPPED.some((s) => s.type === type && s.path.test(p.path))) {
      unknown.push(`${type} ${p.seq} ${p.path}`);
    }
  }
  return { listed: [...listed].sort(), unknown };
}

let main: ReusableStore;
let scratch: ReusableStore;
beforeAll(async () => {
  main = await openReusable("saveslot-delete-log-prop-");
  scratch = await openReusable("saveslot-delete-log-prop-scratch-");
}, 120_000);
afterAll(async () => {
  await main?.close();
  await scratch?.close();
}, 120_000);

const both = [
  ["state", STATE, true],
  ["event", EVENT, false],
] as const;

type Compare = (
  store: PgliteTenantStore,
  entries: readonly LogEntry[],
  model: InstanceType<typeof BlockModel>,
  done: readonly { id: string; seq: number }[],
  confirmed?: readonly { id: string; seq: number }[],
) => Promise<void>;

/**
 * The criterion of a deletion as a change of a row (01-objects «版本标记 `ver`»), against the version
 * table, at confirmation or cancellation `seq` (the run's "event" table is the store's timeless one,
 * `time: none`, which the reference models with the event table's rules): a row its results list with an outcome other than `sources_changed`
 * opened or closed a cell there; a row they do not list moved none, but for a row of an event or
 * timeless table revoked before it and after it (apply settles its values from the sources table).
 */
async function criterionHolds(store: PgliteTenantStore, isState: boolean, seq: number) {
  const table = isState ? "t_t2_v1__ver" : "t_t1_v1__ver";
  const id = isState ? ENTITY : ROW;
  await store.read(async (tx) => {
    const listed = (
      await tx.query<{ body: string }>(
        `SELECT body FROM log_content WHERE seq = $1 AND path LIKE 'results/%/target'`,
        [seq],
      )
    ).rows
      .map((x) => JSON.parse(x.body) as { entity?: string; row?: string; outcome?: string })
      .find((t) => t.entity === id || t.row === id);
    const moved = (
      await tx.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM ${table}
         WHERE row_id = $1 AND (rec_from = $2 OR rec_to = $2) AND intent <> 'schema_switch'`,
        [id, seq],
      )
    ).rows[0]?.n as number;
    const revokedAt = async (at: number) =>
      (
        await tx.query(
          `SELECT 1 FROM ${table} WHERE row_id = $1 AND field_id = 'existence' AND revoked
             AND rec_from <= $2 AND (rec_to IS NULL OR rec_to > $2)`,
          [id, at],
        )
      ).rows.length > 0;
    if (listed !== undefined && listed.outcome !== "sources_changed") {
      expect({ seq, outcome: listed.outcome, moved: moved > 0 }).toEqual({
        seq,
        outcome: listed.outcome,
        moved: true,
      });
    } else if (listed === undefined) {
      const exempt = !isState && (await revokedAt(seq - 1)) && (await revokedAt(seq));
      if (!exempt)
        expect({ seq, unlisted: true, moved }).toEqual({ seq, unlisted: true, moved: 0 });
    }
  });
}

const READ_CTX = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: null,
    visibility: { kind: "all" },
    idempotency_key_window: 86_400_000,
    idempotency_window: 86_400_000,
    now: "2026-11-11T05:00:00.000Z",
    confirmation: null,
  });
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Json = any;
/** The days a result gives under `keys`, at any depth. */
const daysUnder = (x: unknown, keys: readonly string[]): Set<string> =>
  new Set(
    [...JSON.stringify(x).matchAll(new RegExp(`"(${keys.join("|")})":"([0-9-]+)"`, "g"))].map(
      (m) => m[2] as string,
    ),
  );

/**
 * What one side gives for an end: a giver whose content is kept states it (`kept`); only givers
 * whose content a deletion still pending took away or listed do (`removed`); or nothing does.
 */
type Giving = "kept" | "removed" | "none";
const either = (a: Giving, b: Giving): Giving =>
  a === "kept" || b === "kept" ? "kept" : a === "removed" || b === "removed" ? "removed" : "none";

/** A version-table cell of `ENTITY` meeting the end looked at. */
interface EndCellRow {
  field_id: string;
  src_event: unknown;
  src_field: string | null;
  src_k: number | null;
  revoked: boolean | null;
  rec_from: unknown;
  vf: string | null;
  vt: string | null;
  at_to: boolean;
}

/**
 * Whether a giver still kept states the end `day` (a date, or `null` for an open end) of `ENTITY`
 * in the state as recorded at one of `ats` (`changes`: the entry's operation, then the one before;
 * `as_of`: the operation read), by the rules of 03-deletion «版本表» ("Who gave an end decides"),
 * read off the version table and the content table, not the implementation's readers. `ids`: the
 * fields of a field's entry (`changes`), or `all` for a row's end (existence, `as_of`'s stretches).
 * A field's own cells meeting the day decide for it; only where they are cut short there (none of
 * their items ends at the day) does the end go to existence: every cell meeting it, of any field
 * or a revoke, decides, and a revoke cell meeting it with an end it does not state looks further
 * (`existence`).
 */
const giverStates = (
  store: PgliteTenantStore,
  ats: readonly number[],
  ids: readonly string[] | "all",
  day: string | null,
): Promise<boolean> =>
  store.read(async (tx) => {
    const { cellGiving, ownGiving, cellsAt, existence } = giversOf(tx, day);
    /**
     * One side: a field's own cells meeting the day decide where one of their items has its end
     * there; where none has (the field cut short by existence: "where the field's cell is cut short
     * by existence"), existence's end decides.
     */
    const sideGiving = async (at: number): Promise<Giving> => {
      const cells = await cellsAt(at);
      if (ids === "all") return existence(at, cells);
      const mine = cells.filter((c) => ids.includes(c.field_id));
      if (mine.length === 0) return "none";
      let out: Giving = "none";
      for (const c of mine)
        out = either(out, c.src_event === null ? await ownGiving(c) : await cellGiving(c));
      return out !== "none" ? out : existence(at, cells);
    };
    for (const at of ats) if ((await sideGiving(at)) === "kept") return true;
    return false;
  });

/**
 * Whether the fields' own items starting at `day` (a stretch's start) give it, as recorded at `at`:
 * 03-deletion «版本表», "whether a stretch is listed is still judged by its own item: a stretch
 * whose values are all withheld and whose own item's start is withheld is not listed, even where
 * the stretch next to it gives that day from kept content". For each field, its cell starting at
 * `day` whose item's interval starts there (a cell no contribution gave, from a deletion's results:
 * its own bounds); a field with no such item takes no part, nor do a revoke's gap or existence. Kept
 * when one of them gives the start from kept content; removed when every one has it withheld (the
 * pending test only by a deletion confirmed after the cell, as the rule has it); none when no field
 * has one (the start is then judged by the point, as `giverStates` does).
 */
const ownStartGiving = (store: PgliteTenantStore, at: number, day: string): Promise<Giving> =>
  store.read(async (tx) => {
    const { cellGiving, ownGiving, cellsAt } = giversOf(tx, day);
    let out: Giving = "none";
    for (const c of await cellsAt(at)) {
      if (c.field_id === "existence" || c.vf !== day) continue;
      out = either(
        out,
        c.src_event === null ? await ownGiving(c) : await cellGiving(c, "from", true),
      );
    }
    return out;
  });

/** The givers `giverStates` reads off the version table and the content table, for the end `day`. */
function giversOf(tx: ReadTx, day: string | null) {
  const listedAfter = async (seq: number, path: string, after: number) =>
    (
      await tx.query(
        "SELECT 1 FROM pending_blocks WHERE seq = $1 AND path = $2 AND deletion_seq > $3",
        [seq, path, after],
      )
    ).rows.length > 0;
  /** Whether an interval `{from, to}` (`to` absent: open) has the end `day` on `side`. */
  const hasEnd = (
    v: { from?: string | null; to?: string | null } | undefined,
    side: "from" | "to" | "either",
  ): boolean => {
    if (v === undefined || v === null) return false;
    if (day === null) return side !== "from" && (v.to === undefined || v.to === null);
    return (side !== "to" && v.from === day) || (side !== "from" && v.to === day);
  };
  /**
   * Whether `day` is an end the write stated itself for the item `field`/`k` of the write whose
   * `write.base` is `event`, its contribution not taken away by a deletion still pending confirmed
   * after the cell was recorded (`recFrom`): 03-deletion «版本表», "an end the write stated is
   * withheld when that item's contribution was taken away by a deletion still pending confirmed
   * after the record"; "Whether a contribution is present", its value source and the source of
   * its interval parameters. Stated: the head's `ops/<i>/valid` gives the day, mode `given` (an
   * open end: `open`). A carried value (an adopted candidate, a write-back) is not looked at here.
   */
  const statedKept = async (
    recFrom: number,
    event: number,
    field: string,
    k: number,
  ): Promise<boolean> => {
    const base = await tx.query<{ path: string; body: string | null }>(
      "SELECT path, body FROM log_content WHERE seq = $1 AND path IN ('target', 'valid_sources', $2)",
      [event, `sources/${field}/${k}`],
    );
    const at = (p: string) => {
      const x = base.rows.find((r) => r.path === p)?.body;
      return x === null || x === undefined ? undefined : JSON.parse(x);
    };
    const i = at("target")?.op_index;
    const intervalFrom = at("valid_sources");
    const valueFrom = at(`sources/${field}/${k}`);
    if (typeof i !== "number" || !Array.isArray(intervalFrom) || !Array.isArray(valueFrom))
      return false;
    if (valueFrom.some((x: { kind?: string; source?: unknown }) => x.kind !== "value"))
      return false;
    const head = (
      await tx.query<{ h: number | null }>(
        "SELECT max(seq)::int AS h FROM log_events WHERE type = 'write.head' AND seq < $1",
        [event],
      )
    ).rows[0]?.h;
    if (head === null || head === undefined) return false;
    const valid = (
      await tx.query<{ body: string | null }>(
        "SELECT body FROM log_content WHERE seq = $1 AND path = $2",
        [head, `ops/${i}/valid`],
      )
    ).rows[0]?.body;
    if (valid === null || valid === undefined) return false;
    const v = JSON.parse(valid);
    const stated =
      day === null
        ? v.to?.mode === "open"
        : [v.from, v.to].some(
            (e: { mode?: string; value?: string } | undefined) =>
              e?.mode === "given" && e.value === day,
          );
    if (!stated) return false;
    const sources = [
      ...new Set([...intervalFrom, ...valueFrom.map((x: { source?: unknown }) => x.source)]),
    ];
    if (!sources.every((x) => Number.isInteger(x))) return false;
    const taken = await tx.query(
      `SELECT 1 FROM pending_blocks WHERE deletion_seq > $1
           AND (seq IN (${sources.join(", ")}) OR (seq = $2 AND path = $3) OR (seq = $4 AND path = $5))`,
      [recFrom, head, `ops/${i}/valid`, event, `fields/${field}/${k}`],
    );
    return taken.rows.length === 0;
  };
  /**
   * A cell a contribution gave: its interval block is found as the version table's giver is (the
   * latest restatement of its item, `restated/<k>` on a deletion or a cancellation, up to the
   * cell, else the item's own `span/<target>/<k>`). It gives the day when that block states it
   * (and is not `dropped`); kept when the block is listed by no deletion still pending, or the day
   * is an end the write stated and its contribution is not taken away (`statedKept`). The
   * pending test leaves out "confirmed after the cell" (stricter than the rule: more refused)
   * unless `after` (`ownStartGiving`, where a removed start fails the check). `side`: which end
   * of the block's interval is looked at.
   */
  const cellGiving = async (
    c: EndCellRow,
    side: "from" | "to" | "either" = "either",
    after = false,
  ): Promise<Giving> => {
    if (c.src_event === null || c.src_field === null) return "none";
    const b = await tx.query<{ seq: unknown; path: string; body: string | null }>(
      `SELECT g.seq, g.path, g.body FROM (
           (SELECT rc.seq, rc.path, rc.body, 1 AS o FROM log_content rc JOIN log_events re ON re.seq = rc.seq
            WHERE re.type IN ('deletion.confirmed', 'deletion.cancelled') AND rc.seq <= $1
              AND rc.path LIKE 'restated/%' AND rc.body IS NOT NULL
              AND (rc.body::jsonb ->> 'event')::bigint = $2 AND rc.body::jsonb ->> 'field' = $3
              AND (rc.body::jsonb ->> 'k')::int = $4
              -- A cancelled deletion's restatement counts no more from the cancellation on
              -- (03-deletion, undo step 6).
              AND NOT (re.type = 'deletion.confirmed' AND EXISTS (
                SELECT 1 FROM deletions cd JOIN log_content ct ON ct.path = 'target'
                  AND ct.body::jsonb ->> 'deletion' = cd.id
                JOIN log_events ce ON ce.seq = ct.seq AND ce.type = 'deletion.cancelled'
                WHERE cd.confirmed_seq = re.seq AND cd.state = 'cancelled' AND ce.op <= $1))
            ORDER BY rc.seq DESC LIMIT 1)
           UNION ALL
           (SELECT seq, path, body, 2 AS o FROM log_content
            WHERE seq = $2 AND path = 'span/' || $3 || '/' || $4::text)
         ) g ORDER BY g.o LIMIT 1`,
      [Number(c.rec_from), Number(c.src_event), c.src_field, c.src_k ?? 0],
    );
    const g = b.rows[0];
    const body =
      g?.body === null || g?.body === undefined ? undefined : (JSON.parse(g.body) as Json);
    const states = body?.status !== "dropped" && hasEnd(body?.valid ?? body?.seen_valid, side);
    if (!states || g === undefined) return "none";
    const pending = after
      ? await listedAfter(Number(g.seq), g.path, Number(c.rec_from))
      : (
          await tx.query("SELECT 1 FROM pending_blocks WHERE seq = $1 AND path = $2", [
            Number(g.seq),
            g.path,
          ])
        ).rows.length > 0;
    if (!pending) return "kept";
    if (await statedKept(Number(c.rec_from), Number(c.src_event), c.src_field, c.src_k ?? 0))
      return "kept";
    return "removed";
  };
  /**
   * A cell no contribution gave, recorded by a deletion's confirmation or cancellation from its
   * `results`: 03-deletion «版本表», "a cell a deletion's confirmation or cancellation recorded
   * from its `results`, which no contribution gave, has its ends counted as resolved, and they are
   * not given when any block of that event's `results` for this row and target (a field or
   * existence) is listed by a later deletion still pending". Its ends are its own bounds.
   */
  const ownGiving = async (c: EndCellRow): Promise<Giving> => {
    const rec = Number(c.rec_from);
    const r = await tx.query<{ seq: unknown; path: string; body: string }>(
      `SELECT c.seq, c.path, c.body FROM log_content c JOIN log_events de ON de.seq = c.seq
         WHERE de.op = $1 AND de.type IN ('deletion.confirmed', 'deletion.cancelled')
           AND c.path LIKE 'results/%' AND c.body IS NOT NULL`,
      [rec],
    );
    const blocks = r.rows.filter((x) => {
      const m = /^results\/(\d+)\//.exec(x.path);
      if (m === null) return false;
      const t = r.rows.find((y) => y.seq === x.seq && y.path === `results/${m[1]}/target`);
      const target = t === undefined ? undefined : (JSON.parse(t.body) as Json);
      if (target?.entity !== ENTITY && target?.row !== ENTITY) return false;
      return c.field_id === "existence"
        ? x.path === `results/${m[1]}/existence`
        : x.path.startsWith(`results/${m[1]}/fields/${c.field_id}/`);
    });
    if (blocks.length === 0) return "none";
    for (const x of blocks) if (await listedAfter(Number(x.seq), x.path, rec)) return "removed";
    return "kept";
  };
  /**
   * Existence a write-back restored (`existence/<k>` with `restored` on a `write.base`: an adopted
   * candidate, a return to the merge base), which has no cell: its latest giving up to `at` (its
   * own `span/existence/<k>`, or a deletion's or cancellation's restatement of it), `applied`,
   * with an end at `day`. 03-deletion «版本表»: "an end cut by existence a later write-back
   * restored goes with that write-back's interval, judged by the block recording it"; a
   * write-back's interval is a resolved end, withheld when "the interval block recording it is
   * listed by such a deletion".
   */
  const restoredGiving = async (at: number): Promise<Giving> => {
    if (day === null) return "none";
    const r = await tx.query<{
      event: unknown;
      k: number;
      op: unknown;
      gseq: unknown;
      gpath: string;
      status: string | null;
      restored: boolean;
      valid: string | null;
    }>(
      `SELECT * FROM (
           SELECT b.seq AS event, split_part(x.path, '/', 2)::int AS k, b.op, b.seq AS gseq,
                  'span/' || x.path AS gpath, x.body::jsonb ->> 'status' AS status,
                  COALESCE((x.body::jsonb ->> 'restored')::boolean, FALSE) AS restored,
                  (SELECT sp.body::jsonb -> 'valid' FROM log_content sp
                    WHERE sp.seq = b.seq AND sp.path = 'span/' || x.path)::text AS valid
           FROM log_events b JOIN log_content x ON x.seq = b.seq AND x.path ~ '^existence/[0-9]+$'
             AND x.body IS NOT NULL
           WHERE b.type = 'write.base' AND b.target_row = $1 AND b.op <= $2
           UNION ALL
           SELECT b.seq, (rc.body::jsonb ->> 'existence')::int, re.op, rc.seq, rc.path,
                  rc.body::jsonb ->> 'status',
                  COALESCE((rc.body::jsonb ->> 'restored')::boolean, FALSE),
                  (rc.body::jsonb -> 'valid')::text
           FROM log_events re
           JOIN log_content rc ON rc.seq = re.seq AND rc.path LIKE 'restated/%' AND rc.body IS NOT NULL
             AND rc.body::jsonb ? 'existence'
           JOIN log_events b ON b.seq = (rc.body::jsonb ->> 'event')::bigint
             AND b.type = 'write.base' AND b.target_row = $1
           WHERE re.type IN ('deletion.confirmed', 'deletion.cancelled') AND re.op <= $2
             AND NOT (re.type = 'deletion.confirmed' AND EXISTS (
                SELECT 1 FROM deletions cd JOIN log_content ct ON ct.path = 'target'
                  AND ct.body::jsonb ->> 'deletion' = cd.id
                JOIN log_events ce ON ce.seq = ct.seq AND ce.type = 'deletion.cancelled'
                WHERE cd.confirmed_seq = re.seq AND cd.state = 'cancelled' AND ce.op <= $2))
         ) g ORDER BY g.op, g.gseq`,
      [ENTITY, at],
    );
    let out: Giving = "none";
    for (const key of new Set(r.rows.map((x) => `${Number(x.event)}/${x.k}`))) {
      const givings = r.rows.filter((x) => `${Number(x.event)}/${x.k}` === key);
      if (!givings.some((x) => x.restored)) continue;
      const last = givings.at(-1);
      if (last === undefined || last.status !== "applied" || last.valid === null) continue;
      if (!hasEnd(JSON.parse(last.valid), "either")) continue;
      const listed = await listedAfter(Number(last.gseq), last.gpath, Number(last.op));
      out = either(out, listed ? "removed" : "kept");
    }
    return out;
  };
  /**
   * The field items lying under the revoke cell `c` (in effect at `at`, no cell of their own
   * there), with their end at `day` on the side of the cell's own end there: 03-deletion «版本表»,
   * "an end that no other cell or item gives, which only a field item lying under a revoke gives,
   * goes with that item, as an end it stated or a resolved one" (a revoke of an interval holds
   * cells where "a field item in effect lay under it"). Called only where nothing else gives the
   * day (`existence`). Each item's latest giving up to `at` (its own `span/<f>/<k>` with the
   * `status` of `fields/<f>/<k>`, or a restatement of it) is `applied` or `corroborated`, overlaps
   * the cell, and ends at `day` on that side; kept when that block is listed by no deletion still
   * pending confirmed after it, or the day is an end the write stated and its contribution is not
   * taken away (`statedKept`).
   */
  const underGiving = async (at: number, c: EndCellRow): Promise<Giving> => {
    if (day === null) return "none";
    const side = c.at_to ? "to" : "from";
    const r = await tx.query<{
      event: number;
      field: string;
      k: number;
      op: number;
      status: string | null;
      valid: string | null;
      gseq: number;
      gpath: string;
    }>(
      `SELECT DISTINCT ON (g.event, g.field, g.k) g.event::int AS event, g.field, g.k,
                g.op::int AS op, g.status, g.valid::text AS valid, g.gseq::int AS gseq, g.gpath
         FROM (
           SELECT b.seq AS event, split_part(sp.path, '/', 2) AS field,
                  split_part(sp.path, '/', 3)::int AS k, b.op, fx.body::jsonb ->> 'status' AS status,
                  sp.body::jsonb -> 'valid' AS valid, b.seq AS gseq, sp.path AS gpath
           FROM log_events b
           JOIN log_content sp ON sp.seq = b.seq AND sp.path ~ '^span/f[0-9]+/[0-9]+$'
             AND sp.body IS NOT NULL
           LEFT JOIN log_content fx ON fx.seq = b.seq AND fx.path = 'fields/' || substring(sp.path FROM 6)
           WHERE b.type = 'write.base' AND b.target_row = $1 AND b.op <= $2
           UNION ALL
           SELECT b.seq, rc.body::jsonb ->> 'field', (rc.body::jsonb ->> 'k')::int, re.op,
                  rc.body::jsonb ->> 'status', rc.body::jsonb -> 'valid', rc.seq, rc.path
           FROM log_events re
           JOIN log_content rc ON rc.seq = re.seq AND rc.path LIKE 'restated/%' AND rc.body IS NOT NULL
           JOIN log_events b ON b.seq = (rc.body::jsonb ->> 'event')::bigint
             AND b.type = 'write.base' AND b.target_row = $1
           WHERE re.type IN ('deletion.confirmed', 'deletion.cancelled') AND re.op <= $2
             AND rc.body::jsonb ? 'field'
             AND NOT (re.type = 'deletion.confirmed' AND EXISTS (
                SELECT 1 FROM deletions cd JOIN log_content ct ON ct.path = 'target'
                  AND ct.body::jsonb ->> 'deletion' = cd.id
                JOIN log_events ce ON ce.seq = ct.seq AND ce.type = 'deletion.cancelled'
                WHERE cd.confirmed_seq = re.seq AND cd.state = 'cancelled' AND ce.op <= $2))
         ) g
         ORDER BY g.event, g.field, g.k, g.op DESC, g.gseq DESC`,
      [ENTITY, at],
    );
    let out: Giving = "none";
    for (const g of r.rows) {
      if (g.status !== "applied" && g.status !== "corroborated") continue;
      if (g.valid === null) continue;
      const v = JSON.parse(g.valid) as { from?: string; to?: string };
      if (!hasEnd(v, side)) continue;
      // Under the cell: the item's interval overlaps the cell's.
      const under =
        (c.vt === null || v.from === undefined || v.from < c.vt) &&
        (v.to === undefined || v.to === null || c.vf === null || v.to > c.vf);
      if (!under) continue;
      if (!(await listedAfter(g.gseq, g.gpath, g.op))) return "kept";
      if (await statedKept(g.op, g.event, g.field, g.k)) return "kept";
      out = "removed";
    }
    return out;
  };
  const cellsAt = async (at: number): Promise<EndCellRow[]> => [
    ...(
      await tx.query<EndCellRow>(
        `SELECT field_id, src_event, src_field, src_k, revoked, rec_from,
                  valid_from::text AS vf, valid_to::text AS vt,
                  ${day === null ? "valid_to IS NULL" : "valid_to::text = $3"} AS at_to
           FROM t_t2_v1__ver
           WHERE row_id = $1 AND rec_from <= $2 AND (rec_to IS NULL OR rec_to > $2)
             AND ${day === null ? "valid_to IS NULL" : "(valid_from::text = $3 OR valid_to::text = $3)"}`,
        day === null ? [ENTITY, at] : [ENTITY, at, day],
      )
    ).rows,
  ];
  /**
   * Existence's end at `day` on the side recorded at `at` (a row's end: 03-deletion «版本表», "a
   * row's end only when every field's end on it is withheld"): any cell meeting the day that gives
   * it, of a field or a revoke, or a cell a deletion's results recorded. A revoke cell meeting the
   * day with an end it does not state ("an end of a revoke that the revoke does not state itself")
   * goes on to existence a write-back restored (`restoredGiving`) and to "the cells that gave that
   * end just before the revoke" (its own operation's, not a later one that recorded its cell
   * again); only where none of those gives the day at all, to the field items under it
   * (`underGiving`).
   */
  /**
   * A field cell meeting the day where its item has no end there, cut by a revoke's interval
   * (03-deletion «版本表», decision §1: "when what is adjacent is a gap left by a revoke, by that
   * revoke's interval"), its gap since recorded over by another operation: "an end left by a
   * revoke whose cell a later write restoring existence has recorded over ... goes with that
   * revoke request's own interval (a revoke request in effect at the read whose interval states
   * the day ...)". So any revoke request in effect at `at`, not only one recorded at the cell's
   * own `rec_from`: the cell outside the gap may have been recorded again later (by a deletion's
   * replay, say). In effect: the latest giving of its `existence/<k>` up to `at` (its own
   * `span/existence/<k>`, or a deletion's or cancellation's restatement of it) is `applied`, and
   * its interval states the day on the side facing the cell (the cell ends where the gap starts,
   * or starts where it ends). Kept unless that block or the head's `ops/<i>/valid` is listed by a
   * deletion still pending confirmed after the giving. Only a cut of the revoke's: the cell's item
   * was recorded before the revoke.
   */
  const revokeCut = async (at: number, c: EndCellRow): Promise<Giving> => {
    if (day === null || c.field_id === "existence") return "none";
    const side = c.vf === day ? "to" : c.vt === day ? "from" : undefined;
    if (side === undefined) return "none";
    const r = await tx.query<{
      event: unknown;
      k: number;
      head: unknown;
      i: number | null;
      op: unknown;
      gseq: unknown;
      gpath: string;
      status: string | null;
      valid: string | null;
    }>(
      `WITH base AS (
           SELECT b.seq, b.op, (t.body::jsonb ->> 'op_index')::int AS i FROM log_events b
           JOIN log_content t ON t.seq = b.seq AND t.path = 'target' AND t.body IS NOT NULL
             AND t.body::jsonb ->> 'intent' = 'revoke' AND t.body::jsonb ->> 'cause' = 'request'
           WHERE b.type = 'write.base' AND b.target_row = $1 AND b.op <= $2
         )
         SELECT * FROM (
           SELECT b.seq AS event, split_part(x.path, '/', 2)::int AS k, b.op AS head, b.i,
                  b.op, b.seq AS gseq, 'span/' || x.path AS gpath,
                  x.body::jsonb ->> 'status' AS status,
                  (SELECT sp.body::jsonb -> 'valid' FROM log_content sp
                    WHERE sp.seq = b.seq AND sp.path = 'span/' || x.path)::text AS valid
           FROM base b JOIN log_content x ON x.seq = b.seq AND x.path ~ '^existence/[0-9]+$'
             AND x.body IS NOT NULL
           UNION ALL
           SELECT b.seq, (rc.body::jsonb ->> 'existence')::int, b.op, b.i, re.op, rc.seq, rc.path,
                  rc.body::jsonb ->> 'status', (rc.body::jsonb -> 'valid')::text
           FROM log_events re
           JOIN log_content rc ON rc.seq = re.seq AND rc.path LIKE 'restated/%' AND rc.body IS NOT NULL
             AND rc.body::jsonb ? 'existence'
           JOIN base b ON b.seq = (rc.body::jsonb ->> 'event')::bigint
           WHERE re.type IN ('deletion.confirmed', 'deletion.cancelled') AND re.op <= $2
             AND NOT (re.type = 'deletion.confirmed' AND EXISTS (
                SELECT 1 FROM deletions cd JOIN log_content ct ON ct.path = 'target'
                  AND ct.body::jsonb ->> 'deletion' = cd.id
                JOIN log_events ce ON ce.seq = ct.seq AND ce.type = 'deletion.cancelled'
                WHERE cd.confirmed_seq = re.seq AND cd.state = 'cancelled' AND ce.op <= $2))
         ) g ORDER BY g.op, g.gseq`,
      [ENTITY, at],
    );
    let out: Giving = "none";
    for (const key of new Set(r.rows.map((x) => `${Number(x.event)}/${x.k}`))) {
      const last = r.rows.filter((x) => `${Number(x.event)}/${x.k}` === key).at(-1);
      if (last === undefined || last.status !== "applied" || last.valid === null) continue;
      const v = JSON.parse(last.valid) as { from?: string; to?: string };
      if (v[side] !== day) continue;
      // The revoke cut the cell only if the cell's item was recorded before it: a later write's
      // cell meets the day because another write's end is there, not the revoke's cut.
      if (!(c.src_event !== null && Number(c.src_event) < Number(last.event))) continue;
      const listed =
        (await listedAfter(Number(last.gseq), last.gpath, Number(last.op))) ||
        (await listedAfter(Number(last.head), `ops/${last.i ?? 0}/valid`, Number(last.op)));
      out = either(out, listed ? "removed" : "kept");
    }
    return out;
  };
  const existence = async (at: number, cells: readonly EndCellRow[]): Promise<Giving> => {
    let out: Giving = "none";
    const lent: EndCellRow[] = [];
    for (const c of cells) {
      const g = c.src_event === null ? await ownGiving(c) : await cellGiving(c);
      if (g === "kept") return "kept";
      out = either(out, g);
      if (g === "none" && c.field_id === "existence" && c.revoked === true) lent.push(c);
      if (g === "none" && c.src_event !== null) {
        const cut = await revokeCut(at, c);
        if (cut === "kept") return "kept";
        out = either(out, cut);
      }
    }
    if (lent.length === 0) return out;
    out = either(out, await restoredGiving(at));
    if (out === "kept") return out;
    for (const c of lent) {
      const own = (
        await tx.query<{ op: unknown }>("SELECT op FROM log_events WHERE seq = $1", [
          Number(c.src_event),
        ])
      ).rows[0]?.op;
      const before = Number(own ?? c.rec_from) - 1;
      out = either(out, await existence(before, await cellsAt(before)));
      if (out === "kept") return out;
    }
    if (out === "none") for (const c of lent) out = either(out, await underGiving(at, c));
    return out;
  };
  return { cellGiving, ownGiving, cellsAt, existence };
}

/**
 * On a state table, under the deletions pending, checks of the days the reads give.
 *
 * `as_of`, at each operation probed (each `changes` entry's and the one before): every end of a
 * stretch it gives, a date or open, is stated by a giver still kept (`giverStates`, `all`). A day
 * only removed content states has no such giver: the block of a kept item resolved from removed
 * content has it among its `deps` and is on that deletion's list of positions (09 §3.5 rule 1).
 * A stretch it lists with every value withheld has a start of its own given: one, and where a
 * field's own item starts there, not withheld in every such item (`ownStartGiving`).
 *
 * `changes`: every day an entry gives is one `as_of` gives at the entry's operation or just before
 * it, or one a giver still kept states (`giverStates`, the entry's field, the side after then the
 * side before). `as_of` leaves out such a day where the stretches on both sides of it hold the
 * same value after the operation (merged) and the side before is withheld or not listed (revoked).
 * `valid_to_inclusive` is not checked: it is `valid_to` less a day, and `valid_to` is.
 */
async function changesDaysInAsOf(
  store: PgliteTenantStore,
  seen: {
    daysChecked: number;
    giverDays: number;
    endsLeftOut: number;
    asOfEndsChecked: number;
    nothingLeftChecked: number;
  },
) {
  const ctx = READ_CTX();
  const ch: Json = await history(store, ctx, {
    table: "entities",
    mode: "changes",
    since: 0,
  } as never);
  const read = new Map<number, Json>();
  const asOf = async (op: number): Promise<Json> => {
    const had = read.get(op);
    if (had !== undefined) return had;
    const r = await history(store, ctx, {
      table: "entities",
      entity: ENTITY,
      mode: "as_of",
      as_of: op,
    } as never).catch(() => ({ rows: [] }));
    read.set(op, r);
    return r;
  };
  const ENDS = ["valid_from", "valid_to"] as const;
  for (const e of ch.changes as Json[]) {
    if (e.target?.entity !== ENTITY) continue;
    const [at, before] = [await asOf(e.seq), await asOf(e.seq - 1)];
    const known = new Set([...daysUnder(at.rows, ENDS), ...daysUnder(before.rows, ENDS)]);
    for (const [name, value] of Object.entries(e.fields as Record<string, Json>)) {
      for (const p of Array.isArray(value) ? value : []) {
        for (const end of ENDS) {
          // An end left out: its key absent (an open end is null, not absent).
          if (p.valid !== undefined && !(end in p.valid)) seen.endsLeftOut++;
          const day = p.valid?.[end];
          if (typeof day !== "string") continue;
          seen.daysChecked++;
          if (known.has(day)) continue;
          const ids = name === "*" ? "all" : Object.keys(NAME).filter((f) => NAME[f] === name);
          if (await giverStates(store, [e.seq, e.seq - 1], ids, day)) {
            seen.giverDays++;
            continue;
          }
          expect({
            seq: e.seq,
            field: name,
            end,
            day,
            accepted: false,
            entry: e,
            at,
            before,
          }).toMatchObject({ accepted: true });
        }
      }
    }
  }
  for (const [op, r] of read) {
    const checked = new Set<string>();
    for (const row of (r.rows ?? []) as Json[]) {
      // A stretch with no value given (a value withheld, its key absent, and every other field
      // without one, null) is listed only with a start of its own given (03-deletion «版本表»):
      // never with no start, and not where the fields' own items starting there all have it
      // withheld, whatever the stretch next to it gives. Where no field has an own item starting
      // there, the start by the point decides, checked below.
      const given = Object.values((row.values ?? {}) as Record<string, unknown>);
      if (given.length < fields.length && given.every((v) => v === null)) {
        seen.nothingLeftChecked++;
        const own =
          typeof row.valid_from === "string"
            ? await ownStartGiving(store, op, row.valid_from)
            : "removed";
        if (own === "removed")
          expect({ as_of: op, listed: row, own, rows: r.rows, accepted: false }).toEqual({
            as_of: op,
            listed: row,
            own,
            rows: r.rows,
            accepted: true,
          });
      }
      for (const end of ENDS) {
        if (!(end in row)) continue;
        const day = row[end] as string | null;
        if (end === "valid_from" && typeof day !== "string") continue;
        if (checked.has(String(day))) continue;
        checked.add(String(day));
        seen.asOfEndsChecked++;
        if (await giverStates(store, [op], "all", day)) continue;
        expect({ as_of: op, end, day, rows: r.rows, accepted: false }).toEqual({
          as_of: op,
          end,
          day,
          rows: r.rows,
          accepted: true,
        });
      }
    }
  }
}

/** The three sides and the block model, after the deletions so far. */
function compareOn(schema: TableSchema, unknownPaths: Set<string>): Compare {
  const isState = schema.kind === "state";
  return async (
    store: PgliteTenantStore,
    entries: readonly LogEntry[],
    model: InstanceType<typeof BlockModel>,
    done: readonly { id: string; seq: number }[],
    /** Every deletion confirmed, cancelled ones too: a list names an earlier one by its seq. */
    confirmed: readonly { id: string; seq: number }[] = done,
  ) => {
    const id = isState ? ENTITY : ROW;
    const ids = ["f2", "f3"];
    const ref = evaluateLog(schema, entries as LogEntry[]).final;
    // What a read shows (`readable`): a field empty all along with no giver is not compared, as
    // the store may keep an empty cell where the reference lists nothing (a row created again).
    const refView = readable({
      exists: ref.exists,
      gaps: ref.gaps,
      fields:
        ref.exists || isState
          ? Object.fromEntries(
              ids.map((f) => [f, (ref.fields as Record<string, unknown>)[f] ?? []]),
            )
          : {},
    });
    // The source table holds the items in effect only: candidates and awaiting writes are in the
    // pending items, compared live against replayed (a deletion finds their contributions from
    // the log, not this table).
    const refItems = ref.items
      .filter((x) => x.status === "applied" || x.status === "corroborated")
      .flatMap((x) => {
        const v = (isState ? x.valid : [WHOLE]) as { from: string | null; to: string | null }[];
        return v.map((s) => `${x.event}/${x.target}/${x.k} ${x.status} ${s.from}..${s.to}`);
      })
      .sort();
    const read = (s: PgliteTenantStore) =>
      s.read(async (tx) => ({
        view: readable(await fromCells(tx, isState, ids)),
        items: await storedItems(tx, id),
        open: await openItemsOf(tx),
        held: await itemsHeld(tx, id),
      }));
    const live = await read(store);
    expect({ view: live.view, items: live.items }).toEqual({ view: refView, items: refItems });
    // The items as the reference evaluator holds them: an open conflict item's candidates are its
    // candidates not closed; an open awaiting item's origin, its awaiting writes not closed.
    const open = ref.items.filter((x) => (x as { closed?: true }).closed !== true);
    expect(live.held).toEqual({
      candidates: [
        ...new Set(
          open.filter((x) => x.status === "candidate").map((x) => `${x.event}/${x.target}`),
        ),
      ].sort(),
      awaiting: [
        ...new Set(open.filter((x) => x.status === "awaiting").map((x) => x.event as number)),
      ].sort((a, b) => a - b),
    });
    await scratch.reset();
    const r = await reconcileLog({ live: store, scratch: scratch.store });
    expect(r.mismatches).toEqual([]);
    expect(await read(scratch.store)).toEqual(live);
    // Each confirmed deletion's list is what apply marks pending (09 §5.9 `pending_blocks`), live
    // and replayed alike.
    for (const d of done) {
      const marked = (s: PgliteTenantStore) =>
        s.read(async (tx) =>
          (
            await tx.query<{ seq: unknown; path: string }>(
              "SELECT seq, path FROM pending_blocks WHERE deletion_seq = $1",
              [d.seq],
            )
          ).rows
            .map((x) => `${Number(x.seq)} ${x.path}`)
            .sort(),
        );
      const listed = await store.read(async (tx) =>
        (
          JSON.parse(
            (
              await tx.query<{ body: string }>(
                "SELECT body FROM log_content WHERE seq = $1 AND path = 'positions'",
                [d.seq],
              )
            ).rows[0]?.body ?? "[]",
          ) as { seq: number; path: string }[]
        )
          .map((x) => `${x.seq} ${x.path}`)
          .sort(),
      );
      expect({ deletion: d.id, pending: await marked(store) }).toEqual({
        deletion: d.id,
        pending: listed,
      });
      expect({ deletion: d.id, pending: await marked(scratch.store) }).toEqual({
        deletion: d.id,
        pending: listed,
      });
    }
    // Rule 1, apart from the delete operation's code: each deletion's list as the block model has it.
    const idOfSeq = new Map(confirmed.map((d) => [d.seq, d.id]));
    for (const d of done) {
      const { listed, unknown } = await store.read((tx) => listedOf(tx, d.seq, idOfSeq));
      for (const u of unknown) unknownPaths.add(u);
      const blocks = model.deletions.get(d.id)?.positions ?? new Set();
      const want = [...blocks]
        .map((b) => `${b.kind === "written" ? "written" : b.from} ${b.item}`)
        .sort();
      expect({ deletion: d.id, listed: [...new Set(listed)] }).toEqual({
        deletion: d.id,
        listed: [...new Set(want)],
      });
    }
  };
}

describe.each(both)("%s table", (_, schema: TableSchema, isState) => {
  const seen = {
    samples: 0,
    compared: 0,
    deletions: 0,
    skipped: 0,
    referenced: 0,
    /** Deletions of an interval's own source (a split write's, or a revoke's). */
    intervalSource: 0,
    revokeInterval: 0,
    cancelled: 0,
    /** Samples where a deletion was carried out with another still pending, then checked. */
    executedWithPending: 0,
    /** Days of `changes` entries checked against `as_of` (state table). */
    daysChecked: 0,
    /** Ends of `changes` entries left out (from removed content), among those checked. */
    endsLeftOut: 0,
    /** Of those, days `as_of` leaves out that a cell giving them states itself (`giverStates`). */
    giverDays: 0,
    /** Ends of `as_of` stretches checked against their givers (`giverStates`), at the ops probed. */
    asOfEndsChecked: 0,
    /** `as_of` stretches with every value withheld, checked to have a start of their own given. */
    nothingLeftChecked: 0,
    /** Samples that sent a stale write after the deletions (`StaleWrite`) and compared after it. */
    stale: 0,
    /** Stale writes taken, by what one of their fields came to: a candidate, or applied. */
    staleCandidate: 0,
    staleApplied: 0,
    /** Stale writes whose version lies between a deletion's confirmation and its cancellation. */
    staleBetween: 0,
    /** Stale writes refused, the reference refusing them too. */
    staleRefused: 0,
  };
  const refused: Record<string, number> = {};
  const unknownPaths = new Set<string>();

  const compare = compareOn(schema, unknownPaths);

  /**
   * Sends stale write `s` (the `k`th of the sample) and gives the reference evaluator's entry for
   * it: `none` when the row has no version before its last deletion event; `refused` when the
   * write path refuses it as not implemented (counted, not compared); `rejected` when it is
   * refused and the reference evaluator refuses it too. Any other refusal, or a refusal of one
   * side only, fails.
   */
  const sendStale = async (
    store: PgliteTenantStore,
    entries: readonly LogEntry[],
    s: StaleWrite,
    k: number,
  ): Promise<
    "none" | { refused: string } | { rejected: true } | { entry: LogEntry; sent: StaleSent }
  > => {
    const id = isState ? ENTITY : ROW;
    const events = entries.filter((e) => e.kind === "deletion" || e.kind === "cancel");
    const last = events.at(-1)?.op;
    if (last === undefined) return "none";
    const versions = await store.read(async (tx) =>
      (
        await tx.query<{ v: unknown }>(
          `SELECT DISTINCT rec_from AS v FROM ${isState ? "t_t2_v1__ver" : "t_t1_v1__ver"}
           WHERE row_id = $1 AND intent <> 'schema_switch' ORDER BY 1`,
          [id],
        )
      ).rows.map((x) => Number(x.v)),
    );
    const earlier = versions.filter((v) => v < last);
    if (earlier.length === 0) return "none";
    const ver = earlier[s.ver % earlier.length] as number;
    // The version is current when the row has none after it (01-objects «版本标记 `ver`»).
    const current = !versions.some((v) => v > ver);
    const between = entries.some(
      (d) =>
        d.kind === "deletion" &&
        d.op <= ver &&
        entries.some(
          (c) => c.kind === "cancel" && (c as { id?: string }).id === d.id && c.op > ver,
        ),
    );
    const tail = (await store.read(readTail))?.seq ?? 0;
    const params = {
      sv: 1,
      idempotency_key: `stale-${k}`,
      ops: [
        {
          intent: "update",
          table: isState ? "entities" : "rows",
          ...(isState ? { entity: ENTITY } : { row: ROW }),
          ver: `v${ver}.0`,
          ...(s.acknowledge ? { acknowledge: ["overwrite"] } : {}),
          ...(isState ? { valid_from: s.from, valid_to: s.to ?? "open" } : {}),
          set: Object.fromEntries(s.fields.map((f) => [NAME[f] as string, s.value])),
        },
      ],
    };
    /** The reference evaluator's entry, its source named `S<seq>` and its event `base`. */
    const entryOf = (op: number, base: number, source: number): LogEntry =>
      ({
        kind: "write",
        op,
        event: base,
        seen: ver,
        ...(current ? { seenCurrent: true } : {}),
        ...(isState
          ? {
              valid: {
                from: { mode: "given", value: s.from },
                to: s.to === null ? { mode: "open" } : { mode: "given", value: s.to },
              },
              validSources: [`S${source}`],
            }
          : {}),
        fields: Object.fromEntries(
          s.fields.map((f) => [f, { value: s.value, sources: [`S${source}`] }]),
        ),
        ...(s.acknowledge ? { acknowledge: ["overwrite"] } : {}),
      }) as LogEntry;
    const refStep = (entry: LogEntry) =>
      evaluateLog(schema, [...entries, entry]).steps.find((x) => x.entry === entry);
    let receipt: Json;
    try {
      receipt = await store.write((tx) =>
        writeInTx(tx, {
          actor: USER as never,
          task: `stale-${k}`,
          now: STALE_NOW,
          windows: { requestKey: 600_000, idempotencyKey: 86_400_000 },
          visibility: { kind: "all" },
          params,
          reads: readBufferOf(store),
          newId: (kind) =>
            kind === "item"
              ? `pi_ZZ${String(++newItems).padStart(14, "0")}`
              : `s_8${String(++newItems).padStart(15, "0")}`,
        }),
      );
    } catch (e) {
      if (!(e instanceof WriteError)) throw e;
      const reason = String((e.detail as { reason?: unknown }).reason);
      if (reason === "not_implemented")
        return {
          refused: `stale ${String((e.detail as { kind?: unknown }).kind ?? e.message)}`,
        };
      // A write leaving a required field without a value where the entity exists (judge's gap
      // check): the request is invalid, a check the reference evaluator does not model. Counted.
      if (e.code === "validation_failed" && reason === "write")
        return { refused: "stale validation_failed write" };
      const step = refStep(entryOf(tail + 1, tail + 3, tail + 2));
      expect({ ver, refused: `${e.code} ${reason}`, reference: step?.refused }).toEqual({
        ver,
        refused: `${e.code} ${reason}`,
        reference: true,
      });
      return { rejected: true };
    }
    const op = Number(receipt.seq);
    const { base, source, recordedCurrent } = await store.read(async (tx) => {
      const evs = (
        await tx.query<{ seq: unknown; type: string }>(
          "SELECT seq, type FROM log_events WHERE seq >= $1 ORDER BY seq",
          [op],
        )
      ).rows.map((x) => ({ seq: Number(x.seq), type: x.type }));
      const b = evs.find((x) => x.type === "write.base")?.seq;
      const cited = (
        await tx.query<{ body: string }>(
          "SELECT body FROM log_content WHERE seq = $1 AND path LIKE 'sources/%' AND body IS NOT NULL",
          [b ?? 0],
        )
      ).rows.flatMap((x) => (JSON.parse(x.body) as { source: number }[]).map((y) => y.source));
      const v = (
        await tx.query<{ body: string }>(
          "SELECT body FROM log_content WHERE seq = $1 AND path = 'ops/0/target'",
          [op],
        )
      ).rows[0]?.body;
      // A write whose every field is a no-op cites none: the request's own source, recorded by it.
      const own = evs.filter((x) => x.type === "source.recorded").map((x) => x.seq);
      return {
        base: b,
        source: [...new Set(cited.length > 0 ? cited : own)],
        recordedCurrent: (JSON.parse(v ?? "{}") as { ver?: { current?: true } }).ver?.current,
      };
    });
    // At most one source, the request's own; the version's currency as the write recorded it.
    expect({ op, sources: source.length <= 1, current: recordedCurrent === true }).toEqual({
      op,
      sources: true,
      current,
    });
    // With none recorded, a name no other entry has (nothing deletes it). A write whose every
    // field is a no-op has no `write.base`: its head's number stands for its event.
    const entry = entryOf(op, base ?? op, source[0] ?? op);
    const step = refStep(entry);
    expect({ ver, op, reference: step?.refused }).toEqual({ ver, op, reference: false });
    // A field's results: a list by stretch on a state table, one result on an event table.
    const results = Object.fromEntries(
      s.fields.map((f) => {
        const r = receipt.ops?.[0]?.fields?.[NAME[f] as string] ?? [];
        return [f, (Array.isArray(r) ? r : [r]).map((x: { result: string }) => x.result)];
      }),
    );
    return { entry, sent: { ver, op, between, results } };
  };

  const checkSample = async (
    raw: readonly Op[],
    decisions: readonly import("@fluxvita/saveslot-kernel/testing").Decision[],
    picks: readonly number[],
    mask = 0,
    stale: readonly StaleWrite[] = [],
  ): Promise<StaleSent[]> => {
    const sent: StaleSent[] = [];
    seen.samples++;
    // Which ops' intervals cite a source of their own (recorded just before the op, at op - 1):
    // those the mask names and that have room for it, the layout taken from the ops unsplit (a
    // source's name does not change where events land).
    const wanted = (op: number) => ((mask >>> (Math.floor(op / 10) % 30)) & 1) === 1;
    const layout = eventsOfSteps(
      {
        table: (isState ? "t2" : "t1") as never,
        target: isState ? { entity: ENTITY as never } : { row: ROW as never },
        shape: shape(schema),
        granularity: "date" as const,
      },
      judged(schema, raw.map((o) => bySourceOfOp(o)).map(asWritten), decisions).steps,
      (after, n) => after + 1 + n,
    );
    const room = new Set(
      layout.flatMap((evs, k) => {
        const head = evs[0]?.seq as number;
        // Not the first op (the slot and the decoy row come before it); after that, a filler head
        // and the source after it need two numbers free before the op.
        if (k === 0) return [];
        const before = layout[k - 1]?.at(-1)?.seq ?? 0;
        return before < head - 2 ? [head] : [];
      }),
    );
    const split = (op: number) => wanted(op) && room.has(op);
    const ops = raw.map((o) => bySourceOfOp(o, split(o.op))).map(asWritten);
    const { steps } = judged(schema, ops, decisions);
    const ctx = {
      table: (isState ? "t2" : "t1") as never,
      target: isState ? { entity: ENTITY as never } : { row: ROW as never },
      shape: shape(schema),
      granularity: "date" as const,
    };
    // No table of the compiled slot refers to another, so no revoke there awaits referrers: a
    // sample whose generator marks one as referred to (high impact ②) is not a history this store
    // can hold, and is skipped.
    if (
      steps.some((x) => x.op.kind === "revoke" && (x.op as { referenced?: boolean }).referenced)
    ) {
      seen.referenced++;
      return sent;
    }
    const perStep = eventsOfSteps(
      ctx,
      steps,
      (after, n) => after + 1 + n,
      (op) => (split(op) ? [op - 1] : [op]),
    );
    const collides = perStep.some((evs, k) => {
      const next = perStep[k + 1]?.[0]?.seq;
      return next !== undefined && (evs.at(-1)?.seq ?? 0) >= next;
    });
    if (collides) {
      seen.skipped++;
      return sent;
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
      const own = split(head);
      for (let tail = (await store.read(readTail))?.seq ?? 0; tail < head - (own ? 3 : 1); tail++) {
        await run(store, [filler]);
      }
      // The interval's own source, recorded just before the op (after a filler head: a source is
      // not an operation's first event).
      if (own)
        await run(store, [
          filler,
          {
            type: "source.recorded",
            slot: SLOT,
            blocks: {
              target: {
                source_id: `s_${String(head - 1).padStart(16, "0")}`,
                kind: "agent_note",
                level: "agent_inferred",
              },
              text: { text: `the interval of #${head}` },
            },
          } as NewEvent,
        ]);
      await run(
        store,
        evs.map((e) => ({ type: e.type as never, slot: SLOT, blocks: e.blocks as never })),
      );
    }
    const kept = steps.map((x) => x.op);
    const records = steps.map((x) => x.judgement.record);
    // No table of the compiled slot refers to another: neither may be referred to, as the
    // delete operation reads it from the slot.
    const model = new BlockModel({ ...shape(schema), referable: false }, records);
    const entries: LogEntry[] = [...kept];
    const done: { id: string; seq: number }[] = [];
    /** Every deletion confirmed, cancelled since or not: its seq names it in the lists. */
    const confirmed: { id: string; seq: number }[] = [];
    const anchorDir = mkdtempSync(join(tmpdir(), "saveslot-delete-log-anchor-"));
    const anchor = openFileAnchorStore(join(anchorDir, "anchor.json"));
    const cancelCtx = createOpsContext({
      tenant: TENANT,
      actor: USER,
      trigger: null,
      task: null,
      visibility: { kind: "all" },
      idempotency_key_window: 86_400_000,
      idempotency_window: 86_400_000,
      now: NOW_DELETE,
      confirmation: null,
    });
    try {
      for (const [n, pick] of picks.entries()) {
        const cited = (await citedOf(store, isState)).filter(
          (s) => !entries.some((e) => e.kind === "deletion" && e.sources.includes(`S${s}`)),
        );
        if (cited.length === 0) break;
        const src = cited[pick % cited.length] as number;
        const id = DELETIONS[n] as string;
        const out = await store.write(async (tx) => {
          try {
            const plan = await planDeletionOf(tx, { slot: SLOT, sources: [src as never] });
            const { seq } = await appendDeletion(tx, plan, {
              id,
              dueAt: DUE,
              newId: () => `pi_YY${String(++newItems).padStart(14, "0")}`,
              actor: USER as never,
              now: NOW_DELETE as never,
            });
            return { seq: seq as number };
          } catch (e) {
            if (e instanceof JudgeError) return { refused: `judge ${e.reason}` };
            if (e instanceof WriteError && e.detail.reason === "not_implemented")
              return { refused: String((e.detail as { kind?: unknown }).kind) };
            throw e;
          }
        });
        if ("refused" in out) {
          refused[out.refused] = (refused[out.refused] ?? 0) + 1;
          break;
        }
        try {
          model.confirm(id, deletedContributions(kept, new Set([`S${src}`]), isState));
        } catch (e) {
          if (!(e instanceof JudgeError)) throw e;
          refused[`model ${e.reason}: ${e.message}`] =
            (refused[`model ${e.reason}: ${e.message}`] ?? 0) + 1;
          break;
        }
        entries.push({ kind: "deletion", op: out.seq as never, id, sources: [`S${src}`] });
        done.push({ id, seq: out.seq });
        confirmed.push({ id, seq: out.seq });
        seen.deletions++;
        await criterionHolds(store, isState, out.seq);
        // Whose interval the deleted source was: a split write's (its own source) or a revoke's.
        const interval = kept.filter(
          (o) => (o.kind === "write" || o.kind === "revoke") && o.validSources?.includes(`S${src}`),
        );
        if (
          interval.some(
            (o) =>
              o.kind === "revoke" ||
              !Object.values(
                (o as unknown as { fields: Record<string, { sources?: string[] }> }).fields,
              ).some((x) => x?.sources?.includes(`S${src}`)),
          )
        )
          seen.intervalSource++;
        if (interval.some((o) => o.kind === "revoke")) seen.revokeInterval++;
        await compare(store, entries, model, done, confirmed);
        if (isState) await changesDaysInAsOf(store, seen);
        // A deletion still pending cancelled, in about half the samples.
        if (((pick >> 4) & 1) === 1 && done.length > 0) {
          const victim = done[(pick >> 5) % done.length] as { id: string; seq: number };
          const request = { content: JSON.stringify({ id: victim.id, decision: "cancel" }) };
          let receipt: Awaited<ReturnType<typeof cancelDeletion>>;
          try {
            receipt = await cancelDeletion(store, anchor, cancelCtx as never, {
              id: victim.id,
              request,
            });
          } catch (e) {
            if (e instanceof JudgeError) {
              refused[`cancel judge ${e.reason}`] = (refused[`cancel judge ${e.reason}`] ?? 0) + 1;
              break;
            }
            if (e instanceof WriteError && e.detail.reason === "not_implemented") {
              const k = `cancel ${String((e.detail as { kind?: unknown }).kind)}`;
              refused[k] = (refused[k] ?? 0) + 1;
              break;
            }
            throw e;
          }
          const cseq = Number(String(receipt.item_ver).split(".")[1]);
          model.cancel(victim.id);
          entries.push({ kind: "cancel", op: cseq as never, id: victim.id } as LogEntry);
          done.splice(done.indexOf(victim), 1);
          // Its restatements are named by the deletion it cancels, as the block model names them.
          confirmed.push({ id: victim.id, seq: cseq });
          seen.cancelled++;
          // The criterion at a cancellation too (its results by the same rule).
          await criterionHolds(store, isState, cseq);
          // A row's version there exactly when the reference has the row after (04-contract-types
          // `cancelled.rows`: absent for one that does not exist).
          const ref = evaluateLog(schema, entries).final;
          const row = receipt.cancelled.rows.find(
            (r) => (r.target.row ?? r.target.entity) === (isState ? ENTITY : ROW),
          );
          if (row !== undefined)
            expect({ ver: row.ver !== undefined }).toEqual({ ver: ref.exists });
          // Sent again: replayed, the same rows and items put back.
          const again = await cancelDeletion(store, anchor, cancelCtx as never, {
            id: victim.id,
            request,
          });
          expect(again.replayed).toBe(true);
          expect(again.cancelled.rows).toEqual(receipt.cancelled.rows);
          expect(again.cancelled.restored).toEqual(receipt.cancelled.restored);
          await compare(store, entries, model, done, confirmed);
        }
      }
      // Writes that missed a deletion event: each sent with a version of the row from before the
      // last deletion event on it, through the write path, judged with every deletion event after
      // that version as L of the conflict criterion (09-references-conflict-sync «冲突判据»); the
      // reference evaluator given the same write in log order. Then the same three ways agree.
      for (const [k, s] of stale.entries()) {
        const out = await sendStale(store, entries, s, k);
        if (out === "none") break;
        if ("refused" in out) {
          refused[out.refused] = (refused[out.refused] ?? 0) + 1;
          break;
        }
        if ("rejected" in out) {
          seen.staleRefused++;
          break;
        }
        entries.push(out.entry);
        sent.push(out.sent);
        const results = Object.values(out.sent.results).flat();
        if (results.includes("candidate")) seen.staleCandidate++;
        if (results.includes("applied")) seen.staleApplied++;
        if (out.sent.between) seen.staleBetween++;
      }
      if (sent.length > 0) {
        seen.stale++;
        await compare(store, entries, model, done, confirmed);
        if (isState) await changesDaysInAsOf(store, seen);
      }
      // A deletion carried out while another is still pending: the days both reads give are
      // checked again (03-deletion «版本表»; the entries at the erased stretch's ends included).
      if (isState && done.length >= 2) {
        const first = done[0] as { id: string; seq: number };
        let executed = true;
        try {
          await executeDeletion(store, anchor, {
            tenant: TENANT as never,
            id: first.id,
            now: NOW_DELETE,
          });
        } catch (e) {
          if (!(e instanceof WriteError && e.detail.reason === "not_implemented")) throw e;
          const k = `execute ${String((e.detail as { kind?: unknown }).kind)}`;
          refused[k] = (refused[k] ?? 0) + 1;
          executed = false;
        }
        if (executed) {
          seen.executedWithPending++;
          await changesDaysInAsOf(store, seen);
        }
      }
    } finally {
      rmSync(anchorDir, { recursive: true, force: true });
    }
    if (done.length > 0) seen.compared++;
    return sent;
  };

  /** Seed 20261127 of the days check, as the property builds it (the fixed samples below). */
  const cancelledSample = async () => {
    await checkSample(
      [
        {
          kind: "write",
          op: 10,
          event: 11,
          seen: 0,
          valid: { from: { mode: "given", value: "2026-10-01" }, to: { mode: "open" } },
          fields: { f2: { value: "1", sources: ["S6"] } },
          acknowledge: ["overwrite"],
        },
        {
          kind: "write",
          op: 20,
          event: 21,
          seen: 0,
          valid: {
            from: { mode: "given", value: "2026-11-01" },
            to: { mode: "given", value: "2026-11-03" },
          },
          fields: { f2: { value: "9", sources: ["S6"], explicit: false } },
        },
      ] as unknown as Op[],
      [{ after: 1812539571, pick: 0, kind: "previous", flag: 0, focus: false }] as never,
      [34181424, 0],
      0,
    );
  };
  /** The operation of the store's only `deletion.cancelled`, after `cancelledSample`. */
  const cancelledAt = () =>
    main.store.read(async (tx) =>
      Number(
        (
          await tx.query<{ seq: unknown }>(
            "SELECT seq FROM log_events WHERE type = 'deletion.cancelled'",
          )
        ).rows[0]?.seq,
      ),
    );

  it.runIf(isState)(
    "a cancelled deletion's restatement gives no cell its cancellation recorded (fixed sample)",
    async () => {
      // Seed 20261127 of the days check: B from 10-01 (#1, S10); a write over 11-01..11-03 seen
      // before #1, a candidate (#2, S20); its item resolved by taking the previous value, which
      // leaves 11-01..11-03 with no value (#3, deps #1 and #2). Deletion D1 of S10 restates #3 as
      // dropped, with no interval; D1 cancelled; deletion D2 of S20 lists #3's interval block. The
      // cell #3 has from the cancellation on is given by #3's own block, not D1's restatement
      // (03-deletion, undo step 6), and its end 11-01 is not given while D2 is pending
      // (03-deletion «版本表»: the block giving the interval listed by such a deletion).
      await cancelledSample();
      const store = main.store;
      const types = await store.read(async (tx) =>
        (
          await tx.query<{ seq: unknown; type: string }>(
            "SELECT seq, type FROM log_events WHERE type LIKE 'deletion.%' ORDER BY seq",
          )
        ).rows.map((x) => [Number(x.seq), x.type]),
      );
      const cancelled = await cancelledAt();
      const at = await history(store, opsCtx("read", "2026-11-05T05:00:00.000Z"), {
        table: "entities",
        entity: ENTITY,
        mode: "as_of",
        as_of: cancelled,
      } as never);
      expect(types.map((x) => x[1])).toEqual([
        "deletion.confirmed",
        "deletion.cancelled",
        "deletion.confirmed",
      ]);
      // Neither end of 11-01..11-03 is given; the rows are marked.
      expect(
        ((at as unknown as { rows: Record<string, unknown>[] }).rows ?? []).map((r) => ({
          from: r["valid_from"],
          to: r["valid_to"],
          marked: (r["marks"] as { partially_deleted?: true } | undefined)?.partially_deleted,
        })),
      ).toEqual([
        { from: "2026-10-01", to: undefined, marked: true },
        { from: undefined, to: null, marked: true },
      ]);
    },
  );

  /** The sample's deletion events, as `[seq, type]`, asserted: D1 confirmed, cancelled, D2. */
  const deletionEvents = async () => {
    const types = await main.store.read(async (tx) =>
      (
        await tx.query<{ seq: unknown; type: string }>(
          "SELECT seq, type FROM log_events WHERE type LIKE 'deletion.%' ORDER BY seq",
        )
      ).rows.map((x) => [Number(x.seq), x.type] as const),
    );
    expect(types.map((x) => x[1])).toEqual([
      "deletion.confirmed",
      "deletion.cancelled",
      "deletion.confirmed",
    ]);
    const [d1, cancelled, d2] = types.map((x) => x[0]) as [number, number, number];
    return { d1, cancelled, d2 };
  };
  /** A restatement of B's item 11/f2/0, kept, put on event `seq` as `restated/<k>`. */
  const restateB = (seq: number, k: number) =>
    main.store.write(async (tx) => {
      const body = JSON.stringify({ event: 11, field: "f2", k: 0, status: "kept" });
      await tx.query(
        "INSERT INTO log_content (seq, path, body, checksum) VALUES ($1, $2, $3, decode($4, 'hex'))",
        [seq, `restated/${k}`, body, createHash("sha256").update(body).digest("hex")],
      );
    });
  /** Block (`seq`, `path`) listed by the deletion confirmed at `by`, pending. */
  const listedBy = (seq: number, path: string, by: number) =>
    main.store.write((tx) =>
      tx.query("INSERT INTO pending_blocks (seq, path, deletion_seq) VALUES ($1, $2, $3)", [
        seq,
        path,
        by,
      ]),
    );
  /** B's values read as of `at`, and whether the read is marked. */
  const bAsOf = async (at: number) => {
    const read = (await history(main.store, opsCtx("read", "2026-11-05T05:00:00.000Z"), {
      table: "entities",
      entity: ENTITY,
      mode: "as_of",
      as_of: at,
    } as never)) as unknown as {
      rows?: { values?: Record<string, unknown> }[];
      partially_deleted?: true;
    };
    return {
      values: (read.rows ?? []).map((r) => r.values?.["b"]).filter((x) => x !== undefined),
      marked: read.partially_deleted === true,
    };
  };

  // The three cases below exercise the giver lookup's SQL on a state built for it: the sample,
  // then restatements and listings put in the store directly. No operation here produces them
  // (a deletion's restatement of an item whose own block it lists, a listing its positions do
  // not hold); what is tested is which block the lookup takes as the cell's giver.
  it.runIf(isState)(
    "a cancelled deletion's restatement does not keep a cell's value from being withheld (fixed sample, made in the stored state)",
    async () => {
      // The cell the cancellation records for B's [10-01, 11-01) is item 11/f2/0's. A restatement
      // of it on D1's confirmation, and D2 listing 11's `fields/f2/0`: the cell's giver is 11's own
      // block (D1's restatement does not count from the cancellation on), listed by D2, pending and
      // confirmed after the cell: its value is withheld (03-deletion «版本表»).
      await cancelledSample();
      const { d1, cancelled, d2 } = await deletionEvents();
      await restateB(d1, 1);
      await listedBy(11, "fields/f2/0", d2);
      expect(await bAsOf(cancelled)).toEqual({ values: [], marked: true });
    },
  );

  it.runIf(isState)(
    "a cancellation's own restatement gives a cell its cancellation recorded (fixed sample, made in the stored state)",
    async () => {
      // A restatement of 11/f2/0 on the cancellation itself, listed by D2: it counts (only a
      // cancelled deletion's confirmation is left out), so it gives the cell the cancellation
      // records for B's [10-01, 11-01), and that cell's value is withheld. Were it left out too,
      // 11's own block, not listed, would give the cell and its value be read.
      await cancelledSample();
      const { cancelled, d2 } = await deletionEvents();
      await restateB(cancelled, 9);
      await listedBy(cancelled, "restated/9", d2);
      expect(await bAsOf(cancelled)).toEqual({ values: [], marked: true });
    },
  );

  it.runIf(isState)(
    "past a cancelled deletion's restatement, the latest restatement that counts gives the cell (fixed sample, made in the stored state)",
    async () => {
      // The cell D2 records for B from 10-01 is item 11/f2/0's. Restatements of it on D1's
      // confirmation (cancelled by then: not counted), on the cancellation and on D2 itself (both
      // counted); the cancellation's listed by a deletion confirmed after the cell. The latest that
      // counts, D2's, gives the cell, and it is not listed: B's value is read. Taking the earliest
      // that counts would take the cancellation's and withhold it.
      await cancelledSample();
      const { d1, cancelled, d2 } = await deletionEvents();
      await restateB(d1, 1);
      await restateB(cancelled, 9);
      await restateB(d2, 9);
      await listedBy(cancelled, "restated/9", d2 + 100);
      await listedBy(d1, "restated/1", d2 + 100);
      expect((await bAsOf(d2)).values).toContain("1");
    },
  );

  // The days check (`changesDaysInAsOf`) on three samples of the property, as it built them.
  it.runIf(isState)(
    "the days check: a kept revoke request gives the day it cut a field at, the cut cell recorded again by a later operation (fixed sample)",
    async () => {
      // Seed 1 (path 34:0:0:0:0:0:0:0:0:7:6:6:7:9:9:9:11:1:2:7:1:9:9:9:9:9:12:38:14:12:10:10:13:10:13:10:3:3:4):
      // an insert from 10-01 (#10); a revoke 11-03..11-09, its interval its own source (#20); a
      // candidate 11-01..11-07 of f2 only, taken on existence (#30, #40): existence restored over
      // 11-03..11-07, f3 cut at 11-03; f2 from 11-01 (#50). #10 deleted and cancelled, the revoke's
      // source deleted and cancelled, #50 deleted. At that deletion `as_of` gives 11-03 (f3 "a" to
      // no value): only the revoke states it, kept, and the f3 cell ending there was recorded again
      // by the cancellation, not by the revoke (03-deletion «版本表», "a revoke request in effect at
      // the read whose interval states the day"). The check looked for the revoke at the cell's
      // own operation only.
      await checkSample(
        [
          {
            kind: "write",
            op: 10,
            event: 11,
            seen: 0,
            valid: { from: { mode: "given", value: "2026-10-01" }, to: { mode: "open" } },
            fields: { f2: { value: "1", sources: ["S10"] }, f3: { value: "a", sources: ["S10"] } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "revoke",
            op: 20,
            event: 21,
            seen: 10,
            valid: {
              from: { mode: "given", value: "2026-11-03" },
              to: { mode: "given", value: "2026-11-09" },
            },
            validSources: ["S20"],
          },
          {
            kind: "write",
            op: 30,
            event: 31,
            seen: 10,
            valid: {
              from: { mode: "given", value: "2026-11-01" },
              to: { mode: "given", value: "2026-11-07" },
            },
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
            seen: 40,
            valid: { from: { mode: "given", value: "2026-11-01" }, to: { mode: "open" } },
            fields: { f2: { value: "1", sources: ["S3"], explicit: false } },
            acknowledge: ["overwrite"],
          },
        ] as Op[],
        [],
        [724755868, 985056087, 1381176205],
        1415236036,
      );
    },
  );

  it.runIf(isState)(
    "the days check: a revoke over no existence gives no day only a removed write states, the side after not meeting it (fixed sample)",
    async () => {
      // Seed 42 (path 2:0:0:0:0:0:0:0:0:0:2:1:1:4:4:2:2:2:2:3:4:9:7:7:8:2:2:2:4:2:2:6:4:6:8:5:4:3:2:3:23):
      // the row from 11-05 (#10); a revoke 11-01..11-03 (#60) over no existence, so with no cell;
      // f2 from 11-01 (#70), its interval its own source, which is deleted. The deletion's entry
      // gives the removed stretch's start 11-01, which only #70 states (the f3 cell no contribution
      // gave starts there because #70's existence does); `as_of` leaves it out at #70 and at the
      // deletion. Red until the kernel's `cutVotes` counts a revoke only where a cell of the side
      // read meets the day (interval-ends-changes.test.ts, "a revoke over no existence").
      await checkSample(
        [
          {
            kind: "write",
            op: 10,
            event: 11,
            seen: 0,
            valid: { from: { mode: "given", value: "2026-11-05" }, to: { mode: "open" } },
            fields: { f2: { value: "1", sources: ["S10"] }, f3: { value: "a", sources: ["S10"] } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "write",
            op: 20,
            event: 21,
            seen: 10,
            valid: {
              from: { mode: "given", value: "2026-11-05" },
              to: { mode: "given", value: "2026-11-09" },
            },
            fields: { f3: { value: "b", sources: ["S20"] } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "write",
            op: 30,
            event: 31,
            seen: 10,
            valid: {
              from: { mode: "given", value: "2026-11-01" },
              to: { mode: "given", value: "2026-11-07" },
            },
            fields: { f3: { value: "c", sources: ["S30"] } },
          },
          {
            kind: "resolve",
            op: 50,
            event: 51,
            decision: "take_candidate",
            candidates: [31],
            take: 31,
            unit: "f3",
          },
          {
            kind: "revoke",
            op: 60,
            event: 61,
            seen: 50,
            valid: {
              from: { mode: "given", value: "2026-11-01" },
              to: { mode: "given", value: "2026-11-03" },
            },
            validSources: ["S1"],
          },
          {
            kind: "write",
            op: 70,
            event: 71,
            seen: 60,
            valid: { from: { mode: "given", value: "2026-11-01" }, to: { mode: "open" } },
            fields: { f2: { value: "1", sources: ["S4"], explicit: false } },
            acknowledge: ["overwrite"],
          },
        ] as Op[],
        [],
        [713278150],
        268435328,
      );
    },
  );

  it.runIf(isState)(
    "the days check: a revoke whose cell a deletion's replay took away gives no day only a removed write states (fixed sample)",
    async () => {
      // Seed 777777 (path 15:0:0:0:0:0:0:0:0:0:0:0:0:4:4:4:4:6:9:14:12:14:15:11:6:6:11:13:13:10):
      // an insert from 10-01 (#10); a revoke 11-03..11-09 (#20); a candidate 11-05..11-07 (#30);
      // f2 11-07..11-09 awaiting (#40), its interval its own source. #10 deleted: the replay leaves
      // the row only 11-05..11-09, the revoke with no cell; #40's interval source deleted: the
      // deletion's entry gives the removed stretch's end 11-09, which only #40 (and that first
      // deletion's results, listed) states. Same cause as the sample above: the side after the
      // deletion has nothing at 11-09, and the revoke votes there all the same.
      await checkSample(
        [
          {
            kind: "write",
            op: 10,
            event: 11,
            seen: 0,
            valid: { from: { mode: "given", value: "2026-10-01" }, to: { mode: "open" } },
            fields: { f2: { value: "1", sources: ["S10"] }, f3: { value: "a", sources: ["S10"] } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "revoke",
            op: 20,
            event: 21,
            seen: 10,
            valid: {
              from: { mode: "given", value: "2026-11-03" },
              to: { mode: "given", value: "2026-11-09" },
            },
            validSources: ["S20"],
          },
          {
            kind: "write",
            op: 30,
            event: 31,
            seen: 10,
            valid: {
              from: { mode: "given", value: "2026-11-05" },
              to: { mode: "given", value: "2026-11-07" },
            },
            fields: { f2: { value: "2", sources: ["S30"] }, f3: { value: "b", sources: ["S30"] } },
          },
          {
            kind: "write",
            op: 40,
            event: 41,
            seen: 30,
            valid: {
              from: { mode: "given", value: "2026-11-07" },
              to: { mode: "given", value: "2026-11-09" },
            },
            fields: { f2: { value: "1", sources: ["S1"], explicit: false } },
          },
        ] as Op[],
        [],
        [0, 174608922, 0],
        61580720,
      );
    },
  );

  it.runIf(isState)(
    "the days check: a stretch with nothing of its own left is not listed (fixed sample)",
    async () => {
      // Seed 20261127 with the kernel's listing judged as the ends by the point (path
      // 1:1:1:3:9:9:9:9:9:9): f2 "9" from 10-01 (#10, S6), "3" over 11-01..11-11 (#20, S6), "1"
      // over 11-09..11-11 (#30, S1), then an undo of #30 (#40); a deletion of a source by the pick.
      // With the deletion pending, `as_of` at operation 41 listed a stretch with no value given
      // (f2 withheld, f3 with no value), its own item's start withheld: 03-deletion «版本表», "a
      // stretch whose values are all withheld and whose own item's start is withheld is not listed,
      // even where the stretch next to it gives that day from kept content". The check of the days
      // looked at the ends of the stretches listed only, not at whether a stretch is listed.
      await checkSample(
        [
          {
            kind: "write",
            op: 10,
            event: 11,
            seen: 0,
            valid: { from: { mode: "given", value: "2026-10-01" }, to: { mode: "open" } },
            fields: { f2: { value: "9", sources: ["S6"] } },
          },
          {
            kind: "write",
            op: 20,
            event: 21,
            seen: 10,
            valid: {
              from: { mode: "given", value: "2026-11-01" },
              to: { mode: "given", value: "2026-11-11" },
            },
            fields: { f2: { value: "3", sources: ["S6"], explicit: false } },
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
            fields: { f2: { value: "1", sources: ["S1"], explicit: false } },
          },
          {
            kind: "undo",
            op: 40,
            event: 41,
            target: 30,
            includeLater: false,
            seen: 30,
            acknowledge: ["overwrite"],
          },
        ] as Op[],
        [],
        [0],
        0,
      );
    },
  );

  it.runIf(isState)(
    "the days check: a revoke gives no day where the cell breaking off there was written after it (fixed sample)",
    async () => {
      // Seed 20261127 with the kernel's revoke rule loosened (path
      // 49:0:0:0:0:0:0:4:3:5:5:7:7:7:8:9:1:20:20:20:9): f2 from 11-01 (#10); a revoke 11-05..11-07
      // (#20); f2 11-03..11-09 written over it (#30) and a candidate on the same interval, taken
      // (#40, #50); f2 11-03..11-07 (#60); a deletion of a source by the pick. With the deletion
      // pending, `as_of` at operation 61 gave 11-07 as a start where only removed content states
      // it, the revoke's end voting there though the cell breaking off at 11-07 came after the
      // revoke (03-deletion «版本表»: the cut must be the revoke's). Red when `cutVotes` leaves
      // out the order of events.
      await checkSample(
        [
          {
            kind: "write",
            op: 10,
            event: 11,
            seen: 0,
            valid: { from: { mode: "given", value: "2026-11-01" }, to: { mode: "open" } },
            fields: { f2: { value: "1", sources: ["S10"] } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "revoke",
            op: 20,
            event: 21,
            seen: 10,
            valid: {
              from: { mode: "given", value: "2026-11-05" },
              to: { mode: "given", value: "2026-11-07" },
            },
          },
          {
            kind: "write",
            op: 30,
            event: 31,
            seen: 20,
            valid: {
              from: { mode: "given", value: "2026-11-03" },
              to: { mode: "given", value: "2026-11-09" },
            },
            fields: { f2: { value: "5", sources: ["S30"] } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "write",
            op: 40,
            event: 41,
            seen: 20,
            valid: {
              from: { mode: "given", value: "2026-11-03" },
              to: { mode: "given", value: "2026-11-09" },
            },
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
            valid: {
              from: { mode: "given", value: "2026-11-03" },
              to: { mode: "given", value: "2026-11-07" },
            },
            fields: { f2: { value: "5", sources: ["S1"], explicit: false } },
            acknowledge: ["overwrite"],
          },
        ] as Op[],
        [],
        [941541814, 0],
        0,
      );
    },
  );

  it.runIf(isState)(
    "an undo awaiting confirmation keeps its write's index across a cancelled deletion (fixed sample)",
    async () => {
      // A soak counterexample: write #10 from 11-05; revoke #20 over 11-01..11-07; write #30 over
      // the same stretch, its interval citing a source of its own; an undo of #20 with
      // `include_later`, awaiting confirmation (high impact), whose write gives the restored
      // existence as index 0. Deleting #30's interval source makes the undo take effect; that
      // deletion cancelled, deleting #30's value does again. The restored existence is index 0 throughout
      // (09 §5.7: an original item keeps its index, never numbered anew), in the store and in the
      // reference evaluator alike.
      await checkSample(
        [
          {
            kind: "write",
            op: 10,
            event: 11,
            seen: 0,
            valid: { from: { mode: "given", value: "2026-11-05" }, to: { mode: "open" } },
            fields: {
              f2: { value: "1", sources: ["S10"] },
              f3: { value: "a", sources: ["S10"] },
            },
            acknowledge: ["overwrite"],
          },
          {
            kind: "revoke",
            op: 20,
            event: 21,
            seen: 10,
            valid: {
              from: { mode: "given", value: "2026-11-01" },
              to: { mode: "given", value: "2026-11-07" },
            },
            validSources: ["S20"],
          },
          {
            kind: "write",
            op: 30,
            event: 31,
            valid: {
              from: { mode: "given", value: "2026-11-01" },
              to: { mode: "given", value: "2026-11-07" },
            },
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
        ] as unknown as Op[],
        [{ after: 1380385034, pick: 0, kind: "undo", flag: 7, focus: true }] as never,
        [18, 2],
        1494186234,
      );
    },
  );

  // Writes that missed a deletion event (09-references-conflict-sync «冲突判据», L's interval):
  // each deletion confirmation or cancellation after the version a write saw is L, over where it
  // changed each field's value, or the whole unit where a block of its results for that field is
  // listed by a deletion in the current deleted set. The store and the reference evaluator agree
  // on each (`checkSample`'s comparison after the stale step); the cases name what the write came to.

  /** 1 from 10-01 (#10, S10); 2 over 11-01..11-05 (#20, S20), seen at #10. */
  const twoWrites = (): Op[] =>
    [
      {
        kind: "write",
        op: 10,
        event: 11,
        seen: 0,
        ...(isState
          ? { valid: { from: { mode: "given", value: "2026-10-01" }, to: { mode: "open" } } }
          : {}),
        fields: { f2: { value: "1", sources: ["S10"] } },
        acknowledge: ["overwrite"],
      },
      {
        kind: "write",
        op: 20,
        event: 21,
        seen: 10,
        ...(isState
          ? {
              valid: {
                from: { mode: "given", value: "2026-11-01" },
                to: { mode: "given", value: "2026-11-05" },
              },
            }
          : {}),
        fields: { f2: { value: "2", sources: ["S20"] } },
        acknowledge: ["overwrite"],
      },
    ] as unknown as Op[];
  /** The deletion events of the sample just run, by operation. */
  const deletionOps = () =>
    main.store.read(async (tx) =>
      (
        await tx.query<{ op: unknown; type: string }>(
          "SELECT op, type FROM log_events WHERE type LIKE 'deletion.%' ORDER BY seq",
        )
      ).rows.map((x) => ({ op: Number(x.op), type: x.type })),
    );

  it("a write that missed a deletion meeting its change is a candidate (fixed sample)", async () => {
    // S20 deleted (pick 1 of [10, 20]): f2 back to 1 where #20 gave 2 (on the state table over
    // 11-01..11-05; on the event table the field whole). A write seen at #20 sets f2 over
    // 11-02..11-04: it meets that change and is a candidate.
    const sent = await checkSample(twoWrites(), [], [1], 0, [
      { ver: 1, fields: ["f2"], value: "7", from: "2026-11-02", to: "2026-11-04" },
    ]);
    expect(sent.map((x) => ({ ver: x.ver, results: x.results }))).toEqual([
      { ver: 20, results: { f2: ["candidate"] } },
    ]);
  });

  it("a write that missed a deletion away from its change is applied (fixed sample)", async () => {
    // As above; the write, seen at #20, sets f2 over 12-01..12-05 on the state table, f3 on the
    // event table: away from the deletion's change, applied.
    const sent = await checkSample(twoWrites(), [], [1], 0, [
      isState
        ? { ver: 1, fields: ["f2"], value: "7", from: "2026-12-01", to: "2026-12-05" }
        : { ver: 1, fields: ["f3"], value: "7", from: "", to: null },
    ]);
    expect(sent.map((x) => ({ ver: x.ver, results: x.results }))).toEqual([
      { ver: 20, results: isState ? { f2: ["applied"] } : { f3: ["applied"] } },
    ]);
  });

  it.runIf(isState)(
    "a write that missed a deletion whose record another pending deletion lists is a candidate (fixed sample)",
    async () => {
      // 1 from 10-01 (#10); 2 over 12-01..12-20 (#20); 3 from 12-25 (#30). D1 deletes S20: its
      // change is over 12-01..12-20, and its results for f2 carry the stretch of 1 up to 12-25,
      // whose end #30 gives. D2 deletes S30, listing that block: D1's record of f2 is not to be
      // trusted, and D1 counts as changing f2 whole. A write seen at #30 sets f2 over
      // 11-01..11-10, far from both changes as recorded: a candidate.
      const at = (from: string, to?: string) => ({
        valid: {
          from: { mode: "given", value: from },
          to: to === undefined ? { mode: "open" } : { mode: "given", value: to },
        },
      });
      const sent = await checkSample(
        [
          {
            kind: "write",
            op: 10,
            event: 11,
            seen: 0,
            ...at("2026-10-01"),
            fields: { f2: { value: "1", sources: ["S10"] } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "write",
            op: 20,
            event: 21,
            seen: 10,
            ...at("2026-12-01", "2026-12-20"),
            fields: { f2: { value: "2", sources: ["S20"] } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "write",
            op: 30,
            event: 31,
            seen: 20,
            ...at("2026-12-25"),
            fields: { f2: { value: "3", sources: ["S30"] } },
            acknowledge: ["overwrite"],
          },
        ] as unknown as Op[],
        [],
        [1, 1],
        0,
        [{ ver: 2, fields: ["f2"], value: "7", from: "2026-11-01", to: "2026-11-10" }],
      );
      // Both pending when the write is sent (D1 is carried out after the comparison).
      expect(
        (await deletionOps()).map((x) => x.type).filter((t) => t !== "deletion.executed"),
      ).toEqual(["deletion.confirmed", "deletion.confirmed"]);
      expect(sent.map((x) => ({ ver: x.ver, results: x.results }))).toEqual([
        { ver: 30, results: { f2: ["candidate"] } },
      ]);
    },
  );

  it.runIf(isState)(
    "a write that saw the version between a deletion's confirmation and its cancellation meets the cancellation's change (fixed sample)",
    async () => {
      // D1 deletes S20 (f2 back to 1 over 11-01..11-05), then is cancelled (2 again there). A write
      // seen at D1's confirmation sets f2 over 11-02..11-04: the cancellation is L over
      // 11-01..11-05, and the write is a candidate.
      const sent = await checkSample(twoWrites(), [], [17], 0, [
        { ver: 2, fields: ["f2"], value: "7", from: "2026-11-02", to: "2026-11-04" },
      ]);
      const ops = await deletionOps();
      expect(ops.map((x) => x.type)).toEqual(["deletion.confirmed", "deletion.cancelled"]);
      expect(sent.map((x) => ({ ver: x.ver, between: x.between, results: x.results }))).toEqual([
        { ver: ops[0]?.op, between: true, results: { f2: ["candidate"] } },
      ]);
    },
  );

  it("the store as applied, replayed from empty, and the reference evaluator agree; each list of positions is rule 1's", async () => {
    const stats = () => {
      if (process.env["DELETE_LOG_STATS"])
        appendFileSync(
          process.env["DELETE_LOG_STATS"],
          `${schema.kind} ${JSON.stringify({ ...seen, refused, unknownPaths: [...unknownPaths] })}\n`,
        );
    };
    try {
      await fc.assert(
        fc.asyncProperty(
          scenario(isState),
          fc.array(fc.nat(), { minLength: 1, maxLength: 3 }),
          // Which ops' intervals cite a source of their own, apart from their values'.
          fc.nat(),
          // Writes sent after the deletions with a version from before one of them.
          staleWrites,
          async ({ ops, decisions }, picks, mask, stale) => {
            await checkSample(ops, decisions, picks, mask, stale);
          },
        ),
        {
          numRuns: RUNS,
          ...(SEED !== undefined ? { seed: SEED } : {}),
          ...(process.env["PROP_PATH"]
            ? { path: process.env["PROP_PATH"], endOnFailure: true }
            : {}),
        },
      );
    } finally {
      // Written on a failure too: what the run reached before it.
      stats();
    }
    const counts = JSON.stringify({ ...seen, refused, unknownPaths: [...unknownPaths] });
    expect({ unknownPaths: [...unknownPaths], counts }).toEqual({ unknownPaths: [], counts });
    expect({ compared: seen.compared >= Math.ceil(RUNS / 4), counts }).toEqual({
      compared: true,
      counts,
    });
    // The stale step taken and compared, both outcomes among its writes: a guard against the
    // generator degrading as a whole, not the cases it must cover (the fixed samples above).
    if (RUNS >= 60)
      expect({
        reached:
          seen.stale >= Math.ceil(RUNS / 10) && seen.staleCandidate > 0 && seen.staleApplied > 0,
        counts,
      }).toEqual({ reached: true, counts });
    // An interval's own source deleted, a revoke's among them (state tables have intervals): at the
    // default 60 runs about a third of the deletions, eight a revoke's.
    if (isState && RUNS >= 60)
      expect({
        reached:
          seen.intervalSource > 0 &&
          seen.revokeInterval > 0 &&
          seen.daysChecked > 0 &&
          seen.asOfEndsChecked > 0 &&
          seen.endsLeftOut > 0,
        counts,
      }).toEqual({
        reached: true,
        counts,
      });
  });
});

// ---------------------------------------------------------------------------------------------
// Fixed histories through the delete operation's entry (`previewDeletion`, then
// `confirmDeletion`): the scenario's ops sent as write requests, operation numbers ten times
// larger, one source each (`s_<op>`, `S<op>` to the reference); each deletion previewed and
// confirmed as a caller would, refused never (a refusal fails the case). The same three ways and
// rule 1 after each; before the first deletion the store and the reference must agree already, so
// that a difference after it is the deletion's, not this test's mapping of ops to requests.

const NAME: Record<string, string> = { f2: "b", f3: "c" };

/** The ops as sent (write-items.prop.test.ts): numbers ten times larger, a source each, `seen` given. */
function asSent(o: Op, i: number): Op {
  const x = asWritten(o, i);
  const op = x.op * 10;
  const event = op + 2;
  const seen = "seen" in x && x.seen !== undefined ? x.seen * 10 : undefined;
  if (x.kind === "write" || x.kind === "revoke") {
    const sent =
      i === 0 ? ({ ...x, op, event } as Op) : ({ ...x, op, event, seen: seen ?? op - 1 } as Op);
    return (o as { keepSources?: true }).keepSources ? sent : bySourceOfOp(sent);
  }
  if (x.kind === "undo")
    return {
      ...x,
      op,
      event,
      target: x.target * 10,
      ...(seen !== undefined ? { seen } : {}),
    } as Op;
  return { ...x, op, event } as Op;
}

/** The write request of an op as sent (write-items.prop.test.ts). */
/** Source names a fixed history's requests recorded, by name: the source ID and the request's op. */
const recorded = new Map<string, { id: string; op: number }>();

function requestOf(o: Op, first: boolean, isState: boolean): Record<string, unknown> {
  const table = isState ? "entities" : "rows";
  const target = first ? {} : isState ? { entity: ENTITY } : { row: ROW };
  const ver = "seen" in o && o.seen !== undefined && !first ? { ver: `v${o.seen}.0` } : {};
  const ack =
    "acknowledge" in o && o.acknowledge !== undefined ? { acknowledge: ["overwrite"] } : {};
  const valid: Record<string, string> = {};
  let correct = false;
  if ((o.kind === "write" || o.kind === "revoke") && o.valid !== undefined) {
    if (o.valid === "corrected_span") correct = true;
    else {
      if (o.valid.from.mode === "given") valid["valid_from"] = o.valid.from.value;
      if (o.valid.to.mode === "given") valid["valid_to"] = o.valid.to.value;
      else valid["valid_to"] = o.valid.to.mode;
    }
  }
  if (o.kind === "undo")
    return {
      sv: 1,
      ops: [
        {
          table,
          ...target,
          ...ver,
          ...ack,
          revert: { undo: o.target, include_later: o.includeLater === true },
        },
      ],
    };
  if (o.kind === "revoke")
    return { sv: 1, ops: [{ intent: "revoke", table, ...target, ...ver, ...valid }] };
  if (o.kind !== "write") throw new Error(`not sent: ${o.kind}`);
  const set = Object.fromEntries(
    Object.entries(o.fields)
      .filter(([f, x]) => x !== undefined && !o.noop?.includes(f as never))
      .map(([f, x]) => [NAME[f] as string, x?.value ?? null]),
  );
  if ((o as { keepSources?: true }).keepSources) {
    // Its own sources: one evidence segment each, a source an earlier request recorded cited by
    // `source_ref`; each field and the interval (`valid`) pointed at theirs (04-contract «按字段指明»).
    const names = [
      ...new Set([
        ...Object.values(o.fields).flatMap((x) => [...(x?.sources ?? [])]),
        ...(o.validSources ?? []),
      ]),
    ];
    const at = (xs: readonly string[]) => xs.map((n) => names.indexOf(n));
    return {
      sv: 1,
      evidence: names.map((n) =>
        recorded.has(n)
          ? { kind: "source_ref", id: recorded.get(n)?.id }
          : { kind: "agent_note", text: `evidence ${n}` },
      ),
      ops: [
        {
          intent: first ? "insert" : correct ? "correct" : "update",
          table,
          ...target,
          ...ver,
          ...ack,
          ...valid,
          set,
          evidence_by_field: {
            ...Object.fromEntries(
              Object.entries(o.fields).map(([f, x]) => [NAME[f] as string, at(x?.sources ?? [])]),
            ),
            ...(o.validSources !== undefined ? { valid: at(o.validSources) } : {}),
          },
        },
      ],
    };
  }
  const explicit = Object.entries(o.fields)
    .filter(([, x]) => x?.explicit === true)
    .map(([f]) => NAME[f] as string);
  return {
    sv: 1,
    ...(explicit.length > 0 ? { evidence: [{ kind: "agent_note", text: `op ${o.op}` }] } : {}),
    ops: [
      {
        intent: first ? "insert" : correct ? "correct" : "update",
        table,
        ...target,
        ...ver,
        ...ack,
        ...valid,
        set,
        ...(explicit.length > 0
          ? { evidence_by_field: Object.fromEntries(explicit.map((n) => [n, [0]])) }
          : {}),
      },
    ],
  };
}

const OTHER_ROW = `r_${"4".repeat(26)}`;
const sourceIdOf = (op: number) => `s_${String(op).padStart(16, "0")}`;

interface Fixed {
  readonly schema: TableSchema;
  readonly ops: readonly Op[];
  /** The deletions in turn, each by the scenario ops whose sources it deletes. */
  /** Each by op (its own source, `S<op>`) or by a source's name (an op that keeps its sources). */
  readonly deletions: readonly (readonly (number | string)[])[];
}

/** A fixed history sent, then deleted from step by step; returns what the checks need after. */
async function runFixed(f: Fixed) {
  const isState = f.schema.kind === "state";
  // A request records one source per new evidence segment before its base event: an op keeping its
  // own sources has its event after all of them (a `source_ref` records none).
  const seenNames = new Set<string>();
  const sent = f.ops.map(asSent).map((o) => {
    if (!(o as { keepSources?: true }).keepSources || (o.kind !== "write" && o.kind !== "revoke"))
      return o;
    const names = [
      ...new Set([
        ...(o.kind === "write"
          ? Object.values(o.fields).flatMap((x) => [...(x?.sources ?? [])])
          : []),
        ...(o.validSources ?? []),
      ]),
    ];
    const fresh = names.filter((n) => !seenNames.has(n));
    for (const n of names) seenNames.add(n);
    return { ...o, event: o.op + 1 + fresh.length } as Op;
  });
  const ops = seenAsVersions(sent, (x) => judged(f.schema, x, []).steps);
  if (ops === undefined) throw new Error("a fixed history's versions are not the scenario's");
  const { steps } = judged(f.schema, ops, []);
  // A fixed history is not refused anywhere: every op judged.
  expect(steps.map((x) => x.op.op)).toEqual(ops.map((o) => o.op));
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
      idempotency_window: 600_000,
      now: "2026-11-04T00:00:00.000Z",
      confirmation: null,
    }),
  );
  await run(store, createSlotEvents({ compiled: COMPILED as never, changes: CHANGES as never }));
  let items = 0;
  let fillers = 9_000_000;
  recorded.clear();
  for (const [k, step] of steps.entries()) {
    const o = step.op;
    const tail = (await store.read(readTail))?.seq ?? 0;
    if (tail < o.op - 1)
      await run(store, [
        filler,
        ...Array.from(
          { length: o.op - 2 - tail },
          (): NewEvent => ({
            type: "source.recorded",
            slot: SLOT,
            blocks: {
              target: {
                source_id: `s_${String(++fillers).padStart(16, "0")}`,
                kind: "agent_note",
                level: "agent_inferred",
              },
              text: { text: "filler" },
            },
          }),
        ),
      ]);
    const now = "now" in step.input ? (step.input.now as string) : "2026-11-05";
    if (o.kind === "resolve") {
      // The op's decision (a take of its candidate unless it names another) on the open conflict
      // item, at the item's current version.
      const [item] = await store.read(async (tx) =>
        (
          await tx.query<{ id: string; v: unknown }>(
            "SELECT id, version_op AS v FROM pending_items WHERE state = 'open' AND type = 'conflict' ORDER BY id",
          )
        ).rows.map((x) => ({ id: x.id, ver: `iv_${x.id.slice(3)}.${Number(x.v)}.0` })),
      );
      if (item === undefined) throw new Error(`no open conflict item to take at #${o.op}`);
      await resolveOp(store, opsCtx(`step-${k}`, `${now}T04:00:00.000Z`), {
        id: item.id,
        item_ver: item.ver,
        decision: (o as { decision?: "take_previous" }).decision ?? "take_candidate",
        idempotency_key: `step-${k}`,
      });
      continue;
    }
    // The request's new sources, in its evidence's order (a `source_ref` records none).
    const fresh = (o as { keepSources?: true }).keepSources
      ? [
          ...new Set([
            ...Object.values(
              (o as { fields?: Record<string, { sources?: string[] }> }).fields ?? {},
            ).flatMap((x) => x?.sources ?? []),
            ...((o as { validSources?: string[] }).validSources ?? []),
          ]),
        ].filter((n) => !recorded.has(n))
      : [];
    let nth = 0;
    const params = { ...requestOf(o, k === 0, isState), idempotency_key: `step-${k}` };
    await store.write((tx) =>
      writeInTx(tx, {
        actor: USER as never,
        task: `step-${k}`,
        now: `${now}T04:00:00.000Z`,
        windows: { requestKey: 600_000, idempotencyKey: 86_400_000 },
        visibility: { kind: "all" },
        params,
        reads: readBufferOf(store),
        newId: (kind) =>
          kind === "row"
            ? ROW
            : kind === "entity"
              ? ENTITY
              : kind === "item"
                ? `pi_${String(++items).padStart(16, "0")}`
                : fresh.length > 0
                  ? (() => {
                      const name = fresh[nth] as string;
                      const id = `s_${String(o.op * 10 + nth++).padStart(16, "0")}`;
                      recorded.set(name, { id, op: o.op });
                      return id;
                    })()
                  : sourceIdOf(o.op),
      }),
    );
  }
  const kept = steps.map((x) => x.op);
  const records = steps.map((x) => x.judgement.record);
  const model = new BlockModel({ ...shape(f.schema), referable: false }, records);
  const entries: LogEntry[] = [...kept];
  const done: { id: string; seq: number }[] = [];
  const unknownPaths = new Set<string>();
  const check = compareOn(f.schema, unknownPaths);
  // Before any deletion: the mapping of ops to requests gives the reference's state.
  await check(store, entries, model, []);
  const dir = mkdtempSync(join(tmpdir(), "saveslot-delete-log-anchor-"));
  const anchor = openFileAnchorStore(join(dir, "anchor.json"));
  try {
    for (const [n, del] of f.deletions.entries()) {
      const names = del.map((o) => (typeof o === "number" ? `S${o * 10}` : o));
      const sourceIds = del.map((o) =>
        typeof o === "number" ? sourceIdOf(o * 10) : (recorded.get(o)?.id as string),
      );
      const heads = del.map((o) =>
        typeof o === "number" ? o * 10 : (recorded.get(o)?.op as number),
      );
      const { binding } = await previewDeletion(store, { sources: sourceIds });
      const receipt = await confirmDeletion(store, anchor, deleteCtx(), {
        binding,
        handle: `dc_fixed_${n}`,
      });
      model.confirm(receipt.deletion.id, deletedContributions(kept, new Set(names), isState));
      entries.push({
        kind: "deletion",
        op: receipt.seq as never,
        id: receipt.deletion.id,
        sources: names,
      });
      done.push({ id: receipt.deletion.id, seq: receipt.seq as number });
      await check(store, entries, model, done);
      // The deleted operations' identity blocks (09 §5.1 `task`, `request_key`, `idempotency`) are
      // on the list (§5.9): each one the head has.
      const ids = await store.read(async (tx) => {
        const has = (
          await tx.query<{ seq: unknown; path: string }>(
            `SELECT seq, path FROM log_content WHERE seq = ANY($1) AND body IS NOT NULL
               AND path IN ('task', 'request_key', 'idempotency')`,
            [heads] as never,
          )
        ).rows.map((x) => `${Number(x.seq)} ${x.path}`);
        const listed = JSON.parse(
          (
            await tx.query<{ body: string }>(
              "SELECT body FROM log_content WHERE seq = $1 AND path = 'positions'",
              [receipt.seq],
            )
          ).rows[0]?.body ?? "[]",
        ) as { seq: number; path: string }[];
        return { has: has.sort(), listed: listed.map((x) => `${x.seq} ${x.path}`) };
      });
      expect(ids.has.length).toBeGreaterThan(0);
      expect(ids.has.filter((x) => !ids.listed.includes(x))).toEqual([]);
      // The deleted sources' own blocks (its text or request: everything but the source's
      // `target`) are on the list too (09 §3.5).
      const own = await store.read(async (tx) =>
        (
          await tx.query<{ seq: unknown; path: string }>(
            `SELECT c.seq, c.path FROM log_content c JOIN sources s ON s.seq = c.seq
             WHERE s.source_id = ANY($1) AND c.path <> 'target' AND c.body IS NOT NULL`,
            [sourceIds] as never,
          )
        ).rows.map((x) => `${Number(x.seq)} ${x.path}`),
      );
      expect(own.length).toBeGreaterThan(0);
      expect(own.filter((x) => !ids.listed.includes(x))).toEqual([]);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  expect([...unknownPaths]).toEqual([]);
  return { store, entries, model, done, kept, isState };
}

const opsCtx = (task: string, now: string) =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task,
    visibility: { kind: "all" },
    idempotency_key_window: 86_400_000,
    idempotency_window: 600_000,
    now,
    confirmation: null,
  });

let minuteD = 0;
const deleteCtx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: "delete",
    visibility: { kind: "all" },
    idempotency_key_window: 86_400_000,
    idempotency_window: 600_000,
    now: `2026-11-10T07:${String(++minuteD % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });

const w = (op: number, seen: number, f2: string, extra: Partial<Op> = {}): Op =>
  ({
    kind: "write",
    op,
    event: op + 1,
    seen,
    fields: { f2: { value: f2, sources: [`S${op}`] } },
    acknowledge: ["overwrite"],
    ...extra,
  }) as Op;
const span = (from: string, to?: string) => ({
  valid: {
    from: { mode: "given", value: from },
    to:
      to === undefined
        ? { mode: "open" }
        : to === "next_change"
          ? { mode: "next_change" }
          : { mode: "given", value: to },
  },
});

const sv = (
  op: number,
  seen: number,
  f2: string,
  from: string,
  to?: string,
  extra: Partial<Op> = {},
) => w(op, seen, f2, { ...span(from, to), ...extra } as Partial<Op>);
const take = (op: number, candidate: number): Op =>
  ({
    kind: "resolve",
    op,
    event: op + 1,
    decision: "take_candidate",
    candidates: [candidate * 10 + 2],
    take: candidate * 10 + 2,
    unit: "f2",
  }) as unknown as Op;
/** The kinds of the deletion's events: what a fixed history is built to reach. */
const eventsOf$ = (store: PgliteTenantStore, seq: number) =>
  store.read(async (tx) =>
    (
      await tx.query<{ type: string }>("SELECT type FROM log_events WHERE op = $1 ORDER BY seq", [
        seq,
      ])
    ).rows.map((x) => x.type),
  );

describe("fixed histories through the delete operation's entry", () => {
  it("one deletion: a correction's words (event table)", async () => {
    await runFixed({ schema: EVENT, ops: [w(1, 0, "45"), w(2, 1, "35")], deletions: [[2]] });
  });

  for (const order of [
    [[2], [3]],
    [[3], [2]],
  ])
    it(`two deletions pending on one row, ${JSON.stringify(order)} (state table)`, async () => {
      await runFixed({
        schema: STATE,
        ops: [
          sv(1, 0, "1", "2026-10-01"),
          sv(2, 1, "2", "2026-11-01", "2026-11-05"),
          sv(3, 2, "3", "2026-11-03", "2026-11-09"),
        ],
        deletions: order,
      });
    });

  it("three deletions pending, a later list holding an earlier one's restatement (state table)", async () => {
    // #4's default end stops at #2's change point. Deleting #2 restates #4 on to #3's, its deps #3;
    // deleting #3 then lists that restatement (rule 1: a dep deleted), not only blocks as written.
    const r = await runFixed({
      schema: STATE,
      ops: [
        sv(1, 0, "1", "2026-10-01"),
        sv(2, 1, "2", "2026-11-05"),
        sv(3, 2, "3", "2026-11-09"),
        sv(4, 3, "4", "2026-11-01", "next_change"),
      ],
      deletions: [[2], [3], [1]],
    });
    const lists = r.done.map((d) => [...(r.model.deletions.get(d.id)?.positions ?? [])]);
    expect(lists.some((xs) => xs.some((b) => b.kind === "confirm"))).toBe(true);
  });

  it("two adjacent stretches of one value from different contributions becoming one is not resegmented (state table)", async () => {
    // 1 from 10-01 (#1); 2 from 11-01 (#2); 1 from 11-01 again (#3, seen at #2). Deleting #2 makes
    // #3 a no-op in the replay: the value is 1 from 10-01 before and after, in two stretches given by
    // #1 and #3 before, one given by #1 after. The segmentation of the outcome is by value (09 §5.9
    // `outcome`): adjacent stretches of one value are one, so only the giver changed:
    // `sources_changed`.
    const r = await runFixed({
      schema: STATE,
      ops: [sv(1, 0, "1", "2026-10-01"), sv(2, 1, "2", "2026-11-01"), sv(3, 2, "1", "2026-11-01")],
      deletions: [[2]],
    });
    const outcome = await r.store.read(async (tx) =>
      (
        await tx.query<{ body: string }>(
          "SELECT body FROM log_content WHERE seq = $1 AND path = 'results/0/target'",
          [r.done[0]?.seq as number],
        )
      ).rows.map((x) => (JSON.parse(x.body) as { outcome: string }).outcome),
    );
    expect(outcome).toEqual(["sources_changed"]);
  });

  it("a field left with no value either way is not resegmented: an empty item gone where the field had no value (state table)", async () => {
    // From seed 424242 of the property: B from 10-01 (#1); C from 11-03 (#2); a write over
    // 11-01..11-03 seen at #1, a candidate (#3). Deleting #1 leaves the entity on 11-01..11-03
    // alone, B 9 (the candidate), C with an item of no value there (it rests on #2). Deleting #2
    // then takes that item away: C has no value on 11-01..11-03 before and after, the values and
    // their stretches (no-value ones included) are the same, so the outcome is `sources_changed`
    // (09 §5.9 `outcome`), and the version table, which shows the same, moves no cell.
    const r = await runFixed({
      schema: STATE,
      ops: [
        sv(1, 0, "1", "2026-10-01"),
        {
          ...sv(2, 1, "1", "2026-11-03"),
          fields: { f3: { value: "1", sources: ["S20"] } },
        } as Op,
        sv(3, 1, "9", "2026-11-01", "2026-11-03", { acknowledge: undefined } as Partial<Op>),
      ],
      deletions: [[1], [2]],
    });
    const second = r.done[1]?.seq as number;
    const seen = await r.store.read(async (tx) => ({
      outcome: (
        await tx.query<{ body: string }>(
          "SELECT body FROM log_content WHERE seq = $1 AND path = 'results/0/target'",
          [second],
        )
      ).rows.map((x) => (JSON.parse(x.body) as { outcome: string }).outcome),
      moved: (
        await tx.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM t_t2_v1__ver
           WHERE row_id = $1 AND (rec_from = $2 OR rec_to = $2) AND intent <> 'schema_switch'`,
          [ENTITY, second],
        )
      ).rows[0]?.n,
    }));
    expect(seen).toEqual({ outcome: ["sources_changed"], moved: 0 });
  });

  it("rule 2's carried branch: a take resting on the item it carries, restated as dropped (event table)", async () => {
    // #4 (seen #2) writes 1, a candidate against #3; #5 takes it, carrying it. Deleting #2 makes
    // #4's seen version #1's 1: #4 a no-op, restated as dropped, the take's block resting on it.
    const r = await runFixed({
      schema: EVENT,
      ops: [
        w(1, 0, "1"),
        w(2, 1, "5"),
        w(3, 2, "9"),
        w(4, 2, "1", { acknowledge: undefined } as Partial<Op>),
        take(5, 4),
      ],
      deletions: [[2]],
    });
    const restated = await r.store.read(async (tx) =>
      (
        await tx.query<{ body: string }>(
          "SELECT body FROM log_content WHERE seq = $1 AND path LIKE 'restated/%'",
          [r.done[0]?.seq as number],
        )
      ).rows.map((x) => JSON.parse(x.body) as { event: number; status: string }),
    );
    expect(restated).toEqual(
      expect.arrayContaining([expect.objectContaining({ event: 42, status: "dropped" })]),
    );
  });

  /** #4 (seen #1, evidence pointed at) a candidate against #2 and #3; #5 takes it. */
  const takenOverTwo = (): Op[] => [
    sv(1, 0, "1", "2026-10-01"),
    sv(2, 1, "2", "2026-11-01", "2026-11-03"),
    sv(3, 2, "2", "2026-11-07", "2026-11-09"),
    sv(4, 1, "1", "2026-11-01", "2026-11-09", {
      acknowledge: undefined,
      fields: { f2: { value: "1", sources: ["S4"], explicit: true } },
    } as Partial<Op>),
    take(5, 4),
  ];

  /** Deletion `n`'s list as written, as (giver, item). */
  const listOf = (r: Awaited<ReturnType<typeof runFixed>>, n: number) => {
    const ids = new Map(r.done.map((d) => [d.seq, d.id]));
    return r.store.read(async (tx) => (await listedOf(tx, r.done[n]?.seq as number, ids)).listed);
  };

  it("a block listed for a dep the deletion alone restates (state table)", async () => {
    // Deleting #2's words restates the take (#5) on #4's candidate, which rests on #2: the take's
    // blocks as written are on the list because this deletion alone restates their dep, not
    // because it deletes one (rule 1's second half). Shrunk from the property's sample that caught
    // a list leaving that half out.
    const r = await runFixed({ schema: STATE, ops: takenOverTwo(), deletions: [[2]] });
    expect(await listOf(r, 0)).toEqual(
      expect.arrayContaining(["written 52/f2/0", "written 52/f2/1"]),
    );
  });

  it("the second of two pending deletions lists from its replay alone (state table)", async () => {
    // #4's words deleted, then #1's with the first still pending. The second's list is from its
    // replay alone: the take's blocks as written, and the first deletion's restatements of them
    // (their deps restated by it alone), whatever the first deletion's replay did. Shrunk from the
    // property's sample that caught a list worked out with the other pending deletions.
    const r = await runFixed({ schema: STATE, ops: takenOverTwo(), deletions: [[4], [1]] });
    const first = r.done[0]?.id as string;
    expect(await listOf(r, 1)).toEqual(
      expect.arrayContaining([
        "written 52/f2/0",
        "written 52/f2/1",
        `${first} 52/f2/0`,
        `${first} 52/f2/1`,
      ]),
    );
  });

  /** A write keeping its own sources (`S…` names), value and interval apart. */
  const own = (
    op: number,
    seen: number,
    f2: string,
    sources: string[],
    validSources: string[],
    from: string,
    to?: string,
  ): Op =>
    ({
      kind: "write",
      op,
      event: op + 1,
      seen,
      ...span(from, to),
      fields: { f2: { value: f2, sources } },
      validSources,
      acknowledge: ["overwrite"],
      keepSources: true,
    }) as unknown as Op;

  it("the source of a revoke's interval deleted: the revoke goes, the value is back (state table)", async () => {
    // 03-deletion «区间参数»: a revoke over an interval has its interval as its only content.
    const r = await runFixed({
      schema: STATE,
      ops: [
        sv(1, 0, "1", "2026-10-01"),
        { kind: "revoke", op: 2, event: 3, seen: 1, ...span("2026-11-01", "2026-11-05") } as Op,
      ],
      deletions: [[2]],
    });
    expect(await listOf(r, 0)).toEqual(expect.arrayContaining(["written 22/existence/0"]));
    const [cells] = [await r.store.read((tx) => fromCells(tx, true, ["f2"]))];
    expect(cells.gaps).toEqual([{ from: null, to: "2026-10-01" }]);
  });

  it("a correction's default interval resting on what is deleted (state table)", async () => {
    // #3 corrects the value at its time (`corrected_span`), the item #2 gave there; deleting #2's
    // words leaves #1's item there, and #3's interval is worked out again on it.
    await runFixed({
      schema: STATE,
      ops: [
        sv(1, 0, "1", "2026-10-01"),
        sv(2, 1, "2", "2026-11-01"),
        w(3, 2, "3", { valid: "corrected_span", now: "2026-11-05" } as Partial<Op>),
      ],
      deletions: [[2]],
    });
  });

  it("the source of an interval alone deleted, not the value's: the write goes (state table)", async () => {
    // 03-deletion «区间参数»: the interval's source deleted, the write has no contribution on the
    // entity at all, though its value's source is still there.
    const r = await runFixed({
      schema: STATE,
      ops: [
        sv(1, 0, "1", "2026-10-01"),
        own(2, 1, "2", ["S2v"], ["S2i"], "2026-11-01", "2026-11-05"),
      ],
      deletions: [["S2i"]],
    });
    const [cells] = [await r.store.read((tx) => fromCells(tx, true, ["f2"]))];
    expect(cells.fields["f2"]?.map((x) => x.value)).toEqual(["1"]);
  });

  it("a field citing two sources, one of them cited by a later write too (state table)", async () => {
    // #2's f2 cites S2a and S2b (one field's sources are needed together); #3 cites S2b again by
    // `source_ref`. Deleting S2b takes #2's f2 and the whole of #3 away.
    await runFixed({
      schema: STATE,
      ops: [
        sv(1, 0, "1", "2026-10-01"),
        own(2, 1, "2", ["S2a", "S2b"], ["S2a"], "2026-11-01", "2026-11-05"),
        own(3, 2, "3", ["S2b"], ["S2b"], "2026-11-05", "2026-11-09"),
      ],
      deletions: [["S2b"]],
    });
  });

  it("a deletion opening an awaiting item (state table)", async () => {
    const r = await runFixed({
      schema: STATE,
      ops: [
        sv(1, 0, "5000", "2026-10-01"),
        sv(2, 1, "4000", "2026-11-10", "2026-11-20"),
        sv(3, 1, "3000", "2026-09-01", "2026-12-01", { acknowledge: undefined } as Partial<Op>),
      ],
      deletions: [[2]],
    });
    expect(await eventsOf$(r.store, r.done[0]?.seq as number)).toContain("item.created");
    // The item it opens has the entries an awaiting item has (09 §5.8): its target, the interval
    // it covers, what is in effect now, the proposal and what taking it would change.
    const entries = await r.store.read(async (tx) => {
      const x = await tx.query<{ path: string; body: string }>(
        `SELECT c.path, c.body FROM log_events e JOIN log_content c ON c.seq = e.seq
         WHERE e.type = 'item.created' AND e.op = $1 AND c.body IS NOT NULL ORDER BY c.path`,
        [r.done[0]?.seq as number],
      );
      return x.rows;
    });
    const groups = [...new Set(entries.map((x) => x.path.replace(/\/\d+$/, "")))].sort();
    expect(groups).toEqual(["current", "impact", "proposed", "scope_valid", "target"]);
    const target = JSON.parse(entries.find((x) => x.path === "target")?.body ?? "{}");
    expect(target).toMatchObject({
      type: "awaiting_confirmation",
      origin_event: 32,
      unit: ["f2"],
    });
  });

  it("a conflict's cause deleted: its item superseded (event table)", async () => {
    const r = await runFixed({
      schema: EVENT,
      ops: [w(1, 0, "45"), w(2, 1, "35"), w(3, 1, "30", { acknowledge: undefined } as Partial<Op>)],
      deletions: [[2]],
    });
    expect(await eventsOf$(r.store, r.done[0]?.seq as number)).toContain("item.superseded");
  });

  it("in the grace period, a write to a row the deletion does not affect: taken, the three ways still agree", async () => {
    const r = await runFixed({
      schema: EVENT,
      ops: [w(1, 0, "45"), w(2, 1, "35")],
      deletions: [[2]],
    });
    const before = await r.store.read(readTail);
    await r.store.write((tx) =>
      writeInTx(tx, {
        actor: USER as never,
        task: "other",
        now: "2026-11-10T08:00:00.000Z",
        windows: { requestKey: 600_000, idempotencyKey: 86_400_000 },
        visibility: { kind: "all" },
        params: { sv: 1, ops: [{ intent: "insert", table: "rows", set: { b: "12" } }] },
        reads: readBufferOf(r.store),
        newId: (kind) => (kind === "row" ? OTHER_ROW : `s_${"8".repeat(16)}`),
      }),
    );
    expect(((await r.store.read(readTail))?.seq ?? 0) > (before?.seq ?? 0)).toBe(true);
    // The row deleted from: as before the write (the three ways, the replay over the whole store).
    const unknown = new Set<string>();
    await compareOn(EVENT, unknown)(r.store, r.entries, r.model, r.done);
    expect([...unknown]).toEqual([]);
    // The row written: in effect as the reference evaluator gives that write alone.
    const base = await r.store.read(async (tx) => {
      const x = await tx.query<{ seq: unknown; op: unknown }>(
        "SELECT seq, op FROM log_events WHERE type = 'write.base' AND target_row = $1",
        [OTHER_ROW],
      );
      return { seq: Number(x.rows[0]?.seq), op: Number(x.rows[0]?.op) };
    });
    const ref = evaluateLog(EVENT, [
      {
        kind: "write",
        op: base.op,
        event: base.seq,
        seen: 0,
        fields: { f2: { value: "12", sources: ["S"] } },
      } as Op,
    ]).final;
    expect(
      readable(
        await r.store.read((tx) => fromCells(tx, false, ["f2", "f3"], undefined, OTHER_ROW)),
      ),
    ).toEqual(
      readable({
        exists: ref.exists,
        gaps: ref.gaps,
        fields: Object.fromEntries(
          ["f2", "f3"].map((f) => [f, (ref.fields as Record<string, unknown>)[f] ?? []]),
        ),
      }),
    );
  });

  it("in the grace period, on the row the deletion affects: no decision, no undo, no write; nothing appended", async () => {
    // As in "a deletion opening an awaiting item": the entity is affected by the pending deletion.
    const r = await runFixed({
      schema: STATE,
      ops: [
        sv(1, 0, "5000", "2026-10-01"),
        sv(2, 1, "4000", "2026-11-10", "2026-11-20"),
        sv(3, 1, "3000", "2026-09-01", "2026-12-01", { acknowledge: undefined } as Partial<Op>),
      ],
      deletions: [[2]],
    });
    const [item] = await r.store.read(async (tx) =>
      (
        await tx.query<{ id: string; v: unknown }>(
          "SELECT id, version_op AS v FROM pending_items WHERE state = 'open'",
        )
      ).rows.map((x) => ({ id: x.id, ver: `iv_${x.id.slice(3)}.${Number(x.v)}.0` })),
    );
    expect(item).toBeDefined();
    const refused = async (f: () => Promise<unknown>) => {
      const at = (await r.store.read(readTail))?.seq;
      let e: { code?: string; detail?: { reason?: string } } | undefined;
      try {
        await f();
      } catch (x) {
        e = x as typeof e;
      }
      expect((await r.store.read(readTail))?.seq).toBe(at);
      return [e?.code, e?.detail?.reason];
    };
    const [row] = (await r.store.read(
      async (tx) =>
        (
          await tx.query<{ ver: unknown }>(
            "SELECT MAX(rec_from) AS ver FROM t_t2_v1__ver WHERE row_id = $1",
            [ENTITY],
          )
        ).rows,
    )) as { ver: unknown }[];
    const ver = `v${Number(row?.ver)}.0`;
    const send = (params: Record<string, unknown>) =>
      r.store.write((tx) =>
        writeInTx(tx, {
          actor: USER as never,
          task: "grace",
          now: "2026-11-10T08:00:00.000Z",
          windows: { requestKey: 600_000, idempotencyKey: 86_400_000 },
          visibility: { kind: "all" },
          params,
          reads: readBufferOf(r.store),
          newId: () => `s_${"8".repeat(16)}`,
        }),
      );
    expect(
      await refused(() =>
        resolveOp(r.store, opsCtx("grace", "2026-11-10T08:00:00.000Z"), {
          id: item?.id,
          item_ver: item?.ver,
          decision: "confirm",
        }),
      ),
    ).toEqual(["invalid_argument", "pending_deletion_target"]);
    expect(
      await refused(() =>
        send({ sv: 1, ops: [{ table: "entities", entity: ENTITY, ver, revert: { undo: 20 } }] }),
      ),
    ).toEqual(["invalid_argument", "pending_deletion_target"]);
    expect(
      await refused(() =>
        send({
          sv: 1,
          ops: [
            {
              intent: "update",
              table: "entities",
              entity: ENTITY,
              ver,
              valid_from: "2026-12-05",
              valid_to: "2026-12-10",
              set: { b: "1" },
            },
          ],
        }),
      ),
    ).toEqual(["internal", "not_implemented"]);
    const unknown = new Set<string>();
    await compareOn(STATE, unknown)(r.store, r.entries, r.model, r.done);
    expect([...unknown]).toEqual([]);
  });

  it("one of an item's candidates deleted, another still in conflict (event table)", async () => {
    const r = await runFixed({
      schema: EVENT,
      ops: [
        w(1, 0, "45"),
        w(2, 1, "35"),
        w(3, 1, "30", { acknowledge: undefined } as Partial<Op>),
        w(4, 1, "25", { acknowledge: undefined } as Partial<Op>),
      ],
      deletions: [[3]],
    });
    expect(await eventsOf$(r.store, r.done[0]?.seq as number)).toContain("item.refreshed");
  });

  /** The days checks of the property (`changesDaysInAsOf`) on a fixed history, after its deletions. */
  const daysCheck = async (r: Awaited<ReturnType<typeof runFixed>>) => {
    const counts = {
      daysChecked: 0,
      giverDays: 0,
      endsLeftOut: 0,
      asOfEndsChecked: 0,
      nothingLeftChecked: 0,
    };
    await changesDaysInAsOf(r.store, counts);
    expect(counts.daysChecked).toBeGreaterThan(0);
    expect(counts.asOfEndsChecked).toBeGreaterThan(0);
  };

  it("the days check: a field item under a whole-entity revoke does not outvote the cells just before it (state table)", async () => {
    // X from 11-05 (kept); A from 11-05 over it (#2); the whole entity revoked (#3); A deleted. The
    // revoke's start goes with A's cells just before it, A's contribution taken away: no kept giver
    // gives 11-05 there, though X (in effect, superseded) has the same start; the items under the
    // revoke are looked at only where nothing else gives the day (interval-ends-changes.test.ts,
    // "the fallback does not outvote the cells just before a revoke").
    const r = await runFixed({
      schema: STATE,
      ops: [
        sv(1, 0, "5", "2026-11-05"),
        sv(2, 1, "6", "2026-11-05"),
        { kind: "revoke", op: 3, event: 4, seen: 2 } as Op,
      ],
      deletions: [[2]],
    });
    expect(await giverStates(r.store, [30, 29], "all", "2026-11-05")).toBe(false);
    await daysCheck(r);
  });

  it("the days check: an end cut by existence an adopted candidate restored (state table)", async () => {
    // Seed 224419035 (path 32:0:0:0:0:0:0:0:0:0:0:2:1:2:2:2:2:2:2:2:3:2:9:11:3:3:3:1:7:2:4:5:5:5:5:5:5):
    // an insert from 11-05 (#1); a revoke 11-03..11-09 (#2); a write 11-01..11-07 seen at #1, a
    // candidate (#3); its candidate taken on existence (#4); #1 deleted. The deletion's existence
    // entry gives 11-07 (the start of the revoke's stretch): the revoke cell from 11-07 is cut there by the existence #4 restored,
    // whose interval is kept (03-deletion «版本表», "an end cut by existence a later write-back
    // restored goes with that write-back's interval"). In the property's sample `as_of` gave it at
    // neither operation; here it does, so the giver is asked directly as well. The f2 cell #4
    // adopted states 11-07 too, and the check accepts the day by that cell (`cellGiving`); the case
    // below has existence a write-back restored as the only giver.
    const r = await runFixed({
      schema: STATE,
      ops: [
        sv(1, 0, "1", "2026-11-05", undefined, {
          fields: { f2: { value: "1", sources: ["S1"] }, f3: { value: "a", sources: ["S1"] } },
        } as Partial<Op>),
        { kind: "revoke", op: 2, event: 3, seen: 1, ...span("2026-11-03", "2026-11-09") } as Op,
        sv(3, 1, "2", "2026-11-01", "2026-11-07", { acknowledge: undefined } as Partial<Op>),
        {
          kind: "resolve",
          op: 4,
          event: 5,
          decision: "take_candidate",
          candidates: [32],
          take: 32,
          unit: "existence",
        } as unknown as Op,
      ],
      deletions: [[1]],
    });
    const at = r.done[0]?.seq as number;
    const ch: Json = await history(r.store, READ_CTX(), {
      table: "entities",
      mode: "changes",
      since: 0,
    } as never);
    const entry = (ch.changes as Json[]).find((e) => e.seq === at && e.target?.entity === ENTITY);
    expect(daysUnder(entry?.fields?.["*"], ["valid_from", "valid_to"])).toContain("2026-11-07");
    expect(await giverStates(r.store, [at, at - 1], "all", "2026-11-07")).toBe(true);
    await daysCheck(r);
  });

  it("the days check: an end cut by existence a write-back restored, no cell giving it (state table)", async () => {
    // An insert from 11-05 (#1); a revoke 11-03..11-09 (#2); a write 11-01..11-07 seen at #1, a
    // candidate (#3); the item resolved by taking the previous (#4): existence written back up to
    // 11-07, the fields #1's, running on into the revoke's cell from 11-07; an unrelated write
    // (#5) deleted. At #4 `as_of` gives 11-07: no field's cell has an end there, the revoke's cell
    // from 11-07 does not state it, and just before the revoke nothing ends there; only the
    // written-back existence does, which has no cell (03-deletion «版本表», "an end cut by
    // existence a later write-back restored goes with that write-back's interval"). Its block is
    // listed by no deletion: given, and the check accepts it only through `restoredGiving`.
    const r = await runFixed({
      schema: STATE,
      ops: [
        sv(1, 0, "1", "2026-11-05", undefined, {
          fields: { f2: { value: "1", sources: ["S1"] }, f3: { value: "a", sources: ["S1"] } },
        } as Partial<Op>),
        { kind: "revoke", op: 2, event: 3, seen: 1, ...span("2026-11-03", "2026-11-09") } as Op,
        sv(3, 1, "2", "2026-11-01", "2026-11-07", { acknowledge: undefined } as Partial<Op>),
        {
          kind: "resolve",
          op: 4,
          event: 5,
          decision: "take_previous",
          candidates: [32],
          unit: "existence",
        } as unknown as Op,
        sv(5, 4, "9", "2026-12-01", "2026-12-05"),
      ],
      deletions: [[5]],
    });
    const at: Json = await history(r.store, READ_CTX(), {
      table: "entities",
      entity: ENTITY,
      mode: "as_of",
      as_of: 40,
    } as never);
    expect(daysUnder(at.rows, ["valid_to"])).toContain("2026-11-07");
    expect(await giverStates(r.store, [40], "all", "2026-11-07")).toBe(true);
    await daysCheck(r);
  });
});
