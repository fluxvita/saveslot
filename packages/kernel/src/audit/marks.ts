// The impact query's marks (`affected_marks`, storage format 9; 03-data-model/02-integrity-and-records.md
// «Querying the reads a correction affects»; 02-architecture §4: `audit` only stores and reads
// them, the write works out which to set and take off, ../write/affected-reads.ts). A mark is one
// earlier read on one target: a row or entity, with a reason, the operation that set it, and on a
// state table a stretch of business time; a table-level mark has no target and no stretch.

import type { ReadTx, Tx } from "../store/ports.ts";

/** 04-contract-types §3 `AffectedReason`. */
export type AffectedReason = "correct" | "revoke" | "retroactive" | "plan_changed";

/** The order a target's reasons give way in, the first shown (02-integrity «How it is given in read results»). */
export const REASON_ORDER: readonly AffectedReason[] = [
  "revoke",
  "correct",
  "retroactive",
  "plan_changed",
];

/** The reason of several shown: the first by `REASON_ORDER`. */
export const firstReason = (rs: Iterable<AffectedReason>): AffectedReason | undefined => {
  const all = new Set(rs);
  return REASON_ORDER.find((r) => all.has(r));
};

/**
 * A mark as stored, but its operation: one read's on one target (`from` null for no stretch), or a
 * table-level one of a connection instance (`read` null), with the time of the latest read it
 * stands for.
 */
export type StoredMark =
  | {
      readonly readId: string;
      readonly table: string;
      readonly target: string;
      readonly reason: AffectedReason;
      readonly from: string | null;
      readonly to: string | null;
      readonly liftedBy?: string | null;
    }
  | {
      readonly readId: null;
      readonly table: string;
      readonly target: null;
      readonly reason: AffectedReason;
      readonly from: null;
      readonly to: null;
      readonly actor: string;
      readonly readAt: string;
    };

/** Stores marks operation `op` set. One statement; none for no mark. */
export async function insertMarks(tx: Tx, op: number, rows: readonly StoredMark[]): Promise<void> {
  if (rows.length === 0) return;
  await tx.query(
    `INSERT INTO affected_marks
       (read_id, table_id, target, reason, since_op, valid_from, valid_to, lifted_by, actor, read_at)
     SELECT r, t, g, n, $5, f, u, l, a, w
     FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $6::text[], $7::text[], $8::text[],
       $9::text[], $10::text[]) AS x(r, t, g, n, f, u, l, a, w)`,
    [
      rows.map((x) => x.readId),
      rows.map((x) => x.table),
      rows.map((x) => x.target),
      rows.map((x) => x.reason),
      op,
      rows.map((x) => x.from),
      rows.map((x) => x.to),
      rows.map((x) => (x.readId === null ? null : (x.liftedBy ?? null))),
      rows.map((x) => (x.readId === null ? x.actor : null)),
      rows.map((x) => (x.readId === null ? x.readAt : null)),
    ] as never,
  );
}

/** Takes marks off by their `id`. */
export async function deleteMarks(tx: Tx, ids: readonly number[]): Promise<void> {
  if (ids.length > 0)
    await tx.query("DELETE FROM affected_marks WHERE id = ANY($1)", [[...ids]] as never);
}

/** Sets marks aside for deletion `by` (`lifted_by`), or back in effect (`by` null), by their `id`. */
export async function liftMarks(tx: Tx, ids: readonly number[], by: string | null): Promise<void> {
  if (ids.length > 0)
    await tx.query("UPDATE affected_marks SET lifted_by = $2 WHERE id = ANY($1)", [
      [...ids],
      by,
    ] as never);
}

/**
 * Cuts a mark into stretches: the mark replaced by one per stretch given, with the same read,
 * target, reason and operation, each set aside for the deletion given with it (null: in effect).
 * Two statements.
 */
