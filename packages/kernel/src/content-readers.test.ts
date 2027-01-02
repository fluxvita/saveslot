// A block a deletion in its grace period lists is read no more from the confirmation on (09 §5.9;
// 03-data-model/03-deletion «What it looks like after the deletion is a new version»). The log's content is read through one
// definition that hides such a block (store/readable-content.ts: `READABLE_CONTENT`, which
// `readEvents` uses too). This scans the kernel's non-test source for SQL reading the
// `log_content` table itself (format 5's `content` is read by the step to format 6 alone), and
// holds each file to the allow-list below: a file that must see pending blocks
// (apply, the delete module, integrity checks, the export with its placeholders), one that
// reads only metadata blocks, which no deletion lists, or one that reads a slot's schema text
// (`draft`, `compiled`) only for a slot it knows is not frozen (SCHEMA_TEXT). Counted, so a new direct read in a listed
// file is not let in with the others. The deletion's external entry is opened only while this
// holds.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { code, literals } from "./source-sql.fixture.ts";

const SRC = import.meta.dirname;

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return sources(p);
    return e.name.endsWith(".ts") && !e.name.endsWith(".test.ts") && !e.name.endsWith(".fixture.ts")
      ? [p]
      : [];
  });
}

/**
 * Readers whose SQL reads `log_content` and has a `seq IN (…)` that is not a list of events whose
 * blocks it reads, by file and top-level declaration.
 */
const BY_LIST_ALLOWED: readonly string[] = [
  // The events on a row's items: `events.seq IN (SELECT c.seq FROM log_content c WHERE c.path =
  // 'target' …)`, a search of the target blocks for the items (a scan, its TODO(index)), not
  // blocks read by a list.
  "write/reads.ts rowEvents",
];

/**
 * Whether `sql` has a `seq = ANY (…)` or `seq IN (…)` condition on `log_content`'s `seq`: unqualified,
 * or qualified by an alias `log_content` or READABLE_CONTENT is given in the same literal.
 */
