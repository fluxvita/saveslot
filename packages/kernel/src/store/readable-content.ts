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
 * `removed_by`, `pending_by` and `held`:
 * - `body` is NULL for a pending block, as for a removed one or a placeholder;
 * - `pending_by` is `pendingBy` of the block;
 * - `held` is whether the store still holds a body (pending or present).
 * Reading `log_content` itself is allowed only where the gate test (`content-readers.test.ts`) lists
 * the file.
 */
export const READABLE_CONTENT = `(SELECT rc.seq, rc.path, rc.removed_by, pb.deletion AS pending_by,
     CASE WHEN pb.deletion IS NULL THEN rc.body END AS body, (rc.body IS NOT NULL) AS held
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
const giverOf = (v: string): string => `(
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
 * `withholding`: whether this tenant has any confirmed deletion (`withholdingIn`). Without one no
 * block is pending or cleared, and the test is not made at all: `FALSE`.
 */
export const cellWithheld = (v: string, withholding: boolean, t: CompiledBaseTable): string =>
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
            WHERE p.seq = g.gseq AND p.path = g.gpath) > ${v}.rec_from
        OR EXISTS (SELECT 1 FROM log_content c
                   WHERE c.seq = g.gseq AND c.path = g.gpath AND c.removed_by IS NOT NULL
                     AND ${v}.rec_from < COALESCE(
                       (SELECT (t.body::jsonb ->> 'confirmed_event')::bigint FROM ${READABLE_CONTENT} t
                        WHERE t.seq = c.removed_by AND t.path = 'target'), c.removed_by))))${t.time.type === "state" ? ` OR ${revokedNoValue(v, t)}` : ""})`;

/**
 * SQL: whether existence item `x` (an alias of `log_content`: an `existence/<k>` or a restatement of
 * one) brings the row back; else it revokes. The item says it, not its event: a write-back carries
 * the intent of what it takes back, and one event may hold both kinds (09-event-format §5.7).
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
 * (`ops/<i>/valid`) or `span/existence/<k>` is listed by a deletion confirmed after the cell, and
 * where, just before the revoke, a cell of the field with a value was in effect over that part (the
 * revoke took a value away there). The whole cell is withheld when its part inside the interval is
 * one: a cell running past the interval withholds more than the revoke took (08-open-questions ①).
 * Only identities, intervals and whether a value is there are read, never a value.
 */
const revokedNoValue = (v: string, t: CompiledBaseTable): string => {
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
              > ${v}.rec_from
            OR (SELECT max(p.deletion_seq) FROM pending_blocks p
                WHERE p.seq = rs.seq AND p.path = rs.path) > ${v}.rec_from)
       AND EXISTS (
         SELECT 1 FROM ${physical(t).versions} pv
         WHERE pv.row_id = ${v}.row_id AND pv.field_id = ${v}.field_id
           AND pv.rec_from < rv.op AND (pv.rec_to IS NULL OR pv.rec_to >= rv.op)
           AND pv.valid_from::timestamptz < iv.hi
           AND COALESCE(pv.valid_to::timestamptz, 'infinity') > iv.lo
           AND CASE pv.field_id ${valued} ELSE FALSE END)))`;
};