export async function cutMark(
  tx: Tx,
  id: number,
  parts: readonly {
    readonly from: string;
    readonly to: string | null;
    readonly liftedBy: string | null;
  }[],
): Promise<void> {
  await tx.query(
    `INSERT INTO affected_marks
       (read_id, table_id, target, reason, since_op, valid_from, valid_to, lifted_by, actor, read_at)
     SELECT m.read_id, m.table_id, m.target, m.reason, m.since_op, x.f, x.u, x.l, m.actor, m.read_at
     FROM affected_marks m, unnest($2::text[], $3::text[], $4::text[]) AS x(f, u, l)
     WHERE m.id = $1`,
    [id, parts.map((x) => x.from), parts.map((x) => x.to), parts.map((x) => x.liftedBy)] as never,
  );
  await deleteMarks(tx, [id]);
}

/** A connection's marks on a table, by target (`null`: table-level, on every row). */
export type MarksOn = ReadonlyMap<
  string | null,
  readonly {
    readonly reason: AffectedReason;
    readonly from: string | null;
    readonly to: string | null;
  }[]
>;

/**
 * The marks in effect a connection has on the given rows of a table, and its table-level ones (not
 * those set aside). One statement.
 */
export async function marksOn(
  tx: ReadTx,
  actor: string,
  table: string,
  ids: readonly string[],
): Promise<MarksOn> {
  const out = new Map<
    string | null,
    { reason: AffectedReason; from: string | null; to: string | null }[]
  >();
  if (ids.length === 0) return out;
  const r = await tx.query<{
    target: string | null;
    reason: AffectedReason;
    valid_from: string | null;
    valid_to: string | null;
  }>(
    // A read's marks by its connection instance, a table-level one by its own; none set aside.
    `SELECT m.target, m.reason, m.valid_from, m.valid_to
     FROM affected_marks m LEFT JOIN read_log l ON l.read_id = m.read_id
     WHERE m.table_id = $2 AND m.lifted_by IS NULL
       AND ((m.target = ANY($3) AND l.actor = $1) OR (m.target IS NULL AND m.actor = $1))`,
    [actor, table, [...new Set(ids)]] as never,
  );
  for (const x of r.rows) {
    const list = out.get(x.target) ?? [];
    out.set(x.target, list);
    list.push({ reason: x.reason, from: x.valid_from, to: x.valid_to });
  }
  return out;
}

/**
 * The targets of a table a connection has marks in effect on (not those set aside), and whether it
 * has a table-level one there, which stands for every row: for a read of the whole table. One
 * statement.
 */
export async function markedTargets(
  tx: ReadTx,
  actor: string,
  table: string,
): Promise<{ readonly targets: readonly string[]; readonly whole: boolean }> {
  const r = await tx.query<{ target: string | null }>(
    // As `marksOn`: a read's marks by its connection instance, a table-level one by its own.
    `SELECT m.target
     FROM affected_marks m LEFT JOIN read_log l ON l.read_id = m.read_id
     WHERE m.table_id = $2 AND m.lifted_by IS NULL
       AND ((m.target IS NOT NULL AND l.actor = $1) OR (m.target IS NULL AND m.actor = $1))
     GROUP BY m.target`,
    [actor, table] as never,
  );
  const targets = r.rows.flatMap((x) => (x.target === null ? [] : [x.target]));
  return { targets, whole: targets.length < r.rows.length };
}

/**
 * The reason a row shows (04-contract §7 `possibly_affected`): of the marks on its target and the
 * table-level ones, on a state table those whose stretch meets the segment `[from, to)`, the first
 * by `REASON_ORDER`; undefined for none.
 */
export function shownReason(
  marks: MarksOn,
  id: string,
  segment?: { readonly from: string; readonly to: string | null },
): AffectedReason | undefined {
  const meets = (m: { from: string | null; to: string | null }) =>
    segment === undefined ||
    m.from === null ||
    ((m.to === null || m.to > segment.from) && (segment.to === null || m.from < segment.to));
  return firstReason(
    [...(marks.get(id) ?? []), ...(marks.get(null) ?? [])].filter(meets).map((m) => m.reason),
  );
}
