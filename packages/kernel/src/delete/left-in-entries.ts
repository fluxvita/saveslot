// Entries carried-out deletions left behind (decision record
// residue-in-item-entries-from-carried-out-deletions.md, #1113): before 0.5.0 an awaiting item's
// `proposed/<m>` entry named only its own item in `deps`, so a deletion of what its value or ends
// came from did not list it, and the deleted value or end stayed readable after execution.
//
// The rule is a log invariant, a copy cannot outlive its original: an entry B with one dep I (at
// item event G) is a verbatim copy of I's latest statement before G (I's own `fields`/`span` blocks,
// or a deletion's or cancellation's `restated/<j>` naming I). Value and interval are taken apart.
// - owed: I's latest recognizable statement (of the value or of the interval) was cleared;
// - inconsistent: no recognizable statement at all; or a cleared restatement after the earlier of
//   the two latest statements, of a deletion event naming B's row, which may be a later statement
//   of I that can no longer be read ("unknowable"); or the latest statement does not state B;
// - kept: otherwise (not reported).
// Reads `log_content`, `block_deps` and `log_events` only: no planner, no replay, no row state.
// Blocks a pending deletion lists count as present (`removed_by` empty).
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

type Block = {
  readonly seq: number;
  readonly path: string;
  readonly body: string | null;
  readonly removedBy: number | null;
};
type Iv = { readonly from?: string | null; readonly to?: string | null };

const ivKeys = (v: unknown): string[] => {
  if (v === undefined || v === null) return [];
  const xs = (Array.isArray(v) ? v : [v]) as Iv[];
  return xs.map((x) => `${x.from ?? ""}..${x.to ?? ""}`);
};
const canon = (v: unknown) => canonicalize((v ?? null) as JsonValue);

