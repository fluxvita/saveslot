// What a deletion's confirmation does to the declarations of premises (09-event-format §5.10
// `premise.changed`; the decision record premises-under-deletion.md §3, §4): once its events are
// applied, each declaration in force on a row it touched, or whose business time it lists, is
// judged once, over the range it has from now on:
//
// - a current one changes when the deletion changed what is on its range; one the deletion made to
//   cover the whole time line, when the values there are not those seen, or cannot be compared.
// - a changed one is taken back when what is on its range is what was seen, and that can be told.
//   Else its mark is moved to this deletion when it changed what is on the range, or when the write
//   it was since changes nothing there any more.
//
// The mark of a declaration whose field a schema switch dropped stays, whatever it is since: what
// it saw can no longer be read.

import type { CompiledBaseTable, Seq, TableId } from "@fluxvita/saveslot-contract-core";
import { deletionMetadata, PREMISE_TIME, rowsTouched } from "../apply/deletion-version.ts";
import { slotVersions } from "../apply/shapes.ts";
import { type PremiseScope, premiseDelta, stateAt, type TargetState } from "../delta/index.ts";
import type { NewEvent } from "../log/index.ts";
import { decodeColumns } from "../request/index.ts";
import { inErasedStretch } from "../store/erased.ts";
import type { ReadTx } from "../store/ports.ts";
import { restoreAt, restoreHistory, seenOfVer } from "../store/restore-point.ts";
import { comparable, holds, meets } from "./comparable-premise.ts";
import { fieldDropped, inForce, type StoredDecl, scopeOf } from "./detect-premises.ts";
import { stretchesOf } from "./erased-versions.ts";
import { replayedReader, targetStateOf } from "./replayed-state.ts";
import { seenThroughSwitches } from "./seen-state.ts";

class NotReplayed extends Error {}

/** Whether operation `op` is a write on the target: a deletion or a resettlement is none. */
export async function writesOn(tx: ReadTx, id: string, op: number): Promise<boolean> {
  const r = await tx.query(
    "SELECT 1 FROM log_events WHERE op = $1 AND type = 'write.base' AND target_row = $2 LIMIT 1",
    [op, id],
  );
  return r.rows.length > 0;
}

type Ref = { readonly op: number; readonly i: number; readonly j: number };

/**
 * Whether operation `since` leaves the scope as it was: `after` gives the target after an operation,
 * the deletions that count left out (`replayedReader`'s `upTo`).
 */
export async function repeats(
  since: number,
  scope: PremiseScope,
  after: (op: number) => Promise<TargetState>,
): Promise<boolean> {
  return premiseDelta(await after(since - 1), await after(since), scope).length === 0;
}

/**
 * Whether the mark's `since`, a write, has nothing in effect on the scope any more, or only as a
 * corroboration of the value it found. One that has may still change nothing there (`repeats`): a
 * write that took effect keeps its whole interval, the days it only repeats included. A mark since a
 * deletion, or since a resettlement, which write no contribution, is not one of these.
 */
export async function sinceGone(
  tx: ReadTx,
  id: string,
  since: number,
  scope: PremiseScope,
): Promise<boolean> {
  const items = await tx.query<{
    field_id: string | null;
    status: string | null;
    valid_from: string | null;
    valid_to: string | null;
  }>(
    `SELECT b.field_id, b.status, b.valid_from, b.valid_to FROM log_events e
     LEFT JOIN base_sources b ON b.event_seq = e.seq AND b.row_id = e.target_row
     WHERE e.op = $1 AND e.type = 'write.base' AND e.target_row = $2`,
    [since, id] as never,
  );
  return (
    items.rows.length > 0 &&
    !items.rows.some(
      (x) =>
        x.field_id !== null &&
        x.status === "applied" &&
        holds(scope, x.field_id) &&
        meets(scope.range, x.valid_from, x.valid_to),
    )
  );
}

/**
 * The `premise.changed` of the deletion confirmed at `seq`, its base and item events applied; none
 * when no declaration's state changes. `tableOf` gives the slot's base tables now.
 */