/**
 * SQL: where the ends of version-table cell `v` (an alias) came from, as a JSON object, for telling
 * whether an end a deletion removed is given (03-data-model/03-deletion «Version table», the decision on
 * interval ends): the interval of the block that gave the cell (the latest restatement of its item
 * up to the cell that counts, as in `cellWithheld`, else the item's `span/<f>/<k>`; `span/existence/<k>` for a
 * revoke), `{"from", "to"}` with `to` absent when open; the modes the write head recorded for its
 * two ends (`ops/<i>/valid`: `given`, `now`, `open`, `next_change`, `corrected_span`; none for an
 * item no head gave an interval: a write-back, a backfill); `spanned`, whether that block exists
 * (not for a revoke of the whole entity, whose interval is the existence it revoked); and two marks:
 * - `taken`: the item's contribution a deletion still pending, confirmed after the cell, took away
 *   (its `fields/<f>/<k>` listed; a revoke's interval parameter `ops/<i>/valid` listed);
 * - `listed`: the block giving the interval listed by such a deletion.
 * Only the identity and the interval of these blocks are read, never a value. A cell no
 * contribution gave that a deletion's confirmation or cancellation recorded (from its `results`)
 * has `own` (its ends are the cell's own bounds, resolved, not stated) and `listed`, any block of
 * that event's results for its row and target, or for the row's existence, listed by a deletion
 * still pending confirmed after the cell (more withheld rather than any given); and `own_from` and
 * `own_to`, whether one of those blocks has the cell's bound itself, without which a kept one does
 * not give the day. It is found by the operation that recorded the cell (`rec_from`), which is a
 * deletion's confirmation as well for every later cell of the row once that deletion is carried
 * out: the bounds of such a cell may come from a write its results do not name. A cell of this kind
 * recorded again by a later operation has no `own`: by a write (what is left of it after a cut),
 * which this version does not reach, as a deletion or cancellation on a row written after an
 * earlier deletion is refused (`ops_after_deletion`), to be revisited when that is allowed; and by
 * a `values.resettled`, which it does reach, that event being no write. Such a cell has no vote on
 * a day (../read/ends.ts), which is left to the cells of the row that have one. NULL for any other
 * cell no contribution gave, and for every cell when `withholding` is false (no deletion was ever
 * confirmed: nothing is withheld).
 */
