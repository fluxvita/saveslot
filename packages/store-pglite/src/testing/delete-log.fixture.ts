// The row history the delete-log properties write into storage (delete-log-*.prop.test.ts,
// restore-deletions.prop.test.ts): the compiled slot with an event (timeless) and a state table,
// the decoy row and the filler heads, the scenario's ops renamed to the sources of their own
// operations, and the reads both compare against the reference evaluator: the row as the version
// table's open cells give it, the source table's items, and the open pending items.

import {
  appendOperation,
  applyEvents,
  createOpsContext,
  createTenant,
  eventsOf,
  type NewEvent,
  type ReadTx,
  readTail,
} from "@fluxvita/saveslot-kernel";
import {
  asWritten,
  COMPILED_V1,
  createSlotEvents,
  type Decision,
  eventsOfSteps,
  itemEntries,
  judged,
  SLOT,
  shape,
  withConfirmations,
} from "@fluxvita/saveslot-kernel/testing";
import type { Op, TableSchema } from "@fluxvita/saveslot-reference";
import type { PgliteTenantStore } from "../backend.ts";

export const TENANT = `tn_${"8".repeat(26)}`;
export const USER = `u_${"1".repeat(26)}`;
export const ROW = `r_${"6".repeat(26)}`;
export const ENTITY = `e_${"7".repeat(26)}`;
export const FILLER = `e_${"9".repeat(26)}`;
export const DECOY = { state: `e_${"5".repeat(26)}`, event: `r_${"5".repeat(26)}` };
/** The decoy row's evidence: never deleted, so nothing of the decoy may be listed. */
export const DECOY_SOURCE = 7;

