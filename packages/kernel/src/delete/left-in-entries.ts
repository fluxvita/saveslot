// Entries carried-out deletions left behind (decision record
// residue-in-item-entries-from-carried-out-deletions.md, #1113): before 0.5.0 an awaiting item's
// `proposed/<m>` entry named only its own item in `deps`, so a deletion of what its value or ends
// came from did not list it, and the deleted value or end stayed readable after execution.
//
// The rule is a log invariant, a copy cannot outlive its original: an entry B with one dep I (at
// item event G) is a verbatim copy of I's latest statement before G (I's own `fields`/`span` blocks
// at E, or a `restated/<j>` naming I in a deletion's or cancellation's event of the slot between E
// and G). Value and interval are taken apart; a restatement with no value (`no_value`, `uncovered`) is
// a statement of the value too, one that does not state B's; a `dropped` one states neither.
// - owed: I's latest recognizable statement (of the value or of the interval) was cleared;
// - inconsistent, judged only when not owed: no recognizable statement; a schema switch in the
//   slot between E and G that converted I's field (its type, dimension, unit or precision), so the
//   copy may hold the value as it was before; a cleared restatement after the earlier of the two
//   latest statements, in an event whose `results/*/target` names B's row, which may be a later
//   statement of I that can no longer be read ("unknowable"); or the latest does not state B;
// - kept: otherwise (not reported).
// Reads `log_content`, `block_deps` and `log_events` only: no planner, no replay, no row state.
// Blocks a pending deletion lists count as present (`removed_by` empty).
//
// Cost: nothing past one indexed probe when the log has no deletion event. Otherwise a few set
// queries, each starting from `log_events` by type (indexed) and reaching the blocks by their
// event (the primary key): the item events' proposal entries with one dep, the deletion and
// cancellation events' restatements and result targets, the tombstones' targets and the schema
// switches. Linear in those, never a scan of the whole content table.
//
// Not only old logs have candidates: this version's proposal entries whose value and ends come from
// the proposal alone have one dep too; their original is I's own blocks, which this rule keeps.
//
// This release reports only (0.5.1): it cannot tell the blocks whose item could not be refreshed
// when cleared (that needs the row reader), so "owed" here is an upper bound on what a clearing
// release clears. An owed block is attributed to the earliest clearing among I's own blocks that
// were a latest statement.

import { canonicalize, type JsonValue, type Seq } from "@fluxvita/saveslot-contract-core";
import type { ReadTx } from "../store/ports.ts";

export interface LeftEntry {
  readonly seq: Seq;
  readonly path: string;
  /** The item the entry belongs to. */
  readonly item: string;
  /** For an owed entry: the deletion whose execution cleared its original. */
  readonly deletion?: string;
}

export interface LeftInEntries {
  /** Owed: their original was cleared. An upper bound on what a clearing release clears. */
  readonly owed: readonly LeftEntry[];
  /** Inconsistent: reported, never cleared. */
  readonly inconsistent: readonly LeftEntry[];
}

type Iv = { readonly from?: string | null; readonly to?: string | null };
type Body = {
  readonly value?: unknown;
  readonly no_value?: boolean;
  readonly uncovered?: boolean;
  readonly status?: string;
  readonly valid?: unknown;
  readonly seen_valid?: unknown;
  readonly event?: number;
  readonly field?: string;
  readonly existence?: number;
  readonly k?: number;
};

const ivKeys = (v: unknown): string[] => {
  if (v === undefined || v === null) return [];
  const xs = (Array.isArray(v) ? v : [v]) as Iv[];
  return xs.map((x) => `${x.from ?? ""}..${x.to ?? ""}`);
};
const canon = (v: unknown) => canonicalize((v ?? null) as JsonValue);
/** A block's statement of the value: its value, or what stands for having none. */
const valueStated = (b: Body): string | undefined =>
  "value" in b
    ? canon(b.value)
    : b.no_value === true
      ? "\u0000no_value"
      : b.uncovered === true
        ? "\u0000uncovered"
        : undefined;
/** A block's interval: `seen_valid` on a candidate (09 §5.7, §5.9). */
const intervalOf = (b: Body): unknown => b.valid ?? b.seen_valid;
const n = (x: unknown) => Number(x);
const parse = (s: string | null): Body | undefined =>
  s === null ? undefined : (JSON.parse(s) as Body);

/**
 * Schema switches by slot, each with the fields it converted (`table/field`): a change of type,
 * dimension, unit or precision, read from its draft's `changes` (09 §5.5).
 */
