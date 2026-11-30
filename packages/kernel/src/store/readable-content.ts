// How the log's content blocks are read while deletions are in their grace period (09 §5.9: a
// block a pending deletion lists is read no more from the confirmation on). One definition, used
// by `readEvents`, by every direct reader of `log_content` and by the export's placeholders, so they
// never differ.

import type { ReadTx } from "./ports.ts";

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
 * SQL: whether deletion event `e` (an alias of `events`) is a confirmation whose deletion was
 * cancelled at or before operation `at` (an SQL expression). Its restatements no longer count from
 * the cancellation on (03-deletion, undo step 6: a block a cancelled deletion gave is not counted
 * afterwards; «版本表»), so a cell recorded then is given by the latest earlier restatement that
 * counts, or the item's own block. A cancellation's own restatements always count. The deletion is
 * found by its confirmation among the cancelled ones, its cancellation by the events' type and the
 * `target` block's primary key: metadata, read off the content table itself.
 */
export const cancelledBy = (e: string, at: string): string =>
  `(${e}.type = 'deletion.confirmed' AND EXISTS (
     SELECT 1 FROM deletions cd
     JOIN log_events ce ON ce.type = 'deletion.cancelled' AND ce.op <= ${at}
     JOIN log_content ct ON ct.seq = ce.seq AND ct.path = 'target'
     WHERE cd.state = 'cancelled' AND cd.confirmed_seq = ${e}.seq
       AND ct.body::jsonb ->> 'deletion' = cd.id))`;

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
         SELECT rc.seq, rc.path FROM content rc JOIN events re ON re.seq = rc.seq
         WHERE re.type IN ('deletion.confirmed', 'deletion.cancelled') AND rc.seq <= ${v}.rec_from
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
 * one value, so two cells with the same giver hold the same value.
 */
export const cellGiver = (v: string, withholding: boolean): string =>
  !withholding
    ? "NULL"
    : `(CASE WHEN ${v}.src_event IS NULL OR ${v}.src_field IS NULL THEN NULL ELSE (
     SELECT g.gseq::text || '/' || g.gpath FROM ${giverOf(v)} AS g) END)`;

/**
 * SQL: the version-table cell `v` (an alias) holds a value a deletion removed (03-data-model/
 * 03-deletion «删除后的样子是一个新版本», «版本表»). Its value was given by one block, its
 * "giver": the latest `restated/<k>` naming the cell's item (`src_event`, `src_field`, `src_k`) on
 * a `deletion.confirmed` or `deletion.cancelled` up to the cell's operation (`rec_from`) — a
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
export const cellWithheld = (v: string, withholding: boolean): string =>
  !withholding
    ? "FALSE"
    : `(${v}.src_event IS NOT NULL AND ${v}.src_field IS NOT NULL AND EXISTS (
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
                        WHERE t.seq = c.removed_by AND t.path = 'target'), c.removed_by))))`;

/**
 * SQL: where the ends of version-table cell `v` (an alias) came from, as a JSON object, for telling
 * whether an end a deletion removed is given (03-data-model/03-deletion «版本表», the decision on
 * interval ends): the interval of the block that gave the cell (the latest restatement of its item
 * up to the cell that counts, as in `cellWithheld`, else the item's `span/<f>/<k>`; `span/existence/<k>` for a
 * revoke), `{"from", "to"}` with `to` absent when open; the modes the write head recorded for its
 * two ends (`ops/<i>/valid`: `given`, `now`, `open`, `next_change`, `corrected_span`; none for an
 * item no head gave an interval: a write-back, a backfill); `spanned`, whether that block exists
 * (not for a revoke of the whole entity, whose interval is the existence it revoked); and two marks:
 * - `taken`: the item's contribution a deletion still pending, confirmed after the cell, took away
 *   (its `fields/<f>/<k>` listed; a revoke's interval parameter `ops/<i>/valid` listed);
 * - `listed`: the block giving the interval listed by such a deletion.
 * Only the identity and the interval of these blocks are read, never a value. NULL for a cell no
 * contribution gave, and for every cell when `withholding` is false (no deletion was ever
 * confirmed: nothing is withheld).
 */
export const cellEnds = (v: string, withholding: boolean): string =>
  !withholding
    ? "NULL"
    : `(CASE WHEN ${v}.src_event IS NULL OR ${v}.src_field IS NULL THEN NULL ELSE (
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
         WHERE re.type IN ('deletion.confirmed', 'deletion.cancelled') AND rc.seq <= ${v}.rec_from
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