export const cellEnds = (v: string, withholding: boolean): string =>
  !withholding
    ? "NULL"
    : `(CASE WHEN ${v}.src_event IS NULL THEN (
     -- A cell no contribution gave, recorded by a deletion's confirmation or cancellation: its
     -- ends are where that event's results for this row and target put them, resolved, not
     -- stated ("own": the cell's own bounds), listed when a block of those results is.
     SELECT jsonb_build_object('own', TRUE, 'taken', FALSE, 'spanned', TRUE,
         'listed', bool_or(COALESCE((SELECT max(p.deletion_seq) FROM pending_blocks p
                   WHERE p.seq = rb.seq AND p.path = rb.path) > ${v}.rec_from, FALSE)),
         -- Whether one of those blocks has the cell's bound itself: a deletion carried out records
         -- the row's later cells again at its confirmation, so one found here may be cut by a
         -- write its results do not name. An open end is no day.
         'own_from', bool_or(iv.lo = ${v}.valid_from::timestamptz),
         'own_to', ${v}.valid_to IS NULL OR bool_or(iv.hi = ${v}.valid_to::timestamptz))
     FROM log_events de
     JOIN log_content rt ON rt.seq = de.seq AND rt.path LIKE 'results/%/target'
       AND ${v}.row_id IN (rt.body::jsonb ->> 'entity', rt.body::jsonb ->> 'row')
     -- A field's cell goes with existence's block as well: a stretch with no value may have no
     -- block of the field's own and starts or ends where the row does.
     JOIN log_content rb ON rb.seq = de.seq AND (rb.path = left(rt.path, -length('target')) || 'existence'
       OR rb.path LIKE left(rt.path, -length('target')) || 'fields/' || ${v}.field_id || '/%')
     -- Its days: a field's interval; where the row does not exist, existence's gaps (each ends
     -- where the row starts, and starts where it ends).
     LEFT JOIN LATERAL (
       SELECT (rb.body::jsonb -> 'valid' ->> 'from')::timestamptz AS lo,
         (rb.body::jsonb -> 'valid' ->> 'to')::timestamptz AS hi
       WHERE rb.body::jsonb ? 'valid'
       UNION ALL
       SELECT (g ->> 'to')::timestamptz, (g ->> 'from')::timestamptz
       FROM jsonb_array_elements(COALESCE(rb.body::jsonb -> 'gaps', '[]'::jsonb)) AS g
     ) AS iv ON TRUE
     WHERE de.op = ${v}.rec_from AND de.type IN ('deletion.confirmed', 'deletion.cancelled')
     HAVING count(*) > 0
   ) WHEN ${v}.src_field IS NULL THEN NULL ELSE (
     SELECT jsonb_build_object(
         'from', gb.body::jsonb -> COALESCE(CASE WHEN gb.body::jsonb ? 'valid' THEN 'valid' END, 'seen_valid') ->> 'from',
         'to', gb.body::jsonb -> COALESCE(CASE WHEN gb.body::jsonb ? 'valid' THEN 'valid' END, 'seen_valid') ->> 'to',
         'from_mode', hv.body::jsonb -> 'from' ->> 'mode',
         'to_mode', hv.body::jsonb -> 'to' ->> 'mode',
         'spanned', gb.seq IS NOT NULL,
         'taken', COALESCE((SELECT max(p.deletion_seq) FROM pending_blocks p
                   WHERE p.seq = CASE WHEN ${v}.src_field = 'existence' THEN ev.op ELSE ${v}.src_event END
                     AND p.path = CASE WHEN ${v}.src_field = 'existence'
                       THEN 'ops/' || (tg.body::jsonb ->> 'op_index') || '/valid'
                       ELSE 'fields/' || ${v}.src_field || '/' || ${v}.src_k END) > ${v}.rec_from, FALSE),
         'listed', COALESCE((SELECT max(p.deletion_seq) FROM pending_blocks p
                   WHERE p.seq = g.gseq AND p.path = g.gpath) > ${v}.rec_from, FALSE))
     FROM (
       SELECT COALESCE(r.seq, ${v}.src_event) AS gseq,
         COALESCE(r.path, 'span/' || ${v}.src_field || '/' || ${v}.src_k) AS gpath
       FROM (SELECT 1) AS one LEFT JOIN LATERAL (
         -- The restatement giving the cell, as cellWithheld finds it: by its identity.
         SELECT rc.seq, rc.path FROM log_content rc JOIN log_events re ON re.seq = rc.seq
         WHERE ${givesItemsAgain("re")} AND rc.seq <= ${v}.rec_from
           AND rc.path LIKE 'restated/%' AND rc.body IS NOT NULL
           AND (rc.body::jsonb ->> 'event')::bigint = ${v}.src_event
           AND rc.body::jsonb ->> 'field' = ${v}.src_field
           AND (rc.body::jsonb ->> 'k')::int = ${v}.src_k
           AND NOT ${cancelledBy("re", `${v}.rec_from`)}
         ORDER BY rc.seq DESC LIMIT 1
       ) AS r ON TRUE
     ) AS g
     -- Its interval, off the content table itself: the block may be one a deletion lists.
     LEFT JOIN log_content gb ON gb.seq = g.gseq AND gb.path = g.gpath
     JOIN log_events ev ON ev.seq = ${v}.src_event
     LEFT JOIN log_content tg ON tg.seq = ${v}.src_event AND tg.path = 'target'
     -- The modes the head recorded, off the content table: a deletion may list it as well.
     LEFT JOIN log_content hv ON hv.seq = ev.op
       AND hv.path = 'ops/' || (tg.body::jsonb ->> 'op_index') || '/valid'
   ) END)`;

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

/**
 * The givings of one item in effect by record time, in order: each from its operation until the
 * next one in effect. A giving on a confirmation whose deletion was cancelled (`cancel_op`) stops
 * counting at the cancellation, and the latest earlier one in effect then resumes (`cancelledBy`).
 */
