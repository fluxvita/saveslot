// How the log's content blocks are read while deletions are in their grace period (09 §5.9: a
// block a pending deletion lists is read no more from the confirmation on). One definition, used
// by `readEvents`, by every direct reader of `log_content` and by the export's placeholders, so they
// never differ.

import type { CompiledBaseTable } from "@fluxvita/saveslot-contract-core";
import { column, physical } from "./layout.ts";
import type { ReadTx } from "./ports.ts";
import { givesItemsAgain, rowNamedBy } from "./restating.ts";

/**
 * SQL for the earliest `deletion.confirmed` (its `seq`) pending over block (`<a>.seq`, `<a>.path`):
 * one listing it, not yet executed or cancelled; or the whole-slot deletion that froze the slot of
 * its event, for an event of an operation up to the confirming one (09 §3.3, §5.9: its position is
 * the slot's events up to `upto`, the confirming operation's last; a later operation of the slot,
 * as the cancellation, is not in it); NULL when
 * none is. `a` is the alias of a row of `log_content`. Its metadata blocks are pending too here: a
 * caller that must read them takes them through `readMetaBlocks` (../log/log.ts), which returns
 * metadata only. The frozen slots are looked at only when some slot is frozen: the subquery
 * without a reference to the row is computed once per statement.
 */
export const pendingBy = (a: string): string =>
  `LEAST((SELECT min(p.deletion_seq) FROM pending_blocks p WHERE p.seq = ${a}.seq AND p.path = ${a}.path),
     CASE WHEN (SELECT EXISTS (SELECT 1 FROM slots WHERE frozen_by IS NOT NULL)) THEN
       (SELECT d.confirmed_seq FROM log_events fe JOIN slots fs ON fs.id = fe.slot
          JOIN deletions d ON d.id = fs.frozen_by
          WHERE fe.seq = ${a}.seq AND fe.op <= d.confirmed_seq) END)`;

/**
 * The `log_content` table as everything but its few allowed readers reads it. Use it in SQL where
 * `log_content` would go (`FROM ${READABLE_CONTENT} c`); it has the columns `seq`, `path`, `body`,
 * `removed_by`, `pending_by`, `held` and `placeholder_of`:
 * - `body` is NULL for a pending block, as for a removed one or a placeholder;
 * - `pending_by` is `pendingBy` of the block;
 * - `held` is whether the store still holds a body (pending or present);
 * - `placeholder_of`, set in an import only, is the deletion the file left the block out for.
 * Reading `log_content` itself is allowed only where the gate test (`content-readers.test.ts`) lists
 * the file.
 */
export const READABLE_CONTENT = `(SELECT rc.seq, rc.path, rc.removed_by, pb.deletion AS pending_by,
     CASE WHEN pb.deletion IS NULL THEN rc.body END AS body, (rc.body IS NOT NULL) AS held, rc.placeholder_of
   FROM log_content rc LEFT JOIN LATERAL (SELECT ${pendingBy("rc")} AS deletion) pb ON TRUE)`;

/**
 * The events an SQL array of event numbers lists (`seqs`, e.g. `$1`), each once, as rows `s.seq`.
 */
const inner = (where: string | undefined): string => (where === undefined ? "" : ` AND (${where})`);

const eachSeq = (seqs: string): string =>
  `(SELECT DISTINCT u.seq FROM unnest(CAST(${seqs} AS bigint[])) AS u(seq)) s`;

/**
 * `READABLE_CONTENT` limited to the blocks of the events `seqs` lists (an SQL array of event
 * numbers, e.g. `$1`): use it where `${READABLE_CONTENT} c … WHERE seq = ANY($1)` would go, with
 * the same columns. Each event's blocks are looked up by `log_content`'s primary key `(seq, path)`, one
 * event at a time, so the plan does not turn on the planner's estimate of how many blocks an event
 * has. `log_content` is analyzed from a small sample (store-pglite `CONTENT_STATISTICS_TARGET`), which
 * underestimates its number of distinct `seq` values by orders of magnitude on a large store: with
 * `seq = ANY` of a few thousand events, the planner expected millions of rows and scanned the whole
 * of `log_content` (37.8 s for one write's receipt, on 30 million blocks). `OFFSET 0` keeps the lateral
 * subquery from being pulled up into a join, which the planner could then hash on that estimate.
 *
 * `where`, an SQL condition on the block as `x` (its path, say), is applied inside the lookup: a
 * condition outside does not reach past `OFFSET 0`, so every block of each event would be read
 * before it is filtered.
 */