export async function convertingSwitches(
  tx: ReadTx,
): Promise<Map<string, { seq: number; fields: ReadonlySet<string> }[]>> {
  const converting = new Set([
    "change_type",
    "change_dimension",
    "change_unit",
    "change_precision",
  ]);
  const convertedBy = new Map<string, Set<string>>();
  for (const r of (
    await tx.query<{ target: string | null; changes: string | null }>(
      `SELECT t.body AS target, ch.body AS changes
       FROM log_events e
       JOIN log_content t ON t.seq = e.seq AND t.path = 'target'
       JOIN log_content ch ON ch.seq = e.seq AND ch.path = 'changes'
       WHERE e.type = 'schema.compiled'`,
    )
  ).rows) {
    const draft = (parse(r.target) as { draft_id?: string } | undefined)?.draft_id;
    if (draft === undefined || r.changes === null) continue;
    const fields = new Set<string>();
    for (const x of JSON.parse(r.changes) as {
      target?: { table?: string; field?: string };
      change?: string;
    }[])
      if (converting.has(x.change ?? "") && x.target?.field !== undefined)
        fields.add(`${x.target.table ?? ""}/${x.target.field}`);
    convertedBy.set(draft, fields);
  }
  const switches = new Map<string, { seq: number; fields: ReadonlySet<string> }[]>();
  for (const r of (
    await tx.query<{ seq: unknown; slot: string | null; target: string | null }>(
      `SELECT e.seq, e.slot, t.body AS target
       FROM log_events e LEFT JOIN log_content t ON t.seq = e.seq AND t.path = 'target'
       WHERE e.type = 'schema.switched' ORDER BY e.seq`,
    )
  ).rows) {
    const draft = (parse(r.target) as { draft_id?: string } | undefined)?.draft_id;
    const xs = switches.get(r.slot ?? "") ?? [];
    xs.push({ seq: n(r.seq), fields: (draft && convertedBy.get(draft)) || new Set() });
    switches.set(r.slot ?? "", xs);
  }
  return switches;
}