export async function premisesOfConfirmation(
  tx: ReadTx,
  seq: Seq,
  slot: string,
  tableOf: (id: TableId) => CompiledBaseTable | undefined,
): Promise<NewEvent | undefined> {
  const metadata = await deletionMetadata(tx, seq);
  const touched = await rowsTouched(tx, [metadata]);
  const targets = new Map(touched);
  const listed = (metadata["positions"] ?? []) as unknown as readonly { seq: Seq; path: string }[];
  const times = new Set<string>();
  for (const p of listed) {
    const m = PREMISE_TIME.exec(p.path);
    if (m !== null) times.add(`${p.seq}/${Number(m[1])}/${Number(m[2])}`);
  }
  if (times.size > 0) {
    const r = await tx.query<{ target_row: string; target_table: string }>(
      `SELECT DISTINCT target_row, target_table FROM premise_decls
       WHERE op || '/' || op_index || '/' || decl_index = ANY($1)`,
      [[...times]] as never,
    );
    for (const x of r.rows) targets.set(x.target_row, x.target_table);
  }
  const declared = await inForce(tx, [...targets.keys()]);
  if (declared.size === 0) return undefined;
  // Whether an earlier deletion, still pending, lists the declaration's time as well.
  const already = new Set(
    (
      await tx.query<{ seq: unknown; path: string }>(
        `SELECT seq, path FROM pending_blocks WHERE deletion_seq <> $1 AND path LIKE 'ops/%/premise_valid/%'`,
        [seq],
      )
    ).rows.map((x) => `${Number(x.seq)} ${x.path}`),
  );
  const restores = await restoreHistory(tx);
  const seenAt = (d: StoredDecl) =>
    seenOfVer({ op: d.seen_op, restoreCount: d.seen_restore_count }, restoreAt(restores, d.op))
      ?.seen ?? d.seen_op;
  const blocks: Record<string, unknown>[] = [];
  for (const [id, table] of [...targets].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const t = tableOf(table as TableId);
    // On a row there only for a date it lists, no other declaration is judged.
    const decls = (declared.get(id) ?? []).filter(
      (d) => touched.has(id) || times.has(`${d.op}/${d.op_index}/${d.decl_index}`),
    );
    if (t === undefined || decls.length === 0) continue;
    const read = (v: number) => stateAt(tx, t, id, v, { decode: decodeColumns });
    const stretches = await stretchesOf(tx, t.id, id);
    const before = await read(seq - 1);
    const after = await read(seq);
    let reader: ReturnType<typeof replayedReader> | undefined;
    /** Whether the write at `since` changes nothing on the scope any more, this deletion counting. */
    const changesNothing = async (since: number, scope: PremiseScope): Promise<boolean> => {
      if (await sinceGone(tx, id, since, scope)) return true;
      if (!(await writesOn(tx, id, since))) return false;
      reader ??= slotVersions(tx, slot).then((versions) =>
        replayedReader(tx, slot, t, id, versions, restores),
      );
      const replayed = await reader;
      // A row this version does not replay: the mark stays with the write, which has a value there.
      const after = async (op: number) => {
        const state = await replayed(seq, new Set(), op);
        if (state === undefined) throw new NotReplayed();
        return targetStateOf(state);
      };
      return repeats(since, scope, after).catch((e: unknown) => {
        if (e instanceof NotReplayed) return false;
        throw e;
      });
    };
    const changed: (Ref & { readonly reason: string })[] = [];
    const matched: Ref[] = [];
    const repointed: Ref[] = [];
    for (const d of decls) {
      if (d.state === "changed" && fieldDropped(d, t)) continue;
      const scope = await scopeOf(tx, d, t);
      const ref = { op: d.op, i: d.op_index, j: d.decl_index };
      const widened =
        times.has(`${d.op}/${d.op_index}/${d.decl_index}`) &&
        !already.has(`${d.op} ops/${d.op_index}/premise_valid/${d.decl_index}`);
      const asSeen = async () => {
        if (inErasedStretch(stretches, seenAt(d))) return false;
        const seen = await seenThroughSwitches(tx, t, id, seenAt(d), stretches);
        return (
          premiseDelta(await read(seen), after, scope).length === 0 &&
          (await comparable(tx, t, id, seen, scope))
        );
      };
      const moved = premiseDelta(before, after, scope).length > 0;
      if (d.state === "current") {
        if (widened ? !(await asSeen()) : moved) changed.push({ ...ref, reason: "deleted" });
      } else if (await asSeen()) matched.push(ref);
      else if (moved || (d.since !== null && (await changesNothing(d.since, scope))))
        repointed.push(ref);
    }
    if (changed.length + matched.length + repointed.length === 0) continue;
    blocks.push({
      table,
      ...(t.time.type === "state" ? { entity: id } : { row: id }),
      by_event: seq,
      ...(changed.length > 0 ? { changed } : {}),
      ...(matched.length > 0 ? { matched } : {}),
      ...(repointed.length > 0 ? { repointed } : {}),
    });
  }
  if (blocks.length === 0) return undefined;
  return {
    type: "premise.changed",
    slot: slot as never,
    blocks: Object.fromEntries(blocks.map((b, k) => [`targets/${k}`, b])) as never,
  };
}