function inEffect<G extends { readonly op: unknown; readonly cancel_op: unknown }>(
  givings: readonly G[],
): { readonly g: G; readonly from: number; to: number | null }[] {
  const at = [
    ...new Set(
      givings.flatMap((g) => [Number(g.op), ...(g.cancel_op == null ? [] : [Number(g.cancel_op)])]),
    ),
  ].sort((a, b) => a - b);
  const pick = (t: number): G | undefined => {
    let best: G | undefined;
    for (const g of givings) {
      if (Number(g.op) > t) continue;
      if (g.cancel_op != null && Number(g.cancel_op) <= t) continue;
      if (best === undefined || Number(g.op) >= Number(best.op)) best = g;
    }
    return best;
  };
  const out: { g: G; from: number; to: number | null }[] = [];
  let current: G | undefined;
  for (const t of at) {
    const g = pick(t);
    if (g === current) continue;
    const last = out[out.length - 1];
    if (last !== undefined && last.to === null) last.to = t;
    current = g;
    if (g !== undefined) out.push({ g, from: t, to: null });
  }
  return out;
}

/**
 * An item that gives a row's existence a stretch without a cell of its own, as read by record time:
 * existence a write-back restored (`existence/<k>` with `restored`; 09 §5.9). `settle` gives it no
 * cell (only the revoke is registered as reverted over its interval), so an end it cuts in a revoke
 * cell has no cell to vote for it (03-deletion «Version table»: a write-back's interval is a resolved end,
 * withheld when the interval block recording it is listed). `ends.listed`: that block is listed by
 * a deletion still pending confirmed after the giving was recorded.
 */
export interface UncelledItem {
  readonly row_id: string;
  readonly field_id: "existence";
  readonly vf: string | null;
  readonly vt: string | null;
  readonly revoked: false;
  readonly rec_from: number;
  readonly rec_to: number | null;
  /** The revoke's own `write.base` event (`revokeItems` only). */
  readonly src_event?: number;
  readonly ends: {
    readonly from?: string | null;
    readonly to?: string | null;
    readonly from_mode?: string | null;
    readonly to_mode?: string | null;
    readonly taken: boolean;
    readonly spanned: true;
    /** Existence a write-back restored (`restoredExistence`). */
    readonly restored?: true;
    /** A field item in effect that has no cell where it lies under a revoke (`underItems`). */
    readonly under?: true;
    /**
     * A revoke of an interval in effect, its own cell possibly gone where a later write restored
     * existence (`revokeItems`): it votes on its day beside the other ends there, only where it cut
     * a field's cell whose item came before it (read/ends.ts `cutVotes`); not on whether a stretch is
     * listed.
     */
    readonly cut?: true;
    readonly listed: boolean;
  };
}

/**
 * The restored-existence items of `rows` of table `table`, each giving as one record-time stretch:
 * from the item's own `span/existence/<k>` on its `write.base`, or a deletion's or cancellation's
 * restatement of it (`{"event", "existence": k}`, 09 §5.9), in operation order, each in effect
 * until the next giving of the same item; a giving not `applied` (dropped, awaiting, a candidate)
 * opens none but closes the one before. Reads the addresses, the `status` and `restored` of
 * `existence/<k>`, the interval of `span/existence/<k>` and of existence restatements, and
 * `pending_blocks`; never a value (an existence item has none).
 */