/** The entries carried-out deletions left behind, over the whole log, as of now. */
export async function entriesLeftBehind(tx: ReadTx): Promise<LeftInEntries> {
  const owed: LeftEntry[] = [];
  const inconsistent: LeftEntry[] = [];
  // No deletion ever: nothing was left behind.
  const any = await tx.query(
    `SELECT 1 FROM log_events
     WHERE type IN ('deletion.confirmed', 'deletion.cancelled', 'deletion.executed') LIMIT 1`,
  );
  if (any.rows.length === 0) return { owed, inconsistent };
  // Candidates: present `proposed/<m>` blocks of item events with exactly one dep, with the dep's
  // own `fields` and `span` blocks, and the table and row of its event.
  const cands = (
    await tx.query<{
      seq: unknown;
      path: string;
      body: string;
      slot: string | null;
      target: string | null;
      dep_event: unknown;
      dep_field: string;
      dep_k: unknown;
      tbl: string | null;
      row: string | null;
      f_body: string | null;
      f_removed: unknown;
      f_there: boolean | null;
      s_body: string | null;
      s_removed: unknown;
      s_there: boolean | null;
    }>(
      `SELECT c.seq, c.path, c.body, e.slot, t.body AS target, d.dep_event, d.dep_field, d.dep_k,
              ee.target_table AS tbl, ee.target_row AS row,
              f.body AS f_body, f.removed_by AS f_removed, (f.seq IS NOT NULL) AS f_there,
              s.body AS s_body, s.removed_by AS s_removed, (s.seq IS NOT NULL) AS s_there
       FROM log_events e
       JOIN log_content c ON c.seq = e.seq AND c.path LIKE 'proposed/%'
       LEFT JOIN log_content t ON t.seq = e.seq AND t.path = 'target'
       JOIN block_deps d ON d.seq = c.seq AND d.path = c.path
       LEFT JOIN log_events ee ON ee.seq = d.dep_event
       LEFT JOIN log_content f
         ON f.seq = d.dep_event AND f.path = 'fields/' || d.dep_field || '/' || d.dep_k
       LEFT JOIN log_content s
         ON s.seq = d.dep_event AND s.path = 'span/' || d.dep_field || '/' || d.dep_k
       WHERE e.type IN ('item.created', 'item.refreshed', 'item.merged')
         AND c.path ~ '^proposed/[0-9]+$' AND c.removed_by IS NULL AND c.body IS NOT NULL
         AND (SELECT count(*) FROM block_deps x WHERE x.seq = c.seq AND x.path = c.path) = 1
       ORDER BY c.seq, c.path`,
    )
  ).rows;
  if (cands.length === 0) return { owed, inconsistent };

  // The deletion and cancellation events: their restatements, the rows their results name.
  const rest = (
    await tx.query<{
      seq: unknown;
      slot: string | null;
      body: string | null;
      removed_by: unknown;
    }>(
      `SELECT c.seq, e.slot, c.body, c.removed_by
       FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path LIKE 'restated/%'
       WHERE e.type IN ('deletion.confirmed', 'deletion.cancelled') AND c.path ~ '^restated/[0-9]+$'
       ORDER BY c.seq`,
    )
  ).rows;
  const rowsNamed = new Map<number, Set<string>>();
  for (const r of (
    await tx.query<{ seq: unknown; body: string | null }>(
      `SELECT c.seq, c.body
       FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path LIKE 'results/%'
       WHERE e.type IN ('deletion.confirmed', 'deletion.cancelled')
         AND c.path ~ '^results/[0-9]+/target$' AND c.body IS NOT NULL`,
    )
  ).rows) {
    const t = JSON.parse(r.body as string) as { row?: string; entity?: string };
    const id = t.row ?? t.entity;
    if (id === undefined) continue;
    const set = rowsNamed.get(n(r.seq)) ?? new Set<string>();
    set.add(id);
    rowsNamed.set(n(r.seq), set);
  }
  // Present restatements by the item they name; cleared ones by the rows their event names.
  const named = new Map<string, { seq: number; slot: string | null; body: Body }[]>();
  const clearedByRow = new Map<string, { seq: number; slot: string | null }[]>();
  for (const r of rest) {
    const seq = n(r.seq);
    if (r.removed_by === null) {
      const b = parse(r.body);
      if (b === undefined) continue;
      const key = `${n(b.event)}/${b.field ?? "existence"}/${n(b.k ?? b.existence ?? 0)}`;
      const xs = named.get(key) ?? [];
      xs.push({ seq, slot: r.slot, body: b });
      named.set(key, xs);
    } else {
      for (const row of rowsNamed.get(seq) ?? []) {
        const xs = clearedByRow.get(row) ?? [];
        xs.push({ seq, slot: r.slot });
        clearedByRow.set(row, xs);
      }
    }
  }
  const switches = await convertingSwitches(tx);
  // The deletion each tombstone carried out, for attribution.
  const deletionAt = new Map<number, string>();
  for (const r of (
    await tx.query<{ seq: unknown; body: string | null }>(
      `SELECT c.seq, c.body
       FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path = 'target'
       WHERE e.type = 'deletion.executed' AND c.body IS NOT NULL`,
    )
  ).rows) {
    const d = (JSON.parse(r.body as string) as { deletion?: string }).deletion;
    if (d !== undefined) deletionAt.set(n(r.seq), d);
  }

  for (const c of cands) {
    const G = n(c.seq);
    const E = n(c.dep_event);
    const f = c.dep_field;
    const k = n(c.dep_k);
    const item = c.target === null ? "" : ((JSON.parse(c.target) as { item?: string }).item ?? "");
    const entry = { seq: G as Seq, path: c.path, item };
    const b = JSON.parse(c.body) as Body;
    const ownF = c.f_there === true ? parse(c.f_body) : undefined;
    const ownS = c.s_there === true ? parse(c.s_body) : undefined;
    const isState = c.s_there === true || intervalOf(b) !== undefined;
    type St = { seq: number; removedBy: number | null; value?: string; iv?: string[] };
    const vals: St[] = [];
    const ivals: St[] = [];
    if (c.f_there === true) {
      const v = ownF === undefined ? undefined : valueStated(ownF);
      vals.push({
        seq: E,
        removedBy: c.f_removed === null ? null : n(c.f_removed),
        ...(v !== undefined ? { value: v } : {}),
      });
    }
    if (c.s_there === true)
      ivals.push({
        seq: E,
        removedBy: c.s_removed === null ? null : n(c.s_removed),
        ...(ownS !== undefined ? { iv: ivKeys(intervalOf(ownS)) } : {}),
      });
    for (const r of named.get(`${E}/${f}/${k}`) ?? []) {
      if (r.seq <= E || r.seq >= G || r.slot !== c.slot) continue;
      const v = valueStated(r.body);
      if (v !== undefined) vals.push({ seq: r.seq, removedBy: null, value: v });
      const iv = intervalOf(r.body);
      if (iv !== undefined) ivals.push({ seq: r.seq, removedBy: null, iv: ivKeys(iv) });
    }
    const lastV = vals.at(-1);
    const lastI = ivals.at(-1);
    if (lastV === undefined || (isState && lastI === undefined)) {
      inconsistent.push(entry);
      continue;
    }
    const latest = [lastV, ...(isState && lastI !== undefined ? [lastI] : [])];
    const cleared = latest.filter((s) => s.removedBy !== null);
    if (cleared.length > 0) {
      // Owed: attributed to the earliest clearing among I's own blocks that were a latest statement.
      const deletion = deletionAt.get(Math.min(...cleared.map((s) => s.removedBy as number)));
      owed.push({ ...entry, ...(deletion !== undefined ? { deletion } : {}) });
      continue;
    }
    // A switch that converted I's field between E and G: the copy may hold the value unconverted.
    const conv = `${c.tbl ?? ""}/${f}`;
    if (
      (switches.get(c.slot ?? "") ?? []).some((x) => x.seq > E && x.seq < G && x.fields.has(conv))
    ) {
      inconsistent.push(entry);
      continue;
    }
    // Unknowable: a cleared restatement after the earlier latest statement, of an event naming B's row.
    const after = Math.min(...latest.map((s) => s.seq));
    const unknowable =
      c.row !== null &&
      (clearedByRow.get(c.row) ?? []).some((x) => x.seq > after && x.seq < G && x.slot === c.slot);
    const match =
      lastV.value === valueStated(b) &&
      (!isState || (lastI?.iv ?? []).includes(ivKeys(intervalOf(b))[0] as string));
    if (unknowable || !match) inconsistent.push(entry);
  }
  return { owed, inconsistent };
}