export const fields = [
  { id: "f2", name: "b", type: "text", required: true, description: "b" },
  { id: "f3", name: "c", type: "text", description: "c" },
];
export const COMPILED = {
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
/** `COMPILED` with the fields of `schema` required, on both tables. */
export const compiledOf = (schema: TableSchema) => ({
  ...COMPILED,
  tables: COMPILED.tables.map((t) => ({
    ...t,
    fields: t.fields.map(({ required: _, ...f }) =>
      schema.required.includes(f.id as never) ? { ...f, required: true } : f,
    ),
  })),
});
export const CHANGES = [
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
export const CTX = {
  now: "2026-11-10T05:00:00.000Z",
  today: "2026-11-10",
  ruleset_version: 1,
  policy_version: 1,
  literal_checker: "literal@1",
};

let minute = 0;
export const nextNow = () => {
  minute++;
  return `2026-11-10T${String(5 + (Math.floor(minute / 60) % 18)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}:00.000Z` as never;
};

export const run = (s: PgliteTenantStore, events: NewEvent[]) =>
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
export function decoy(isState: boolean): NewEvent[] {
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

export const filler: NewEvent = {
  type: "write.head",
  slot: SLOT,
  blocks: {
    ctx: CTX,
    request: { sv: 1, sv_basis: "explicit", op_count: 1 },
    "ops/0/target": { table: "t2", entity: FILLER, intent: "update" },
  },
};

export type Stretch = {
  valid: { from: string | null; to: string | null }[];
  value: unknown;
  by?: { event: number; target: string; k: number };
};
export type View = { exists: boolean; gaps: unknown; fields: Record<string, Stretch[]> };

export const WHOLE = { from: null, to: null };

/** The complement of sorted, disjoint intervals. */
export function gapsOf(has: { from: string | null; to: string | null }[]) {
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
export function merged(xs: readonly Stretch[]): Stretch[] {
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
export function joined(xs: { from: string | null; to: string | null }[]) {
  const out: { from: string | null; to: string | null }[] = [];
  for (const x of xs) {
    const last = out.at(-1);
    if (last !== undefined && last.to === x.from) last.to = x.to;
    else out.push({ ...x });
  }
  return out;
}

/**
 * The version table of the slot's current version: `t_<table>_v1__ver`, or that of the last switch
 * that rebuilt the table.
 */
export async function cellsTable(tx: ReadTx, isState: boolean): Promise<string> {
  const r = await tx.query<{ t: string }>(
    `SELECT tablename AS t FROM pg_tables WHERE schemaname = current_schema()
     AND tablename ~ $1 ORDER BY length(tablename) DESC, tablename DESC LIMIT 1`,
    [`^t_${isState ? "t2" : "t1"}_v[0-9]+__ver$`],
  );
  return r.rows[0]?.t as string;
}

/** Whether table `id` has a required field, as the slot's first version compiled it. */
async function requires(tx: ReadTx, id: string): Promise<boolean> {
  const r = await tx.query<{ body: string }>(
    "SELECT body FROM log_content WHERE path = 'compiled' ORDER BY seq LIMIT 1",
  );
  const { tables } = JSON.parse(r.rows[0]?.body as string) as {
    tables: { id: string; fields: { required?: boolean }[] }[];
  };
  return tables.some((t) => t.id === id && t.fields.some((f) => f.required === true));
}

/** The row or entity as the version table holds it as of operation `at` (open cells if none). */
export async function fromCells(
  tx: ReadTx,
  isState: boolean,
  ids: readonly string[],
  at?: number,
  row?: string,
) {
  const table = await cellsTable(tx, isState);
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
    // The entity exists where the required f2 has a value, or, with no field required, where any
    // has; elsewhere cells only say why not.
    const loose = !(await requires(tx, "t2"));
    const makes = fieldCells.filter((c) =>
      loose ? (c.f_f2 ?? c.f_f3) !== null : c.field_id === "f2" && c.f_f2 !== null,
    );
    // Two fields' stretches may overlap: their union.
    const has: { from: string | null; to: string | null }[] = [];
    for (const { vf: from, vt: to } of [...makes].sort((x, y) =>
      (x.vf ?? "") < (y.vf ?? "") ? -1 : 1,
    )) {
      const last = has.at(-1);
      if (last === undefined || (last.to !== null && from !== null && last.to < from))
        has.push({ from, to });
      else if (last.to !== null && (to === null || last.to < to)) last.to = to;
    }
    const within = (c: (typeof cells)[number]) =>
      has.some(
        (x) =>
          (x.to === null || c.vf === null || c.vf < x.to) &&
          (c.vt === null || x.from === null || x.from < c.vt),
      );
    const valued = fieldCells.filter((c) =>
      loose ? within(c) : c.field_id !== "f2" || c.f_f2 !== null,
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
export const readable = (v: { exists: boolean; gaps: unknown; fields: object }) => {
  const p = plain(v);
  const fields = Object.fromEntries(
    Object.entries(p.fields).filter(([, xs]) =>
      (xs as Stretch[]).some((x) => x.value !== null || x.by !== undefined),
    ),
  );
  return { ...p, fields };
};

export const plain = (v: { exists: boolean; gaps: unknown; fields: object }) =>
  JSON.parse(JSON.stringify({ exists: v.exists, gaps: v.gaps, fields: v.fields })) as View;

/** The source table's items in effect: status and interval, by item. */
export async function storedItems(tx: ReadTx, id: string) {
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

export const DUE = "2026-11-11T06:00:00.000Z";
export const NOW_DELETE = "2026-11-10T06:00:00.000Z";

/**
 * A scenario op as the store can hold it, each source renamed to its operation's, `S<op>`: as the store records it
 * (write/log.fixture.ts `eventsOfSteps`: every field of a write cites the write's own number, and
 * so does its interval when one is given).
 */
export function bySourceOfOp(o: Op, split = false): Op {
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
export const citedOf = (store: PgliteTenantStore, isState: boolean) =>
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
export async function itemsHeld(tx: ReadTx, row: string) {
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
export async function openItemsOf(tx: ReadTx) {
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
 * The scenario's ops judged and written into the store `blank` gives (emptied), op by op as the
 * judged steps put them, after the slot and the decoy row, with filler heads keeping each op's
 * numbers; an op whose interval the mask names cites a source of its own, recorded just before it.
 * A sample the store cannot hold is reported instead: a revoke marked as referred to (no table of
 * the compiled slot refers to another), or ops whose numbers collide.
 */
export async function writeHistory(
  schema: TableSchema,
  raw: readonly Op[],
  decisions: readonly Decision[],
  mask: number,
  blank: () => Promise<PgliteTenantStore>,
): Promise<
  | { readonly kind: "referenced" }
  | { readonly kind: "collides" }
  | {
      readonly kind: "written";
      readonly store: PgliteTenantStore;
      readonly steps: ReturnType<typeof judged>["steps"];
    }
> {
  const isState = schema.kind === "state";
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
  if (steps.some((x) => x.op.kind === "revoke" && (x.op as { referenced?: boolean }).referenced)) {
    return { kind: "referenced" };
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
  if (collides) return { kind: "collides" };
  const store = await blank();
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
  await run(
    store,
    createSlotEvents({ compiled: compiledOf(schema) as never, changes: CHANGES as never }),
  );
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
  return { kind: "written", store, steps };
}