export const readableContentOf = (seqs: string, where?: string): string =>
  `(SELECT b.* FROM ${eachSeq(seqs)} CROSS JOIN LATERAL
     (SELECT x.* FROM ${READABLE_CONTENT} x WHERE x.seq = s.seq${inner(where)} OFFSET 0) b)`;

/**
 * As `readableContentOf`, of `log_content` itself (with its columns): blocks a pending deletion lists are read like any other. A direct read of
 * `log_content`, each use counted as one by content-readers.test.ts.
 */
export const rawContentOf = (seqs: string, where?: string): string =>
  `(SELECT b.* FROM ${eachSeq(seqs)} CROSS JOIN LATERAL
     (SELECT x.* FROM log_content x WHERE x.seq = s.seq${inner(where)} OFFSET 0) b)`;

/**
 * SQL for the task of the operation whose head event is `seq` (an SQL expression): its `task`
 * block as readable, NULL when it has none or when that block is not readable. `task` is a data
 * block (09 §5.1), listed by a deletion with the operation's blocks (§5.9).
 */
export const taskOfOperation = (seq: string): string =>
  `(SELECT k.body::jsonb #>> '{}' FROM ${READABLE_CONTENT} k WHERE k.seq = ${seq} AND k.path = 'task' AND k.body IS NOT NULL)`;

/**
 * SQL: the task of the operation whose head event is `seq` is known — it has no `task` block, or
 * that block is readable. One that a pending deletion lists (or a deletion cleared) is of no known
 * task: neither the caller's nor another, and never quoted.
 */
export const taskKnown = (seq: string): string =>
  `NOT EXISTS (SELECT 1 FROM ${READABLE_CONTENT} k WHERE k.seq = ${seq} AND k.path = 'task' AND k.body IS NULL)`;

/**
 * SQL: the operation that cancelled the deletion deletion event `e` (an alias of `events`) confirms,
 * NULL when `e` is no confirmation or its deletion was not cancelled. A confirmation's restatements
 * no longer count from that operation on (03-deletion, undo step 6: a block a cancelled deletion
 * gave is not counted afterwards; «Version table»); a cancellation's own restatements always count. The
 * deletion is found by its confirmation among the cancelled ones, its cancellation by the events'
 * type and the `target` block's primary key: metadata, read off the content table itself.
 */
export const cancellationOf = (e: string): string =>
  `(CASE WHEN ${e}.type = 'deletion.confirmed' THEN (
     SELECT min(ce.op) FROM deletions cd
     JOIN log_events ce ON ce.type = 'deletion.cancelled'
     JOIN log_content ct ON ct.seq = ce.seq AND ct.path = 'target'
     WHERE cd.state = 'cancelled' AND cd.confirmed_seq = ${e}.seq
       AND ct.body::jsonb ->> 'deletion' = cd.id) END)`;

/**
 * SQL: whether deletion event `e`'s restatements no longer count at operation `at` (an SQL
 * expression): its deletion was cancelled at or before it (`cancellationOf`). A cell recorded then
 * is given by the latest earlier restatement that counts, or the item's own block.
 */
export const cancelledBy = (e: string, at: string): string =>
  `COALESCE(${cancellationOf(e)} <= ${at}, FALSE)`;

/**
 * SQL: a one-row subquery `(gseq, gpath)` naming the block that gave the version-table cell `v`
 * its value (its "giver", as `cellWithheld` says): the latest restatement of the cell's item up to
 * the cell that counts (`cancelledBy`), else the item's own `fields/<f>/<k>`. Only for a cell with `src_event` and `src_field`.
 */