/** The entries carried-out deletions left behind, over the whole log, as of now. */
export async function entriesLeftBehind(tx: ReadTx, slot?: string): Promise<LeftInEntries> {
  // Old-format candidates: present `proposed/<m>` blocks of item events with exactly one dep.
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
    }>(
      `SELECT c.seq, c.path, c.body, e.slot, t.body AS target, d.dep_event, d.dep_field, d.dep_k
       FROM log_content c
       JOIN log_events e ON e.seq = c.seq
       LEFT JOIN log_content t ON t.seq = c.seq AND t.path = 'target'
       JOIN block_deps d ON d.seq = c.seq AND d.path = c.path
       WHERE c.path ~ '^proposed/[0-9]+$' AND c.removed_by IS NULL AND c.body IS NOT NULL
         AND e.type LIKE 'item.%' AND ($1::text IS NULL OR e.slot = $1)
         AND (SELECT count(*) FROM block_deps x WHERE x.seq = c.seq AND x.path = c.path) = 1
       ORDER BY c.seq, c.path`,
      [slot ?? null],
    )
  ).rows;
  const owed: LeftEntry[] = [];
  const inconsistent: LeftEntry[] = [];
  if (cands.length === 0) return { owed, inconsistent };

  const blocksAt = async (seq: number, paths: readonly string[]): Promise<Block[]> =>
    (
      await tx.query<{ seq: unknown; path: string; body: string | null; removed_by: unknown }>(
        "SELECT seq, path, body, removed_by FROM log_content WHERE seq = $1 AND path = ANY($2)",
        [seq, paths as never],
      )
    ).rows.map((r) => ({
      seq: Number(r.seq),
      path: r.path,
      body: r.body,
      removedBy: r.removed_by === null ? null : Number(r.removed_by),
    }));
  const rowOf = async (seq: number): Promise<string | undefined> =>
    (
      await tx.query<{ target_row: string | null }>(
        "SELECT target_row FROM log_events WHERE seq = $1",
        [seq],
      )
    ).rows[0]?.target_row ?? undefined;
  const deletionOf = async (tombstone: number): Promise<string | undefined> => {
    const b = (await blocksAt(tombstone, ["target"]))[0]?.body;
    return b === undefined || b === null
      ? undefined
      : ((JSON.parse(b) as { deletion?: string }).deletion ?? undefined);
  };

  for (const c of cands) {
    const G = Number(c.seq);
    const E = Number(c.dep_event);
    const f = c.dep_field;
    const k = Number(c.dep_k);
    const item = c.target === null ? "" : ((JSON.parse(c.target) as { item?: string }).item ?? "");
    const b = JSON.parse(c.body) as { value?: unknown; valid?: Iv };
    const entry = { seq: G as Seq, path: c.path, item };
    const own = await blocksAt(E, [`fields/${f}/${k}`, `span/${f}/${k}`]);
    const ownF = own.find((x) => x.path.startsWith("fields/"));
    const ownS = own.find((x) => x.path.startsWith("span/"));
    const isState = ownS !== undefined || b.valid !== undefined;
    // Deletion and cancellation events in the slot between E and G, with their restatements.
    const rest = (
      await tx.query<{ seq: unknown; path: string; body: string | null; removed_by: unknown }>(
        `SELECT c.seq, c.path, c.body, c.removed_by FROM log_content c JOIN log_events e ON e.seq = c.seq
         WHERE e.type IN ('deletion.confirmed', 'deletion.cancelled') AND e.seq > $1 AND e.seq < $2
           AND e.slot IS NOT DISTINCT FROM $3 AND c.path ~ '^restated/[0-9]+$'
         ORDER BY c.seq, c.path`,
        [E, G, c.slot],
      )
    ).rows.map((r) => ({
      seq: Number(r.seq),
      body: r.body,
      removedBy: r.removed_by === null ? null : Number(r.removed_by),
    }));
    type St = {
      seq: number;
      removedBy: number | null;
      own: boolean;
      value?: string;
      iv?: string[];
    };
    const vals: St[] = [];
    const ivals: St[] = [];
    if (ownF !== undefined)
      vals.push({
        seq: E,
        removedBy: ownF.removedBy,
        own: true,
        ...(ownF.body !== null
          ? { value: canon((JSON.parse(ownF.body) as { value?: unknown }).value) }
          : {}),
      });
    if (ownS !== undefined)
      ivals.push({
        seq: E,
        removedBy: ownS.removedBy,
        own: true,
        ...(ownS.body !== null
          ? { iv: ivKeys((JSON.parse(ownS.body) as { valid?: unknown }).valid) }
          : {}),
      });
    for (const r of rest) {
      if (r.body === null) continue;
      const o = JSON.parse(r.body) as {
        event?: number;
        field?: string;
        existence?: number;
        k?: number;
        value?: unknown;
        valid?: unknown;
      };
      const names =
        Number(o.event) === E &&
        (o.field ?? "existence") === f &&
        Number(o.k ?? o.existence ?? 0) === k;
      if (!names) continue;
      if ("value" in o)
        vals.push({ seq: r.seq, removedBy: null, own: false, value: canon(o.value) });
      if (o.valid !== undefined)
        ivals.push({ seq: r.seq, removedBy: null, own: false, iv: ivKeys(o.valid) });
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
      const first = Math.min(...cleared.map((s) => s.removedBy as number));
      const deletion = await deletionOf(first);
      owed.push({ ...entry, ...(deletion !== undefined ? { deletion } : {}) });
      continue;
    }
    // Unknowable: a cleared restatement after the earlier latest statement, of an event naming B's row.
    const after = Math.min(...latest.map((s) => s.seq));
    const row = await rowOf(E);
    let unknowable = false;
    for (const r of rest) {
      if (r.removedBy === null || r.seq <= after) continue;
      const targets = await tx.query<{ body: string | null }>(
        "SELECT body FROM log_content WHERE seq = $1 AND path ~ '^results/[0-9]+/target$' AND body IS NOT NULL",
        [r.seq],
      );
      if (
        targets.rows.some((t) => {
          const x = JSON.parse(t.body as string) as { row?: string; entity?: string };
          return (x.row ?? x.entity) === row;
        })
      ) {
        unknowable = true;
        break;
      }
    }
    const match =
      lastV.value === canon(b.value) &&
      (!isState || (lastI?.iv ?? []).includes(ivKeys(b.valid)[0] as string));
    if (unknowable || !match) inconsistent.push(entry);
  }
  return { owed, inconsistent };
}