export async function restoredExistence(
  tx: ReadTx,
  table: string,
  rows: readonly string[],
  upTo: number,
): Promise<UncelledItem[]> {
  if (rows.length === 0) return [];
  const r = await tx.query<{
    row_id: string;
    event: unknown;
    k: number;
    op: unknown;
    cancel_op: unknown;
    status: string | null;
    restored: boolean;
    vf: string | null;
    vt: string | null;
    spanned: boolean;
    listed_by: unknown;
  }>(
    `WITH base AS (
       SELECT e.seq, e.op, e.target_row AS row_id FROM log_events e
       WHERE e.type = 'write.base' AND e.target_table = $1 AND e.target_row = ANY($2) AND e.op <= $3
     ), given AS (
       SELECT b.row_id, b.seq AS event, substring(x.path FROM 11)::int AS k,
              b.seq AS gseq, 'span/' || x.path AS gpath, b.op,
              x.body::jsonb ->> 'status' AS status,
              COALESCE((x.body::jsonb ->> 'restored')::boolean, FALSE) AS restored,
              sp.body::jsonb -> 'valid' AS valid, NULL::bigint AS cancel_op
       FROM base b JOIN log_content x ON x.seq = b.seq AND x.path LIKE 'existence/%' AND x.body IS NOT NULL
       LEFT JOIN log_content sp ON sp.seq = b.seq AND sp.path = 'span/' || x.path
       UNION ALL
       SELECT b.row_id, b.seq, (rc.body::jsonb ->> 'existence')::int, re.seq, rc.path, re.op,
              rc.body::jsonb ->> 'status',
              COALESCE((rc.body::jsonb ->> 'restored')::boolean, FALSE),
              rc.body::jsonb -> 'valid', ${cancellationOf("re")}
       FROM log_events re
       JOIN log_content rc ON rc.seq = re.seq AND rc.path LIKE 'restated/%' AND rc.body IS NOT NULL
       JOIN base b ON b.seq = (rc.body::jsonb ->> 'event')::bigint
       WHERE re.type IN ('deletion.confirmed', 'deletion.cancelled') AND re.op <= $3
         AND rc.body::jsonb ? 'existence'
     )
     SELECT g.row_id, g.event, g.k, g.op, g.status, g.restored, g.cancel_op,
            g.valid ->> 'from' AS vf, g.valid ->> 'to' AS vt, g.valid IS NOT NULL AS spanned,
            (SELECT max(p.deletion_seq) FROM pending_blocks p
              WHERE p.seq = g.gseq AND p.path = g.gpath) AS listed_by
     FROM given g ORDER BY g.row_id, g.event, g.k, g.op, g.gseq`,
    [table, rows, upTo] as never,
  );
  const byItem = new Map<string, (typeof r.rows)[number][]>();
  for (const x of r.rows) {
    const key = `${x.row_id} ${Number(x.event)} ${x.k}`;
    byItem.set(key, [...(byItem.get(key) ?? []), x]);
  }
  const out: UncelledItem[] = [];
  for (const givings of byItem.values()) {
    if (!givings.some((x) => x.restored)) continue;
    for (const { g: x, from: op, to } of inEffect(givings)) {
      if (x.status !== "applied" || !x.spanned) continue;
      out.push({
        row_id: x.row_id,
        field_id: "existence",
        vf: x.vf ?? null,
        vt: x.vt ?? null,
        revoked: false,
        rec_from: op,
        rec_to: to,
        ends: {
          from: x.vf ?? null,
          to: x.vt ?? null,
          taken: false,
          spanned: true,
          restored: true,
          listed: x.listed_by !== null && Number(x.listed_by) > op,
        },
      });
    }
  }
  return out;
}

/**
 * The field items of `rows` of table `table` in effect by record time, each giving as one
 * record-time stretch, as `restoredExistence` gives restored existence: from the item's own
 * `span/<field>/<k>` (the `status` of its `fields/<field>/<k>`) or a deletion's or cancellation's
 * restatement of it, in operation order; a giving `applied` or `corroborated` with an interval opens
 * one, any other closes the one before. They stand for the items that lie under a revoke with no
 * cell of their own there (apply/settle.ts: a revoke cell is given where a field item in effect lies
 * under it): an end of a revoke's cell nothing else gives is theirs (read/ends.ts `underVotes`).
 * `field_id` is `existence`, so no field's cells count them. An end the head stated (its mode, and
 * for `given` the same day) keeps its mode, judged by `taken` (`fields/<field>/<k>` listed); any
 * other is resolved, judged by `listed` (the block giving the interval listed). Reads the
 * addresses, the `status` of `fields/<field>/<k>`, the intervals of `span/<field>/<k>` and of field
 * restatements, the head's interval parameter, and `pending_blocks`; never a value.
 */