export const giverOf = (v: string): string => `(
       SELECT COALESCE(r.seq, ${v}.src_event) AS gseq,
         COALESCE(r.path, 'fields/' || ${v}.src_field || '/' || ${v}.src_k) AS gpath
       FROM (SELECT 1) AS one LEFT JOIN LATERAL (
         -- The restatement giving the cell, read off the content table itself, for its identity
         -- (event, field, k), never its value: it may be the very block a later deletion lists,
         -- which READABLE_CONTENT reads as empty and could not then be told apart.
         SELECT rc.seq, rc.path FROM log_content rc JOIN log_events re ON re.seq = rc.seq
         WHERE ${givesItemsAgain("re")} AND rc.seq <= ${v}.rec_from
           AND rc.path LIKE 'restated/%' AND rc.body IS NOT NULL
           AND (rc.body::jsonb ->> 'event')::bigint = ${v}.src_event
           AND rc.body::jsonb ->> 'field' = ${v}.src_field
           AND (rc.body::jsonb ->> 'k')::int = ${v}.src_k
           AND NOT ${cancelledBy("re", `${v}.rec_from`)}
         ORDER BY rc.seq DESC LIMIT 1
       ) AS r ON TRUE
     )`;

/**
 * SQL: the block that gave the version-table cell `v` (an alias) its value, as `<seq>/<path>`
 * (`giverOf`); NULL for a cell no contribution gave (a schema constant, no value, existence), and
 * for every cell when `withholding` is false. Its identity only, never its value: one block holds
 * one value, so two cells with the same giver hold the same value. But for a cell an older version
 * got wrong: a `values.resettled` listing the row and the field (09 §5.14) opens a cell the same
 * block gives and that holds another value. `#<seq>` after the block names the latest such event
 * up to the cell, so that the cells before it and from it on are never taken for one value.
 */
export const cellGiver = (v: string, withholding: boolean): string =>
  !withholding
    ? "NULL"
    : `(CASE WHEN ${v}.src_event IS NULL OR ${v}.src_field IS NULL THEN NULL ELSE (
     SELECT g.gseq::text || '/' || g.gpath || COALESCE('#' || (
       SELECT max(se.seq) FROM log_events se JOIN log_content sc ON sc.seq = se.seq
       WHERE se.type = 'values.resettled' AND se.seq <= ${v}.rec_from AND sc.path LIKE 'rows/%'
         AND ${rowNamedBy("sc")} = ${v}.row_id
         AND sc.body::jsonb -> 'fields' ? ${v}.field_id)::text, '')
     FROM ${giverOf(v)} AS g) END)`;

/**
 * SQL: the version-table cell `v` (an alias) holds a value a deletion removed (03-data-model/
 * 03-deletion «What it looks like after the deletion is a new version», «Version table»). Its value was given by one block, its
 * "giver": the latest `restated/<k>` naming the cell's item (`src_event`, `src_field`, `src_k`) on
 * a `deletion.confirmed`, `deletion.cancelled` or `values.resettled` up to the cell's operation (`rec_from`) — a
 * restatement keeps the item's `k`, 09 §5.9 — leaving out a confirmation whose deletion was
 * cancelled by then (`cancelledBy`), or, when none, the item's own `fields/<f>/<k>` on
 * `src_event`. The cell is withheld when its giver is listed by a deletion still pending that was
 * confirmed after the cell was recorded. A cell recorded at a deletion or after holds the state
 * after it and is not withheld for it; a cancelled deletion lists nothing any more. A cell no
 * contribution gave (a schema constant, no value, existence) is never withheld. Where a cell is
 * withheld, its value is not read and the read marks `partially_deleted`. One giver a cell: a
 * value another contribution corroborated is withheld all the same (08-open-questions).
 *
 * Carried out: a cleared giver is withheld too, where it can still be found. A cleared
 * restatement cannot: it is found by what its body names, and a cleared block has no body, so the
 * cell falls back to the item's own block. This holds for deletions still pending only; after
 * execution is left to the change that applies it, which clears what the version tables derived
 * from those blocks as well (09 §5.9; 08-open-questions).
 *
 * `at`: the operation the cells are read as of (an SQL expression), for a reader that takes those in
 * effect there. A deletion up to it closed every cell whose value it removed, so one in effect after
 * it keeps its value, though its giver is listed: a write-back's block is, for an end of its
 * interval alone. Without it a cell goes by its own operation. That it is still open says nothing: a
 * table a switch has replaced is written no more, and its cells stay open with deleted values.
 *
 * `withholding`: whether this tenant has any confirmed deletion (`withholdingIn`). Without one no
 * block is pending or cleared, and the test is not made at all: `FALSE`.
 */