function byList(sql: string): boolean {
  const aliases = [
    ...sql.matchAll(
      /\b(?:FROM|JOIN)\s+(?:log_content|\$\{\s*READABLE_CONTENT\s*\})\s+(?:AS\s+)?(\w+)/gi,
    ),
  ].map((m) => m[1] as string);
  return [...sql.matchAll(/(?:\b(\w+)\.|(?<![\w.]))seq\s*(?:=\s*ANY\b|IN\s*\()/gi)].some(
    (m) => m[1] === undefined || aliases.includes(m[1]),
  );
}

const META = "metadata blocks only, which no deletion lists";

/**
 * A slot's schema text: the `draft` and `compiled` blocks (data, 09 §5.5), which a whole-slot
 * deletion lists from its confirmation on, and the slot frozen (`slots.frozen_by`) the while. Read
 * directly only for a slot found by visibleSlots or readSlots (which leave a frozen slot out), or
 * otherwise known not to be frozen; each entry says where that holds.
 */
const SCHEMA_TEXT =
  "schema text of a slot (draft, compiled): read only after visibleSlots/readSlots, or for a slot known not frozen";

/**
 * The calls passing `includePendingDeletionBlocks: true` (write/reads.ts `rowEvents`), by package
 * file and top-level declaration, one entry a call. Each replays a row as a deletion or a
 * cancellation does: from every contribution, those pending deletions list included.
 */
const PENDING_REPLAYS: readonly string[] = [
  // The deletion fixture's confirmation: its replay of the row, other pending deletions' blocks included.
  "store-pglite/src/testing/deletion.fixture.ts confirmDeletion",
  // Its cancellation: the replay needs the blocks of the deletion it cancels, still pending.
  "store-pglite/src/testing/deletion.fixture.ts cancelDeletion",
  // The session's confirmations and cancellations of several deletions in turn: each replays the
  // row with the others' blocks.
  "store-pglite/src/testing/deletion.fixture.ts DeletionSession",
  // The delete operation's plan: it replays each row it touches as the confirmation will, from
  // every contribution, those earlier pending deletions list included.
  "kernel/src/ops/deletion-plan.ts planDeletionOf",
  // The same plan, of the writes whose heads hold the row's premises: a head keeps a day (its
  // interval, a declaration's range) whose source goes, and which, not what a value is.
  "kernel/src/ops/deletion-plan.ts planDeletionOf",
  // The cancellation's plan: it replays each row the deletion touched with that deletion still
  // pending (the state before) and without it, other pending deletions' blocks included.
  "kernel/src/ops/deletion-cancel.ts planCancellation",
  // Whether a later deletion's cancellation left a write awaiting in no item: that cancellation
  // worked out again on the log before it, the deletion it cancelled then still pending.
  "kernel/src/ops/deletion-cancel.ts leftInNoItem",
  // What a cancellation leaves of a premise's mark: the target as it was with only the deletions not
  // cancelled, from every contribution; the values are compared, never returned.
  "kernel/src/write/replayed-state.ts replayedReader",
  // A write to a row gone whole: whether it exists with every pending deletion taken out, which
  // decides whether `not_found` names them; only existence is read, nothing is returned.
  "kernel/src/write/pipeline.ts existsWithoutPending",
  // A write to a row pending deletions touched: judged on the state their replay
  // leaves, as `apply` stores it; the replay of the row as a deletion's plan replays it for the
  // state before it, every contribution, those pending deletions list included.
  "kernel/src/write/row-replay.ts rowRecords",
  // Tests only: the rows deletion events list, read as the log last gave them, against storage;
  // the open items' candidates as the write path's item layer reads them, listed blocks included.
  "kernel/src/row-as-given.fixture.ts checkRowsAsGiven",
  // The case that the option reads what the write path does not.
  "store-pglite/src/pending-reads.test.ts the row's log as the write path reads it (rowEvents) has no pending value; a deletion's replay, asking, has it",
];

/**
 * SQL reading the `log_content` table itself, however it is written: quoted or not, qualified by
 * its schema or not, with ONLY. Deleting from it is not a read. Format 5's `content` is not: only
 * the step to format 6 reads it, and nothing reads it after that step.
 */
const RAW_READ =
  /(?<!DELETE\s+)\b(?:FROM|JOIN)\s+(?:ONLY\s+)?(?:"?public"?\s*\.\s*)?"?log_content"?(?!\w)/gi;

/**
 * A use of `rawContentOf` (store/readable-content.ts): `log_content` itself, limited to some events'
 * blocks. A direct read like the others, written as a call.
 */
const RAW_HELPER = /\brawContentOf\(/g;

/** A top-level declaration: the reader a direct read belongs to is the last one before it. */
const DECL = /^(?:export\s+)?(?:async\s+)?(?:function\*?\s+(\w+)|(?:const|let|class)\s+(\w+))/gm;

/** The direct reads in `text`: the top-level declaration each is in, its line (1-based), the line. */
function rawReads(text: string): { reader: string; line: number; text: string }[] {
  const lines = text.split("\n");
  const c = code(text);
  const decls = [...c.matchAll(DECL)].map((m) => ({ at: m.index, name: m[1] ?? m[2] ?? "" }));
  return [...c.matchAll(RAW_READ), ...c.matchAll(RAW_HELPER)].map((m) => {
    const line = c.slice(0, m.index).split("\n").length;
    const reader = decls.filter((d) => d.at < m.index).at(-1)?.name ?? "(top level)";
    return { reader, line, text: (lines[line - 1] ?? "").trim() };
  });
}

/**
 * The direct reads allowed, by file, then by the top-level function or constant they are in, with
 * how many each has; and why the file may read `log_content` itself.
 */
const ALLOWED: Record<string, { readonly why: string; readonly readers: Record<string, number> }> =
  {
    // Must see pending blocks.
    "store/readable-content.ts": {
      why: "the definition every other reader goes through; rawContentOf, the definition of a direct read limited to some events (each use counted where it is); and which block gave a version cell its value (giverOf, for cellWithheld and cellGiver): a restatement's identity (event, field, k) only, never its value, and whether a block was cleared (removed_by, cellWithheld), both of blocks a deletion may list; and whether a revoke of an interval was taken away (revokeTaken): the revoking item's `target` (its op index), to find the blocks a deletion may list; and the no value a removed revoke caused (revokedNoValue, for cellWithheld on a state table): a revoke request's `target` intent and op index, the `status` of its `existence/<k>` and of a restatement of it, the interval of its `span/existence/<k>`, and their addresses, never a value, blocks a deletion may list; and when a restatement's deletion was cancelled (cancellationOf, for cancelledBy): a cancellation's `target`, metadata; and which `values.resettled` a cell stands on (cellGiver): the `rows/<k>` naming its row and field, metadata",
      readers: {
        READABLE_CONTENT: 1,
        rawContentOf: 1,
        giverOf: 1,
        cellGiver: 1,
        cellWithheld: 1,
        revokeTaken: 1,
        revokedNoValue: 4,
        cancellationOf: 1,
      },
    },
    "pending/cancellable-until.ts": {
      why: "which of a slot's pending deletions touch given rows: their own `positions` (the `seq` of each entry, never a value) and the `target` of an item's event they point at (the item's ID), metadata both; a block a deletion lists has to count, as the refusal it foretells counts it (write/deletion-row.ts `executedOn`)",
      readers: { touching: 2, cancelLimits: 1, writtenSince: 1 },
    },
    "write/row-as-given.ts": {
      why: "whether any deletion's confirmation or cancellation before the read lists the row, to skip decoding the slot's deletions when none does (listedByDeletion): their `positions` (the `seq` of each entry), `results/<k>/target` (the row named) and the `event` of `restated/<k>`, never a value; looked up by `log_content`'s key for the deletion events `log_events` gives by type (rawContentOf), as deletionChanges reads them; a block a later deletion lists may be read, which only lets more rows through to the reading that hides it",
      readers: { listedByDeletion: 1 },
    },
    "apply/loosened.ts": {
      why: `${META}: the rows a deletion, a cancellation or a \`values.resettled\` lists (\`results/<k>/target\`, \`rows/<k>\`)`,
      readers: { listingsBefore: 1 },
    },
    "apply/apply.ts": {
      why: "apply: a deletion's and a cancellation's own rows and the content they restore; a whole slot's tombstone: the compiled definitions of the slot's versions, to drop their tables; covered events' paths (whose bodies it does not use); whether the `key` block holding a partition's mapping is pending (its address only); the versions' compiled definitions (retiredDerivedOf, and physicalTablesOf: a touched table's physical tables, current and retired); which blocks a tombstone later in the log cleared on a row (clearedLater: addresses and `removed_by` only of the row's blocks and of earlier deletion events' `restated/*`; those events' `results/*/target` and `positions` and a cancellation's `target`, metadata); a tombstone's deletion's own `target` and the `key` blocks it holds (readExecution, addresses and metadata); the current version's compiled definition, with the versions in effect (versionsInEffect, for a written row's table when the write pipeline gives none); the fields of a row a `values.resettled` lists (resettledFields: `rows/<k>`, metadata); else metadata",
      readers: {
        readInputs: 5,
        retiredDerivedOf: 1,
        physicalTablesOf: 1,
        clearedLater: 5,
        readDerived: 2,
        readDeletion: 3,
        readCancellation: 5,
        readExecution: 2,
        readSlotTombstone: 1,
        lastGiven: 1,
        versionsInEffect: 1,
        resettledFields: 1,
      },
    },
    "upgrade/log-tables.ts": {
      why: "the step to format 6: the new table read as stored, pending blocks included on purpose, for the proof that it says what the old one said (FORMAT_6); the step's own frozen copy of the reader filtered by pending_blocks (FILTERED_LOG_CONTENT), and the fault a test makes in it (UNFILTERED_LOG_CONTENT)",
      readers: { FORMAT_6: 1, FILTERED_LOG_CONTENT: 1, UNFILTERED_LOG_CONTENT: 1 },
    },
    "upgrade/format-6.ts": {
      why: "the step to format 6: the compiled definitions of the versions made current (metadata), as stored, to build each physical table's indexes as replay does; which items a deletion's restatement gives as having no value (noValueSources: whether the block an item's source rows name holds `no_value` or `uncovered` and no `value`, never the value), to write their source rows as apply does; the result targets of deletion confirmations and cancellations (metadata), to fill deletion_versions as apply does (run)",
      readers: { physicalDefinitions: 1, noValueSources: 1, run: 1 },
    },
    "apply/older-sources.ts": {
      why: "the older sources a write head says it cites: their own `target` (the kind; metadata), which stays once a source is deleted",
      readers: { checkOlderSources: 1 },
    },
    "apply/deletion-version.ts": {
      why: "which rows a deletion or a cancellation touched, for a cancellation's `v` and a premise's mark: its `target`, `positions` and `results/<k>/target` (metadata)",
      readers: { deletionsMetadata: 1 },
    },
    "write/comparable-premise.ts": {
      why: "whether a block that gave a value a premise saw, or the revoke that left none there, is cleared: addresses and `removed_by` only; and the days of a write that may have left none there (touchedBy: the interval of its `span/…`, which a deletion may list), to tell whether they are those: compared, never returned. Never a value",
      readers: { comparable: 1, emptiedBy: 1, touchedBy: 1 },
    },
    "write/cancel-premises.ts": {
      why: "what a cancelled deletion's premises are marked by: the deletion a cancellation's `target` names, a declaration's own state, reason and since (`ops/<i>/premises/<j>`), the `targets/*` of `premise.changed`, and the rows a `values.resettled` lists (`rows/<k>`), the deletion a `deletion.executed` names (`target`): metadata, never a value",
      readers: { deletionsOf: 1, markBefore: 2, targetWalk: 3 },
    },
    "apply/premise-changes.ts": {
      why: "whether a `values.resettled` a premise's mark is since lists the premise's target: its `rows/<k>` (metadata)",
      readers: { resettledBy: 1 },
    },
    "apply/derived-ahead.ts": {
      why: "a replay of a log with content removed: which `write.base` blocks a tombstone cleared or an import left as placeholders (addresses, `removed_by` and `placeholder_of` only), the deletion events' and derived writes' own `target` (metadata), and the current version's compiled definition, as apply/apply.ts reads it",
      readers: { clearedStretches: 2, refreshTable: 2 },
    },
    "apply/left-behind.ts": {
      why: "a replay of a log with content removed, at a schema switch: the derived writes' own `target` (metadata), and the current version's compiled definition, as apply/apply.ts reads it",
      readers: { currentSchema: 1, writtenIn: 1 },
    },
    "apply/unchecked-rebuilds.ts": {
      why: "where a rebuilt table does not agree with its switch's checksum: which blocks that went into it a later deletion cleared (addresses, `removed_by` and `placeholder_of` only), and the table a deletion event's `results/<k>/target` or a `rows/<k>` names (metadata)",
      readers: { clearedSinceSwitch: 2 },
    },
    "apply/entity-keys.ts": {
      why: "the entity key index: an entity's key from the blocks of its creating event as the store holds them, a block a pending deletion lists included (a pending deletion is judged where the index is read, write/keys.ts); `apply` and the upgrade to format 6 set the index by it",
      readers: { storedKeys: 1 },
    },
    "apply/fills.ts": {
      why: "the stretches a switch filled a constant into, on one entity (metadata but for their interval): a block a pending deletion lists included, since the constant is taken away by what the deletion lists and comes back with its cancellation; no body is shown; and which fields of a row a switch filled, from the row IDs its `backfill_rows` list (metadata)",
      readers: { filledStretches: 2, rowConstants: 1 },
    },
    "apply/row-items.ts": {
      why: "apply: a row's items in effect and the content that gives them, as settling them must see it (moved from readRow); a version's compiled definition (metadata)",
      readers: { rowItems: 2, constsOf: 1 },
    },
    "apply/from-log.ts": {
      why: "a damaged row put back to what the log gives: which deletions, cancellations and `values.resettled` touched or list it (`target`, `positions`, `results/<k>/target`, `rows/<k>`: addresses), and the first creations they moved (`recreated/<n>`, metadata); the row's items themselves are read as a cancellation reads them (apply/apply.ts `readDeletion`)",
      readers: { settlersOf: 4, readRowAsOf: 2, originOf: 1 },
    },
    "apply/resettle.ts": {
      why: "apply: the block that gave an item a `values.resettled` restates, a block a pending deletion lists included: whether the event is accepted goes by the log, not by what is visible now, and only its `sources` and `deps` are compared",
      readers: { givenEarlier: 1 },
    },
    "upgrade/format-8-activity.ts": {
      why: "the step to format 8: each connection's latest range change (`principal`, metadata)",
      readers: { activity7To8: 1 },
    },
    "read/activity.ts": {
      why: "activity: a deletion head's `target` (metadata), a slot's current compiled definition (metadata), the addresses of a write head's `ops/<i>/target` of a deletion's `results/<k>/target` and of a `values.resettled`'s `rows/<k>` (their count only), and the items' `target` (metadata): it reads no data block",
      readers: { wholeSlotHead: 1, compiledNow: 1, entryOf: 4, isWholeSlotConfirmation: 1 },
    },
    "ops/wrong-rows.ts": {
      why: "the rows a cancelled deletion touched: a cancellation's `target` and `results/<k>/target` and its deletion's `positions`, metadata only",
      readers: { suspects: 2 },
    },
    "store/table-activity.ts": {
      why: "table_activity: a switch's two versions' compiled definitions, and a slot's version at a whole slot's cancellation (metadata); the blocks it is set from (`target` and `results/<k>/target`, metadata; a switch's backfill blocks by their addresses only, never their bodies)",
      readers: { compiledOf: 1, activityBlocksOf: 1 },
    },
    "apply/shapes.ts": {
      why: "a slot's versions: their compiled definitions and changes (metadata)",
      readers: { slotVersions: 2 },
    },
    "apply/confirmation.ts": {
      why: "checksums of item entries (confirmation_mismatch): only the hash is used; and for a deletion's list (decisionsWithConfirmed), which entries a decision confirmed and whether its `confirmation` is there: addresses, with the items' `target` (metadata), pending and removed blocks included on purpose, never what an entry or a hash holds; which entries of a decision's item a tombstone cleared (decisionsDue): addresses, with the `target`",
      readers: {
        confirmedChecksums: 2,
        entryChecksums: 1,
        decisionsWithConfirmed: 5,
        decisionsDue: 3,
      },
    },
    "delete/positions.ts": {
      why: "a deletion's positions: pending blocks included, on purpose; the indices only cancelled deletions gave (their restatements' identity and status, the operations' item paths)",
      readers: {
        tablesOf: 1,
        readPositionIndex: 5,
        readDecisionsCiting: 1,
        readHeadsCiting: 1,
        readOnlyCancelled: 2,
        readDeletionPositions: 1,
      },
    },
    "write/citations.ts": {
      why: "what a deletion's sources take away",
      readers: { readCitations: 1 },
    },
    "log/log.ts": {
      why: "verify: checksums of every block; a whole slot's tombstone: the paths (never the bodies) of the slot's blocks it clears, and the tombstones' `target` metadata a replay reads first (wholeSlotTombstones); the metadata blocks of events whose data blocks are pending (readMetaBlocks: metadata only, by the vocabulary); an import's replay of the events it appended, each block in the state the file gave it (readAppended: the file's blocks, which the deletions its replay applied hold back no more than the file did)",
      readers: {
        verifyLog: 2,
        clearSlotBlocks: 1,
        wholeSlotTombstones: 1,
        readMetaBlocks: 1,
        readAppended: 1,
      },
    },
    "log/export.ts": {
      why: "export: a pending block as a placeholder unless included (09 §8), by pendingBy; else metadata; the manifest's slot deletions: their events' `target` metadata, and whether the file writes a placeholder of a frozen slot (paths only, never the bodies)",
      readers: {
        pendingDeletions: 1,
        exportStart: 1,
        exportBatch: 1,
        slotDeletions: 1,
        writesPlaceholder: 1,
      },
    },
    "delete/left-in-entries.ts": {
      why: "the entries carried-out deletions left behind (entriesLeftBehind, decision record residue-in-item-entries-from-carried-out-deletions.md): blocks a pending deletion lists count as present on purpose, so it reads `log_content` itself; proposal entries and their item's own `fields`/`span` blocks (value and interval, compared, never returned), the item events' `target` (the item), deletion and cancellation events' `restated/*` (identity, value and interval, compared) and `results/*/target` (the rows named), tombstones' `target` (the deletion), and the schema compilations' and switches' `target` and `changes` (the fields a switch converted; metadata); it returns positions, item and deletion IDs only",
      readers: { entriesLeftBehind: 7, convertingSwitches: 3 },
    },
    "delete/left-keys.ts": {
      why: "the group keys carried-out deletions of earlier versions left (keysLeftBehind, 03-deletion «Clearing what earlier versions left»): whether a `key` block is there, by its address, never what it holds; the deletions' `positions` and the derived writes' `target` (metadata)",
      readers: { carriedOut: 1, registrations: 1, writesOf: 1 },
    },
    "delete/left-summaries.ts": {
      why: "the `summary` of cancelled deletions an earlier version's hash was worked out for (summariesLeftBehind, 03-deletion «Clearing what earlier versions left»): that hash, compared, never returned; else metadata: confirmations' `target` and `positions`, the items' and premises' `target`, and what deletions and cancellations on the rows gave (`results/<k>/target`, `restated/<k>` for its `event`, `restored_items`, `rows/<k>`)",
      readers: { candidates: 2, eventsOfRow: 2, givingOf: 2, affectedAsOf: 2, keepsARow: 2 },
    },
    "delete/left-blocks.ts": {
      why: "the same of every kind (blocksLeftBehind): the deletions' `positions` (metadata)",
      readers: { executed: 1 },
    },
    "ops/clear-left.ts": {
      why: "the sources of the deletion made up for (clearLeft): its confirmation's `target` (metadata)",
      readers: { clearLeft: 1 },
    },
    "delete/left-values.ts": {
      why: "the copies of a value carried-out deletions left behind (valuesLeftBehind, 04-contract-types §8.4 `left_values`): a write a pending deletion lists still states its value, so it reads `log_content` itself, and leaves the copies such a deletion lists out by `pending_blocks`; the tombstones' `positions`, the value blocks of the writes on the rows they cleared, and the value blocks deletion and cancellation operations and `values.resettled` events gave (compared, never returned); it returns positions and kinds only",
      readers: { valuesLeftBehind: 3 },
    },
    "ops/deletion-plan.ts": {
      why: "the delete operation's plan: the awaiting items whose impact names a row it touches (only open items' current entries: a deletion listing an entry gives the impact again in the same transaction, and reading one only makes the deletion refused, never shows it); the entries and scopes written before 0.5.1 that a deletion lists by their ends (removalEntriesResting, #1119): `impact/<k>` and `scope_valid` on the row, pending blocks included on purpose (a block another pending deletion lists must still be listed by this one, or cancelling that deletion leaves it behind), only their intervals, kind, field, `op` and `gap` read, to list them; the row's revert write-backs' `span/*` blocks written before 0.5.1 (writeBacksResting, #1171), pending blocks included on purpose for the same reason, only whether they are there; the row's item entries (`impact`, `current`, `previous`) that keep an end a deleted write stated, written before 0.6.1 (endsResting, #1521), pending blocks included on purpose for the same reason, only their interval and `deps` read, to list them; the blocks deletions and cancellations on the row gave, themselves or in the item events of their operation (givenResting), pending blocks included on purpose for the same reason, only their `deps` read and, on a state table, an item entry's field, value and interval, compared to tell which item gives the value, to list them; whether a switch's `tables/<t>` block is there (checksumsInvalidated), one another pending deletion lists included, to list it too, never what it holds; and of a `restated/<k>` block the deletion lists, only its `event`, to tell the table of the write it gives again (checksumsInvalidated too); with, metadata, the item's `target` (its ID) and its creation's `target` (the origin event), never a value; else metadata (compiled)",
      readers: {
        awaitingReferredBy: 1,
        removalEntriesResting: 3,
        writeBacksResting: 1,
        endsResting: 1,
        givenResting: 1,
        checksumsInvalidated: 2,
      },
    },
    "pending/pending-targets.ts": {
      why: "the rows pending deletions affect: their own deletion.confirmed blocks (positions, restated/*'s event, results/*/target), read as stored, which a later deletion may list",
      readers: { rowsAffected: 1 },
    },
    "derive/refresh.ts": {
      why: "whether a partition's mapping is held by a `key` block a pending deletion lists (keysPending): the block's address and state only, never its body",
      readers: { keysPending: 1 },
    },
    "ops/deletion-derived.ts": {
      why: "a deletion's derived positions: which `write.derived` holds each partition's mapping, and whether its `key` and `checksum` blocks are there; addresses and states only, never bodies, pending blocks included on purpose; which derived writes' read sets hold a contribution a deletion not withdrawn took away (readsTakenEarlier): the `fields/…` and `span/…` blocks taken, from `pending_blocks` and from the `positions` block of each `deletion.executed` (block addresses, a tombstone's own metadata, which no deletion lists), never a base write's bodies; and which derived write holds a mapping (keysDue)",
      readers: { derivedPositions: 2, keysReading: 1, readsTakenEarlier: 1, keysDue: 1 },
    },
    "ops/deletion-execute.ts": {
      why: "a tombstone's positions: its deletion's own deletion.confirmed `positions` (metadata no deletion lists), and which of them a tombstone removed already (addresses and states only, never bodies)",
      readers: { positionsToClear: 2 },
    },
    "store/erased.ts": {
      why: "the rows a tombstone touches and their stretches (version-table-after-erasure.md §1, §2), and whether a deletion carried out touched a row's events (a write's refusal as the replay's, `executed_deletion_on_row`): deletion events' `positions`, `results/*/target` and `target`, metadata no deletion lists, read as stored",
      readers: { positionsAt: 1, touchedBy: 2, executedTouching: 1 },
    },
    "store/restated.ts": {
      why: "each existence item's latest restatement, whether it is a restore or a revoke now, as apply/deletion.ts reads it, for settling a row's items (apply/row-items.ts); a timeline reads the restatements through READABLE_CONTENT",
      readers: { restatedIn: 1 },
    },
    "store/version-ops.ts": {
      why: "whether a deletion confirmation or cancellation at an erased stretch's start changed the row: its `results/*/target` (the row and its outcome), metadata no deletion lists",
      readers: { closedByDeletion: 1 },
    },
    "write/erased-versions.ts": {
      why: "whether each contribution block of a write.base in a row's erased stretch was removed (block paths and removed_by only, never a body): a removed block must read as removed, not as absent",
      readers: { changesIn: 1 },
    },
    "write/deletion-row.ts": {
      why: "the slot's earlier deletions: the blocks of their own deletion.confirmed / cancelled / executed events (positions, results, restatements), which no deletion lists, read as stored; and every compiled schema version of the slot (metadata, `compiled`): whether a table may be referred to",
      readers: { priorDeletions: 1, compiledVersions: 1 },
    },
    "ops/deletion-registry.ts": {
      why: "a registry entry made from the log for a deletion the registry lacks: its own deletion.confirmed's target (its sources), positions and, for a whole slot's, its list of the slot's other deletions, metadata no deletion removes, read as stored",
      readers: { entryFromLog: 1 },
    },
    "ops/listed-events.ts": {
      why: "whether a block a deletion lists is an interval nobody gave (givenByNobody): the two modes of an op's interval as written, whether its base write ever had `valid_sources`, and that event's own target, metadata; pending blocks included on purpose, as the restore checks the blocks of a deletion still in its grace period too; what is told is addresses, never a body",
      readers: { givenByNobody: 3 },
    },
    "ops/restore-deletions.ts": {
      why: "whether a deletion's positions still hold a body (holdingContent: for heldIn, under positionsHeld and inside the trial transaction, and for the count of places a list made again leaves out), and for a whole slot's deletion whether a data block of its slot up to its confirmation's upto does (slotHeld), for the check before the restore writes and the check after its step on deletions: pending blocks included on purpose, since a pending block still holds its content; addresses and whether a body is there, never the body. And a deletion.confirmed's own target (originOf: its origin, whether an erasure made it), metadata no deletion removes, read as stored",
      readers: { holdingContent: 1, originOf: 1, slotHeld: 1 },
    },
    "ops/deletion.ts": {
      why: "a deletion's own event read back: metadata only (target, results/*/target); a replayed receipt's count of the writes put in effect (putInEffect): its own restatements and the earlier ones of those writes, and the writes' own items, for which item and its status only, never a value; the `target` of the item events that name the writes (metadata); and whether an earlier restatement on a row it lists is cleared (addresses, and `results/*/target`, `rows/*`, metadata): pending blocks included, so that the count is the first receipt's; whether another deletion stood on those rows then (otherStoodOn): `results/*/target` and a cancellation's `target`, metadata",
      readers: { confirmedAs: 1, otherStoodOn: 3, putInEffect: 9 },
    },
    "ops/repair-empty-cells.ts": {
      why: "the versions' compiled definitions, for the fields a switch added (addedFields), and a `write.base`'s own `target`, for its intent (emptyCells): metadata",
      readers: { addedFields: 1, emptyCells: 1 },
    },
    "ops/repair-sources.ts": {
      why: "the rows a cancellation of an earlier release may have left an item on, by ID: a cancellation's `results/<k>/target`, its deletion's `positions` and the `target` of the events they name (metadata), and whether an item's own interval block was cleared (removed_by), its address only, never its body",
      readers: { suspects: 4 },
    },
    "ops/reconcile-log.ts": {
      why: "reconcile against a log file or backup: checksums",
      readers: { batchOf: 1 },
    },
    // Metadata blocks only (target, changes, policy, ctx, task, principal, name, user, tenant,
    // op_sources, positions, a write head's request, revert): no deletion lists them. A slot's
    // `draft` and `compiled` are not: their readers are under SCHEMA_TEXT below.
    "log/actors.ts": { why: META, readers: { actorsAsOf: 1 } },
    "ops/connection-state.ts": {
      why: "the `principal` block of a revocation or a change of range, metadata no deletion lists or clears; one that is not there is taken for a change of every connection, so that no access is given back for it",
      readers: { lastChanges: 1 },
    },
    "ops/import-event.ts": {
      why: "whether a confirmation the file holds as placeholders is a whole slot's: its `target` (whose `upto` says so), metadata no deletion lists",
      readers: { appendImportEvent: 1 },
    },
    "ops/import-finish.ts": { why: META, readers: { runImport: 1 } },
    "ops/principal-rows.ts": { why: META, readers: { PRINCIPALS: 1 } },
    // The slot's current policy block, written again whole with a new auto_apply.
    "ops/policy.ts": { why: META, readers: { policyBlock: 1 } },
    // A tombstone's `target` block: which deletion it carried out.
    "ops/deletion-states.ts": { why: META, readers: { tombstoneOf: 1 } },
    // A tombstone's `positions` block: where the blocks it cleared were, not what they held; and
    // its `target`, whether it is a whole slot's (`upto`).
    "ops/purge-residue.ts": { why: META, readers: { planOf: 2 } },
    // A draft's `target` and its compile result's `changes`: IDs and change codes.
    "ops/draft-name-changes.ts": { why: META, readers: { draftNameChanges: 1 } },
    "ops/migration-build.ts": {
      why: META,
      readers: { standing: 1, migrationOfItem: 1 },
    },
    "ops/slots.ts": { why: META, readers: { assertEmpty: 1, removed: 1 } },
    "pending/closing.ts": { why: META, readers: { closingOf: 2, noteOf: 2 } },
    "pending/detail.ts": { why: META, readers: { itemEntries: 1 } },
    "pending/index.ts": { why: META, readers: { writerHadRead: 1 } },
    "read/catalog.ts": { why: META, readers: { policyOf: 1 } },
    "read/dangling.ts": {
      why: "the revokes of an entity: a `write.base`'s `existence/<k>` and `revert`, a deletion's `positions` and a cancellation's `target`: metadata, never the stretch of a revoke a deletion took",
      readers: { deletionsAt: 2, revertedAt: 2, revokedEntities: 1 },
    },
    // A deletion item's confirmation `target` and `results/<k>/target` (its sources and rows, by
    // ID), and the `target` of what closed it (which deletion, the tombstone's reason): metadata.
    "read/deletion-item.ts": { why: META, readers: { deletionItemOf: 2 } },
    "read/premise-entries.ts": { why: META, readers: { declaringOps: 1 } },
    "read/select.ts": { why: META, readers: { correctSpansOf: 1, deletionChangedAt: 1 } },
    "read/sources.ts": {
      why: "metadata blocks only, which no deletion lists; and a removed source's tombstone (removals): which tombstone cleared a block of it (removed_by, an address, never a body) and that tombstone's `target` (its reason), metadata",
      readers: { corrections: 1, removals: 2 },
    },
    "read/timeline.ts": { why: META, readers: { timelineInTx: 1 } },
    "schema/changed-since.ts": { why: META, readers: { switchedVersions: 1 } },
    "write/detect-premises.ts": { why: META, readers: { scopeOf: 1 } },
    "write/pipeline.ts": {
      why: `${META}; and ${SCHEMA_TEXT} (definitionsAt: the earlier versions of slots visibleSlots gave); and the candidate indices an item's events gave (nextCandidates): the addresses of their \`candidates/<k>\` blocks only, never a body, those a deletion lists or cleared included, since a removed candidate keeps its index`,
      readers: {
        definitionsAt: 1,
        replayBeforeResolving: 1,
        nextCandidates: 1,
      },
    },
    "write/premise-affected.ts": { why: META, readers: { inForceAt: 3 } },
    "write/premises.ts": { why: META, readers: { premisesStand: 1, reasonOf: 1 } },
    "write/reads.ts": {
      why: `${META}; and ${SCHEMA_TEXT} (readSlots: its own \`frozen_by IS NULL\`); and eventsAt's read when a deletion's or a cancellation's replay asks for pending blocks (includePendingDeletionBlocks, its callers listed below); deletionChanges: deletion events' \`results/*/target\` and \`target\`, metadata, as they are in a frozen slot; resettledOn: the \`rows/<k>\` of \`values.resettled\`, metadata; recordedCreation: the \`target\` of a row's writes and the \`recreated/<k>\` of deletions and cancellations, metadata`,
      readers: {
        recordedCreation: 2,
        readSlots: 1,
        eventsAt: 1,
        rowEvents: 1,
        svFromWrite: 1,
        deletionChanges: 2,
        resettledOn: 1,
      },
    },
    "write/deletion-external.ts": {
      why: "the deletion events a write missed, as L of the conflict criterion: deletion events' `results/*/target` naming the row (metadata), and the addresses of their `results/<k>/fields/*` blocks for it with whether a deletion lists or cleared them, never a value: a block a pending deletion lists is the one to find",
      readers: { deletionExternalChanges: 1, untrusted: 4 },
    },
    "write/receipt.ts": { why: META, readers: { readReceipt: 1 } },
    "write/receipt-taken.ts": {
      why: "a replayed receipt: the items' target blocks (metadata), and which of a row's blocks a deletion lists or has cleared, by path alone, never a body",
      readers: { takenOf: 1, takenWrites: 1 },
    },
    "write/resolve.ts": {
      why: META,
      readers: { liveIndices: 3, itemEvent: 1, itemVerFromOwn: 1, readResolution: 1 },
    },
    // A slot's schema text (SCHEMA_TEXT), with metadata beside it; where the slot is known not frozen.
    "ops/schema.ts": {
      why: `${SCHEMA_TEXT}: replay, only once opSlotFrozen found the hit draft's slot not frozen (a frozen one is not replayed, 04-contract §14); schemaDraft: its hit's \`target\`, metadata`,
      readers: { replay: 1, schemaDraft: 1 },
    },
    "ops/schema-change.ts": {
      why: `${SCHEMA_TEXT}: receiptOf and compiledOf, for a draft just written on a slot visibleSlots gave or replayed once ops/schema.ts opSlotFrozen found its slot not frozen; draftChangeInTx: the slot's \`policy\` and drafts' \`target\`, metadata`,
      readers: { compiledOf: 1, receiptOf: 1, draftChangeInTx: 2 },
    },
    "ops/schema-common.ts": {
      why: "schema text of a slot (compiled) of every slot, frozen ones included on purpose (numbering): the names in use and the next free table, rule and field numbers, which a frozen slot still holds; only names and IDs leave it, never a document",
      readers: { numbering: 1 },
    },
    "read/reads-list.ts": {
      why: "schema text of a slot (compiled) of the frozen slots, on purpose, and of the slot filtered by (tablesOf): every table ID they held in any version, a linked table they were created with included (catalog has no row for it), to leave out of the read audit what was read of them; only IDs leave the query, never a document; of a slot not frozen (everyTable: `frozen_by IS NULL`), the names its tables had in the versions that were in effect; only IDs and names leave the query",
      readers: { tablesOf: 1, everyTable: 1 },
    },
    "schema/migration-failure.ts": {
      why: `${SCHEMA_TEXT}: versionOf, for a migration's slot: a migration in progress refuses a whole slot's confirmation and a frozen slot takes no draft, so migration-build's build never meets a frozen one; migrationFailure is reached from read/pending.ts schemaChangeOf, past placeOf`,
      readers: { versionOf: 2 },
    },
    "ops/schema-resolve.ts": {
      why: `${SCHEMA_TEXT}: draftOf and readSchemaResolution, after placeOf found the item's slot among visibleSlots (resolveSchemaChangeInTx); itemsSuperseded, on a slot being switched (resolveSchemaChangeInTx, or migration-build, which a frozen slot never runs)`,
      readers: { draftOf: 5, readSchemaResolution: 3, itemsSuperseded: 1 },
    },
    "read/documents.ts": {
      why: `${SCHEMA_TEXT}: ruleTextsOf and draftDocument, for a slot its callers took from visibleSlots`,
      readers: { ruleTextsOf: 2, draftDocument: 3 },
    },
    "read/former.ts": {
      why: `${SCHEMA_TEXT}: formerVersions for slots its callers took from visibleSlots; enumValuesEver for the slot of the table read/query.ts found among visibleSlots; switchedVersionAt for the slot read/sql.ts found among visibleSlots`,
      readers: { formerVersions: 1, enumValuesEver: 1, switchedVersionAt: 2 },
    },
    "read/history.ts": {
      why: `${SCHEMA_TEXT}: droppedNamed, for slots among visibleSlots`,
      readers: { droppedNamed: 1 },
    },
    "read/version-then.ts": {
      why: `${SCHEMA_TEXT}: compiledAt, for slots read/history.ts and read/query.ts took from visibleSlots`,
      readers: { compiledAt: 1 },
    },
    "read/notices.ts": {
      why: `${SCHEMA_TEXT}: changedBetween, for a slot of visibleSlots`,
      readers: { changedBetween: 2 },
    },
    "read/pending.ts": {
      why: `${SCHEMA_TEXT}: itemDraft, for an item placeOf found among visibleSlots; the rest (ITEMS, resolvedOps, awaitingOf, changeCountsOf's item targets): metadata`,
      readers: { ITEMS: 1, resolvedOps: 1, awaitingOf: 2, itemDraft: 3, changeCountsOf: 1 },
    },
    "read/slots.ts": {
      why: `${SCHEMA_TEXT}: visibleSlots itself, its own \`frozen_by IS NULL\``,
      readers: { visibleSlots: 1 },
    },
  };

describe("the kernel reads the log's content through the one definition that hides pending blocks", () => {
  const files = sources(SRC);

  it("scans the kernel's source (a guard against scanning nothing)", () => {
    expect(files.length).toBeGreaterThan(100);
    expect(files.some((f) => relative(SRC, f) === "store/readable-content.ts")).toBe(true);
  });

  it("reads `log_content` itself only where the allow-list says, as many times as it says", () => {
    const problems: string[] = [];
    const found: Record<string, Record<string, number>> = {};
    for (const f of files) {
      const file = relative(SRC, f);
      const reads = rawReads(readFileSync(f, "utf8"));
      for (const r of reads) {
        found[file] = { ...found[file], [r.reader]: (found[file]?.[r.reader] ?? 0) + 1 };
      }
      const by = new Map<string, typeof reads>();
      for (const r of reads) by.set(r.reader, [...(by.get(r.reader) ?? []), r]);
      for (const [reader, rs] of by) {
        const allowed = ALLOWED[file]?.readers[reader] ?? 0;
        if (rs.length <= allowed) continue;
        const where = rs.map((r) => `  ${file}:${r.line}: ${r.text}`).join("\n");
        problems.push(
          `New direct read of \`log_content\` in ${file}, in ${reader} ` +
            `(${rs.length} there, ${allowed} allowed):\n${where}\n` +
            `Read it through READABLE_CONTENT (store/readable-content.ts) or readEvents, which ` +
            `hide a block a pending deletion lists. Only if it must see such a block, reads ` +
            `metadata blocks only, or reads a slot's schema text for a slot known not frozen, add it to ALLOWED in content-readers.test.ts with the reason.`,
        );
      }
    }
    for (const [file, { readers }] of Object.entries(ALLOWED)) {
      for (const [reader, n] of Object.entries(readers)) {
        const has = found[file]?.[reader] ?? 0;
        if (has < n) {
          problems.push(
            `${file} ${reader} reads \`log_content\` directly ${has} times, ${n} allowed: ` +
              "lower it in ALLOWED (content-readers.test.ts), or take it off.",
          );
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it("reads some events' blocks by `log_content`'s key, one event at a time, not by a list of `seq`", () => {
    // `log_content` is analyzed from a small sample, so the planner's estimate of the blocks a list of
    // events has can be off by orders of magnitude, and with a long list it scans the whole table
    // (store/readable-content.ts `readableContentOf`). An SQL literal reading `log_content`, itself or
    // through READABLE_CONTENT, with a `seq = ANY (…)` or `seq IN (…)` condition (PostgreSQL turns
    // an IN list into `= ANY`) is such a read, unless BY_LIST_ALLOWED names its reader.
    //
    // One string or template literal at a time: SQL put together from separate literals, or from a
    // variable, is not seen.
    const problems: string[] = [];
    for (const f of files) {
      const file = relative(SRC, f);
      const c = code(readFileSync(f, "utf8"));
      const decls = [...c.matchAll(DECL)].map((m) => ({ at: m.index, name: m[1] ?? m[2] ?? "" }));
      for (const lit of literals(c)) {
        const reads = RAW_READ.test(lit.text) || /\$\{\s*READABLE_CONTENT\s*\}/.test(lit.text);
        RAW_READ.lastIndex = 0;
        if (!reads || !byList(lit.text)) continue;
        const reader = decls.filter((d) => d.at < lit.at).at(-1)?.name ?? "(top level)";
        if (BY_LIST_ALLOWED.includes(`${file} ${reader}`)) continue;
        problems.push(`${file}:${c.slice(0, lit.at).split("\n").length} (${reader})`);
      }
    }
    expect(
      problems,
      "use readableContentOf (or rawContentOf, a direct read) from store/readable-content.ts",
    ).toEqual([]);
  });

  it("only a deletion's or a cancellation's replay asks rowEvents for pending blocks", () => {
    // Every source file of the packages, tests and fixtures included: a call passing the option
    // with `true` is named here, by file and the top-level declaration it is in.
    const ROOT = join(SRC, "..", "..");
    const all = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
        const p = join(dir, e.name);
        if (e.isDirectory()) return e.name === "node_modules" || e.name === "dist" ? [] : all(p);
        return e.name.endsWith(".ts") ? [p] : [];
      });
    const files = readdirSync(ROOT, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .flatMap((e) => {
        const src = join(ROOT, e.name, "src");
        return existsSync(src) ? all(src) : [];
      });
    const found: string[] = [];
    for (const f of files) {
      const text = readFileSync(f, "utf8");
      // Few files name the option: stripping the comments of every other one took most of the time.
      if (f === import.meta.filename || !text.includes("includePendingDeletionBlocks")) continue;
      const c = code(text);
      // A test case counts as a declaration here, named by its title.
      const decls = [...c.matchAll(DECL), ...c.matchAll(/^\s*it\(\s*"([^"]+)"/gm)]
        .map((m) => ({ at: m.index, name: m[1] ?? m[2] ?? "" }))
        .sort((x, y) => x.at - y.at);
      for (const m of c.matchAll(/\bincludePendingDeletionBlocks\s*:\s*true\b/g)) {
        const reader = decls.filter((d) => d.at < m.index).at(-1)?.name ?? "(top level)";
        const line = c.slice(0, m.index).split("\n").length;
        found.push(`${relative(ROOT, f)} ${reader} (line ${line})`);
      }
    }
    const names = found.map((x) => x.replace(/ \(line \d+\)$/, ""));
    const unlisted = found.filter((_, k) => !PENDING_REPLAYS.includes(names[k] as string));
    expect(
      unlisted,
      "a new call asks for pending blocks: only a deletion's or a cancellation's replay may, " +
        "named in PENDING_REPLAYS with why it must see them",
    ).toEqual([]);
    expect([...names].sort()).toEqual([...PENDING_REPLAYS].sort());
  });

  it("readEvents goes through the same definition", () => {
    const log = code(readFileSync(join(SRC, "log/log.ts"), "utf8"));
    const body = log.slice(log.indexOf("export async function readEvents"));
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the source text, not a template
    expect(body.slice(0, body.indexOf("\n}\n"))).toContain("${READABLE_CONTENT}");
  });

  it("the pattern sees what it is for", () => {
    const n = (t: string) => rawReads(t).length;
    expect(n("`SELECT body FROM log_content WHERE seq = $1`")).toBe(1);
    expect(n("`SELECT 1 FROM log_events e\n JOIN log_content c ON c.seq = e.seq`")).toBe(1);
    expect(n("`SELECT body FROM\n  log_content WHERE seq = $1`")).toBe(1);
    expect(n("'select body from log_content'")).toBe(1);
    // Quoted, qualified by the schema, or both, and with ONLY.
    expect(n('`SELECT body FROM "log_content" c WHERE seq = $1`')).toBe(1);
    expect(n("`SELECT body FROM public.log_content WHERE seq = $1`")).toBe(1);
    expect(n('`SELECT body FROM "public"."log_content" c`')).toBe(1);
    expect(n("`SELECT 1 FROM log_events e JOIN public . log_content c ON c.seq = e.seq`")).toBe(1);
    expect(n("`SELECT body FROM ONLY log_content`")).toBe(1);
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the source text, not a template
    expect(n("`SELECT body FROM ${READABLE_CONTENT} c`")).toBe(0);
    expect(n("`DELETE FROM log_content WHERE seq = $1`")).toBe(0);
    expect(n("`SELECT 1 FROM log_content_index`")).toBe(0);
    expect(n('`SELECT 1 FROM "log_content_index"`')).toBe(0);
    expect(n("`SELECT 1 FROM public.log_content_index`")).toBe(0);
    expect(n("// read from log_content here")).toBe(0);
    // Format 5's table, read by the step to format 6 alone, and a table of another name.
    expect(n("`SELECT body FROM content WHERE seq = $1`")).toBe(0);
    expect(n("`SELECT body FROM my_log_content`")).toBe(0);
    expect(
      rawReads("const a = 1;\nexport async function f() {\n  q(`SELECT 1 FROM log_content`);\n}"),
    ).toEqual([{ reader: "f", line: 3, text: "q(`SELECT 1 FROM log_content`);" }]);
  });
});