export async function underItems(
  tx: ReadTx,
  table: string,
  rows: readonly string[],
  upTo: number,
): Promise<UncelledItem[]> {
  if (rows.length === 0) return [];
  const r = await tx.query<{
    row_id: string;
    event: unknown;
    field: string;
    k: number;
    op: unknown;
    cancel_op: unknown;
    status: string | null;
    vf: string | null;
    vt: string | null;
    spanned: boolean;
    listed_by: unknown;
    taken_by: unknown;
    fm: string | null;
    fv: string | null;
    tm: string | null;
    tv: string | null;
  }>(
    `WITH base AS (
       SELECT e.seq, e.op, e.target_row AS row_id FROM log_events e
       WHERE e.type = 'write.base' AND e.target_table = $1 AND e.target_row = ANY($2) AND e.op <= $3
     ), given AS (
       SELECT b.row_id, b.seq AS event, split_part(sp.path, '/', 2) AS field,
              split_part(sp.path, '/', 3)::int AS k, b.seq AS gseq, sp.path AS gpath, b.op,
              fx.body::jsonb ->> 'status' AS status, sp.body::jsonb -> 'valid' AS valid,
              NULL::bigint AS cancel_op
       FROM base b
       JOIN log_content sp ON sp.seq = b.seq AND sp.path ~ '^span/f[0-9]+/[0-9]+$' AND sp.body IS NOT NULL
       LEFT JOIN log_content fx ON fx.seq = b.seq AND fx.path = 'fields/' || substring(sp.path FROM 6)
       UNION ALL
       SELECT b.row_id, b.seq, rc.body::jsonb ->> 'field', (rc.body::jsonb ->> 'k')::int, re.seq,
              rc.path, re.op, rc.body::jsonb ->> 'status', rc.body::jsonb -> 'valid',
              ${cancellationOf("re")}
       FROM log_events re
       JOIN log_content rc ON rc.seq = re.seq AND rc.path LIKE 'restated/%' AND rc.body IS NOT NULL
       JOIN base b ON b.seq = (rc.body::jsonb ->> 'event')::bigint
       WHERE ${givesItemsAgain("re")} AND re.op <= $3
         AND rc.body::jsonb ? 'field'
     )
     SELECT g.row_id, g.event, g.field, g.k, g.op, g.status, g.cancel_op,
            g.valid ->> 'from' AS vf, g.valid ->> 'to' AS vt, g.valid IS NOT NULL AS spanned,
            (SELECT max(p.deletion_seq) FROM pending_blocks p
              WHERE p.seq = g.gseq AND p.path = g.gpath) AS listed_by,
            (SELECT max(p.deletion_seq) FROM pending_blocks p
              WHERE p.seq = g.event AND p.path = 'fields/' || g.field || '/' || g.k) AS taken_by,
            hv.body::jsonb -> 'from' ->> 'mode' AS fm, hv.body::jsonb -> 'from' ->> 'value' AS fv,
            hv.body::jsonb -> 'to' ->> 'mode' AS tm, hv.body::jsonb -> 'to' ->> 'value' AS tv
     FROM given g
     JOIN log_events ev ON ev.seq = g.event
     LEFT JOIN log_content tg ON tg.seq = g.event AND tg.path = 'target'
     LEFT JOIN log_content hv ON hv.seq = ev.op
       AND hv.path = 'ops/' || (tg.body::jsonb ->> 'op_index') || '/valid'
     ORDER BY g.row_id, g.event, g.field, g.k, g.op, g.gseq`,
    [table, rows, upTo] as never,
  );
  const byItem = new Map<string, (typeof r.rows)[number][]>();
  for (const x of r.rows) {
    const key = `${x.row_id} ${Number(x.event)} ${x.field} ${x.k}`;
    byItem.set(key, [...(byItem.get(key) ?? []), x]);
  }
  const out: UncelledItem[] = [];
  for (const givings of byItem.values())
    for (const { g: x, from: op, to } of inEffect(givings)) {
      if ((x.status !== "applied" && x.status !== "corroborated") || !x.spanned) continue;
      const vf = x.vf ?? null;
      const vt = x.vt ?? null;
      // The head's mode for an end, only where it is the end the head stated: `given` with the same
      // day, `open` for an open end. Any other (`now`, whose day is not written here, or a piece of
      // a write cut by others) is resolved, judged by its interval block: withheld more, not less.
      const from_mode = x.fm === "given" && x.fv === vf ? x.fm : null;
      const to_mode =
        (x.tm === "open" && vt === null) || (x.tm === "given" && x.tv === vt) ? x.tm : null;
      out.push({
        row_id: x.row_id,
        field_id: "existence",
        vf,
        vt,
        revoked: false,
        rec_from: op,
        rec_to: to,
        ends: {
          from: vf,
          to: vt,
          from_mode,
          to_mode,
          taken: x.taken_by !== null && Number(x.taken_by) > op,
          spanned: true,
          under: true,
          listed: x.listed_by !== null && Number(x.listed_by) > op,
        },
      });
    }
  return out;
}