export const cellWithheld = (
  v: string,
  withholding: boolean,
  t: CompiledBaseTable,
  at = `${v}.rec_from`,
): string =>
  !withholding
    ? "FALSE"
    : `((${v}.src_event IS NOT NULL AND ${v}.src_field IS NOT NULL AND EXISTS (
     SELECT 1 FROM ${giverOf(v)} AS g
     -- The latest deletion listing the giver, by the primary key's prefix, compared outside: a
     -- condition on the cell inside would have the planner hash the whole table again for each
     -- cell. "Later than the cell" (not "at or later") and "any deletion listing it" (not only
     -- the earliest) are as 09 §5.9 says, but untested: no history its rules allow has been found
     -- that tells either from the other reading, so no case here can fail on them.
     WHERE (SELECT max(p.deletion_seq) FROM pending_blocks p
            WHERE p.seq = g.gseq AND p.path = g.gpath) > ${at}
        OR EXISTS (SELECT 1 FROM log_content c
                   WHERE c.seq = g.gseq AND c.path = g.gpath AND c.removed_by IS NOT NULL
                     AND ${at} < COALESCE(
                       (SELECT (t.body::jsonb ->> 'confirmed_event')::bigint FROM ${READABLE_CONTENT} t
                        WHERE t.seq = c.removed_by AND t.path = 'target'), c.removed_by))))${t.time.type === "state" ? ` OR ${revokedNoValue(v, t, at)}` : ""})`;

/**
 * SQL: whether existence item `x` (an alias of `log_content`: an `existence/<k>` or a restatement of
 * one) brings the row back; else it revokes. The item says it, not its event: a revert's
 * intent is its caller's, or that of what it takes back (09-event-format §6.2).
 */
const restores = (x: string): string =>
  `COALESCE((${x}.body::jsonb ->> 'restored')::boolean, FALSE)`;

/**
 * SQL, a state table's only: whether field cell `v` (an alias of `t`'s version table) is a stretch
 * of no value a revoke caused that a deletion still pending took away (03-data-model/03-deletion
 * «There are two kinds of revoke», «Version table»): a cell no contribution gave, over part of the
 * interval of a revoke on its row, a request's or one written back, recorded at or before
 * it, in effect then (its `existence/<k>` applied, and so the latest restatement of it that
 * counts up to the cell), whose interval parameter
 * (`ops/<i>/valid`) or `span/existence/<k>` is listed by a deletion confirmed after `at`
 * (`cellWithheld`), and
 * where, just before the revoke, a cell of the field with a value was in effect over that part (the
 * revoke took a value away there). The whole cell is withheld when its part inside the interval is
 * one: a cell running past the interval withholds more than the revoke took (08-open-questions ①).
 * Only identities, intervals and whether a value is there are read, never a value.
 */
const revokedNoValue = (v: string, t: CompiledBaseTable, at: string): string => {
  const valued = t.fields.map((f) => `WHEN '${f.id}' THEN pv.${column(f)} IS NOT NULL`).join(" ");
  return `(${v}.src_event IS NULL AND ${v}.field_id <> 'existence' AND ${v}.revoked IS NOT TRUE AND EXISTS (
     SELECT 1 FROM log_events rv
     JOIN log_content rt ON rt.seq = rv.seq AND rt.path = 'target' AND rt.body IS NOT NULL
     JOIN log_content rx ON rx.seq = rv.seq AND rx.path ~ '^existence/[0-9]+$'
       AND rx.body IS NOT NULL AND rx.body::jsonb ->> 'status' = 'applied'
     JOIN log_content rs ON rs.seq = rv.seq AND rs.path = 'span/' || rx.path
       AND rs.body IS NOT NULL AND rs.body::jsonb ? 'valid'
     CROSS JOIN LATERAL (SELECT
       GREATEST(${v}.valid_from::timestamptz, (rs.body::jsonb -> 'valid' ->> 'from')::timestamptz) AS lo,
       LEAST(COALESCE(${v}.valid_to::timestamptz, 'infinity'),
             COALESCE((rs.body::jsonb -> 'valid' ->> 'to')::timestamptz, 'infinity')) AS hi) iv
     WHERE rv.type = 'write.base' AND rv.target_row = ${v}.row_id AND rv.op <= ${v}.rec_from
       AND iv.lo < iv.hi
       AND COALESCE((
         SELECT rc.body::jsonb ->> 'status' = 'applied' AND NOT ${restores("rc")} FROM log_events re
         JOIN log_content rc ON rc.seq = re.seq AND rc.path LIKE 'restated/%' AND rc.body IS NOT NULL
           AND rc.body::jsonb ? 'existence'
           AND (rc.body::jsonb ->> 'event')::bigint = rv.seq
           AND rc.body::jsonb ->> 'existence' = split_part(rx.path, '/', 2)
         WHERE re.type IN ('deletion.confirmed', 'deletion.cancelled') AND re.op <= ${v}.rec_from
           AND NOT ${cancelledBy("re", `${v}.rec_from`)}
         ORDER BY re.seq DESC LIMIT 1), NOT ${restores("rx")})
       AND ((SELECT max(p.deletion_seq) FROM pending_blocks p
             WHERE p.seq = rv.op AND p.path = 'ops/' || (rt.body::jsonb ->> 'op_index') || '/valid')
              > ${at}
            OR (SELECT max(p.deletion_seq) FROM pending_blocks p
                WHERE p.seq = rs.seq AND p.path = rs.path) > ${at})
       AND EXISTS (
         SELECT 1 FROM ${physical(t).versions} pv
         WHERE pv.row_id = ${v}.row_id AND pv.field_id = ${v}.field_id
           AND pv.rec_from < rv.op AND (pv.rec_to IS NULL OR pv.rec_to >= rv.op)
           AND pv.valid_from::timestamptz < iv.hi
           AND COALESCE(pv.valid_to::timestamptz, 'infinity') > iv.lo
           AND CASE pv.field_id ${valued} ELSE FALSE END)))`;
};

/**
 * SQL, a state table's: whether the revoke of version-table cell `v` (an alias) is one a deletion
 * still pending, confirmed after the cell, took away: it lists the interval parameter of its request
 * (`ops/<i>/valid`) or the block recording its item's interval (`span/existence/<k>`; one written
 * back, by a resolution or a revert, has only that), as a revoke with an interval is content
 * (03-data-model/03-deletion «There are two kinds of revoke»). NULL for a cell that is no revoke's,
 * and when `withholding` is false.
 */
export const revokeTaken = (v: string, withholding: boolean): string =>
  !withholding
    ? "NULL::boolean"
    : `(CASE WHEN ${v}.field_id = 'existence' AND ${v}.revoked IS TRUE THEN COALESCE((
       SELECT max(p.deletion_seq) > ${v}.rec_from FROM log_events ev
       JOIN log_content tg ON tg.seq = ev.seq AND tg.path = 'target'
       JOIN pending_blocks p
         ON (p.seq = ev.op AND p.path = 'ops/' || (tg.body::jsonb ->> 'op_index') || '/valid')
         OR (p.seq = ev.seq AND p.path = 'span/existence/' || ${v}.src_k)
       WHERE ev.seq = ${v}.src_event), FALSE) END)`;

/**
 * Whether `cellWithheld` has anything to find in this tenant: a deletion was ever confirmed. A
 * block is pending or cleared only after one; every store without a deletion skips the test.
 */
export async function withholdingIn(tx: ReadTx): Promise<boolean> {
  const r = await tx.query<{ any: boolean }>(
    "SELECT EXISTS (SELECT 1 FROM log_events WHERE type = 'deletion.confirmed') AS any",
  );
  return r.rows[0]?.any === true;
}

/**
 * SQL for whether a pending deletion touches row `row` of table `table` (SQL expressions both): it
 * lists a block of an event that wrote the row. Every write a deletion takes something from is one.
 */
export const touchedByPending = (table: string, row: string): string =>
  `EXISTS (SELECT 1 FROM log_events te JOIN pending_blocks tp ON tp.seq = te.seq
     WHERE te.target_table = ${table} AND te.target_row = ${row})`;

/** `withholdingIn`, and whether a pending deletion touches row `row` of table `table`. */
export async function withholdingOn(
  tx: ReadTx,
  table: string,
  row: string,
): Promise<{ readonly any: boolean; readonly touched: boolean }> {
  const r = await tx.query<{ any: boolean; touched: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM log_events WHERE type = 'deletion.confirmed') AS any,
       ${touchedByPending("$1", "$2")} AS touched`,
    [table, row],
  );
  return { any: r.rows[0]?.any === true, touched: r.rows[0]?.touched === true };
}