/**
 * The revokes of an interval on `rows` of table `table` in effect by record time, each giving as one
 * record-time stretch, as `restoredExistence` gives restored existence: from the revoke's own
 * `span/existence/<k>` on its `write.base` (an item that does not restore existence, `restores`: a
 * request's, its interval the caller's words; or one written back by a resolution or a revert, its
 * interval resolved, with no parameter of its own, so judged by `listed`), or a deletion's or cancellation's
 * restatement of it, in operation order (`inEffect`). Where a later write restored
 * existence over part of a revoke's gap, its cell is gone there, and a field the write did not set
 * keeps a cell no contribution gave, cut at the revoke's days: those days are the revoke's
 * (03-deletion «Version table», an end of a stretch cut by a revoke goes with that revoke's interval), so
 * it votes on them beside the other ends there (read/ends.ts `cutVotes`). Its ends: stated as the head's
 * `ops/<i>/valid` gives them, `taken` when that block (the interval parameter, the revoke's content)
 * is listed by a deletion still pending confirmed after the giving, `listed` when the interval block
 * is. Reads addresses, `status`, intervals and the head's modes; never a value.
 */
export async function revokeItems(
  tx: ReadTx,
  table: string,
  rows: readonly string[],
  upTo: number,
): Promise<UncelledItem[]> {
  if (rows.length === 0) return [];
  const r = await tx.query<{
    row_id: string;
    event: unknown;
    k: number;
    op: unknown;
    cancel_op: unknown;
    status: string | null;
    restored: boolean;
    vf: string | null;
    vt: string | null;
    spanned: boolean;
    listed_by: unknown;
    taken_by: unknown;
    fm: string | null;
    fv: string | null;
    tm: string | null;
    tv: string | null;
  }>(
    `WITH base AS (
       SELECT e.seq, e.op, e.target_row AS row_id FROM log_events e
       WHERE e.type = 'write.base' AND e.target_table = $1 AND e.target_row = ANY($2) AND e.op <= $3
     ), given AS (
       SELECT b.row_id, b.seq AS event, substring(sp.path FROM 16)::int AS k, b.seq AS gseq,
              sp.path AS gpath, b.op, x.body::jsonb ->> 'status' AS status, ${restores("x")} AS restored,
              sp.body::jsonb -> 'valid' AS valid, NULL::bigint AS cancel_op
       FROM base b
       JOIN log_content sp ON sp.seq = b.seq AND sp.path ~ '^span/existence/[0-9]+$' AND sp.body IS NOT NULL
       JOIN log_content x ON x.seq = b.seq AND x.path = substring(sp.path FROM 6) AND x.body IS NOT NULL
       UNION ALL
       SELECT b.row_id, b.seq, (rc.body::jsonb ->> 'existence')::int, re.seq, rc.path, re.op,
              rc.body::jsonb ->> 'status', ${restores("rc")}, rc.body::jsonb -> 'valid', ${cancellationOf("re")}
       FROM log_events re
       JOIN log_content rc ON rc.seq = re.seq AND rc.path LIKE 'restated/%' AND rc.body IS NOT NULL
         AND rc.body::jsonb ? 'existence'
       JOIN base b ON b.seq = (rc.body::jsonb ->> 'event')::bigint
       WHERE re.type IN ('deletion.confirmed', 'deletion.cancelled') AND re.op <= $3
     )
     SELECT g.row_id, g.event, g.k, g.op, g.status, g.restored, g.cancel_op,
            g.valid ->> 'from' AS vf, g.valid ->> 'to' AS vt, g.valid IS NOT NULL AS spanned,
            (SELECT max(p.deletion_seq) FROM pending_blocks p
              WHERE p.seq = g.gseq AND p.path = g.gpath) AS listed_by,
            (SELECT max(p.deletion_seq) FROM pending_blocks p
              WHERE p.seq = ev.op AND p.path = 'ops/' || (tg.body::jsonb ->> 'op_index') || '/valid')
              AS taken_by,
            hv.body::jsonb -> 'from' ->> 'mode' AS fm, hv.body::jsonb -> 'from' ->> 'value' AS fv,
            hv.body::jsonb -> 'to' ->> 'mode' AS tm, hv.body::jsonb -> 'to' ->> 'value' AS tv
     FROM given g
     JOIN log_events ev ON ev.seq = g.event
     LEFT JOIN log_content tg ON tg.seq = g.event AND tg.path = 'target'
     LEFT JOIN log_content hv ON hv.seq = ev.op
       AND hv.path = 'ops/' || (tg.body::jsonb ->> 'op_index') || '/valid'
     ORDER BY g.row_id, g.event, g.k, g.op, g.gseq`,
    [table, rows, upTo] as never,
  );
  const byItem = new Map<string, (typeof r.rows)[number][]>();
  for (const x of r.rows) {
    const key = `${x.row_id} ${Number(x.event)} ${x.k}`;
    byItem.set(key, [...(byItem.get(key) ?? []), x]);
  }
  const out: UncelledItem[] = [];
  for (const givings of byItem.values())
    for (const { g: x, from: op, to } of inEffect(givings)) {
      // A giving without an interval (a `dropped` restatement) still closes the one before, as does
      // one that restores existence.
      if (x.status !== "applied" || x.restored || !x.spanned) continue;
      const vf = x.vf ?? null;
      const vt = x.vt ?? null;
      const from_mode = x.fm === "given" && x.fv === vf ? x.fm : null;
      const to_mode =
        (x.tm === "open" && vt === null) || (x.tm === "given" && x.tv === vt) ? x.tm : null;
      out.push({
        row_id: x.row_id,
        field_id: "existence",
        vf,
        vt,
        revoked: false,
        rec_from: op,
        rec_to: to,
        src_event: Number(x.event),
        ends: {
          from: vf,
          to: vt,
          from_mode,
          to_mode,
          taken: x.taken_by !== null && Number(x.taken_by) > op,
          spanned: true,
          cut: true,
          listed: x.listed_by !== null && Number(x.listed_by) > op,
        },
      });
    }
  return out;
}

/**
 * The items with no cell of their own that vote on ends: `restoredExistence`, `underItems` and
 * `revokeItems`.
 */
export async function uncelledItems(
  tx: ReadTx,
  table: string,
  rows: readonly string[],
  upTo: number,
): Promise<UncelledItem[]> {
  return [
    ...(await restoredExistence(tx, table, rows, upTo)),
    ...(await underItems(tx, table, rows, upTo)),
    ...(await revokeItems(tx, table, rows, upTo)),
  ];
}
