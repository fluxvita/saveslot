// Test helpers of the kernel for other packages' tests (store-pglite): hand-written events, the
// anchor store conformance cases, the judged scenarios of the comparison, the events of judged
// logs, and the write pipeline with identifiers chosen by the test. Source only (not built); only
// test files may import it.

export { matchPath } from "@fluxvita/saveslot-contract-core";
// `keymatch@1`, for models that work out the keys written alike on their own.
export { matchKey } from "@fluxvita/saveslot-schema-core";
export { writeChangeForTests } from "./apply/apply.ts";
// Rows held to the log, whole (store-pglite compare-with-log.test).
export { compareRowsIn, type RowCompared } from "./apply/compare.ts";
export { withConfirmations } from "./apply/confirmation.fixture.ts";
// A deletion's replay of one row, and which blocks are data blocks (09 §5), for the positions'
// checks on a real log.
export { decisionsOver } from "./apply/confirmation.ts";
// What the applying of a tombstone does to the entity key index after it clears blocks, on its own
// (store-pglite entity-keys.test).
export { entityKeysAfterClear } from "./apply/entity-keys.ts";
export { eraseStretch, eraseStretchIn } from "./apply/erase.ts";
// A row as the log gives it, held to the tables of a sound store (store-pglite
// testing/settles-from-log.fixture).
export { rowsFromLog, settleFromLog } from "./apply/from-log.ts";
// The kernel's index set of a base table, for checks of an upgrade and a switch on a store
// (store-pglite format-6-upgrade.test).
export { indexSet } from "./apply/indexes.ts";
export { startMigrationForTests } from "./apply/migration.fixture.ts";
// Whether apply takes a live write's recomputed partitions: the recheck the test backend turns on,
// how many it took, and the choice itself.
export {
  recomputedTaken,
  setRecheckRecomputed,
  takeRecomputed,
} from "./apply/recomputed.ts";
export { slotVersions } from "./apply/shapes.ts";
export * from "./apply/slot.fixture.ts";
// What a replay takes for cleared since a switch, asked of a log directly (store-pglite
// delete-omitted-checksum.test).
export { clearedSinceSwitch } from "./apply/unchecked-rebuilds.ts";
// The states of a target at a version position, and their comparison.
// The block model of a row's deletions: each one's list of positions by 09 §3.5 rule 1, apart from
// the delete operation's code (store-pglite testing/delete-log-check.fixture.ts).
export { type Block, BlockModel } from "./delete/blocks.fixture.ts";
export { entriesLeftBehind } from "./delete/left-in-entries.ts";
export { valuesLeftBehind } from "./delete/left-values.ts";
export { oldPlanForTests } from "./delete/positions.ts";
export {
  cancellationReplayForTests,
  DeletionSessionForTests,
  deletionReplayForTests,
  ListedUnknownForTests,
  restatedAloneForTests,
} from "./delete/replay.fixture.ts";
export { premiseDelta, stateAt, targetDelta } from "./delta/index.ts";
// One judgement on a state, for a test asking what a decision would do now.
// A row's state as a reader sees it, apart from what the preview works out of it.
export { judgeOp, view } from "./judge/index.ts";
export { confirmFirstCreationForTests } from "./judge/judge.ts";
export { removalOwnDepsOnlyForTests } from "./judge/others.ts";
export { writeBackGiversOnlyForTests, writeBackRegistrarsOffForTests } from "./judge/revert.ts";
export {
  type Decision,
  deletedContributions,
  type Judged,
  judged,
  scenario,
  shape,
} from "./judge/scenarios.fixture.ts";
export { constantsNamedForTests, RowState } from "./judge/state.ts";
// Which judged steps give a row a new version, as the version table has it.
export { cellsOf, givesVersion, seenAsVersions, versionsOf } from "./judge/versions.fixture.ts";
export { unsupportedProvider } from "./linked/provider.fixture.ts";
// The paths every event of a type has (09 §5): a block not among them is optional, and verify
// cannot tell it went missing (store-pglite format-6-log-tables.test).
export { requiredPaths } from "./log/verify.ts";
export { changedSince, compareWithLog, type RowFound } from "./ops/compare-with-log.ts";
export { versionsAt } from "./ops/deletion.ts";
export { DAY_BLOCKS, unsaidDaysOffForTests } from "./ops/deletion-days.ts";
// A deletion plan's rows as a preview gives them (04-contract-types `DeletionRowResult`).
export { previewRows } from "./ops/deletion-plan.ts";
export { fillsNotFollowedForTests } from "./ops/filled-rows.ts";
// What `log.reconcile` compares of each table's structure, read for the whole store (store-pglite
// reconcile-catalog.test).
export { catalogOf } from "./ops/reconcile-log.ts";
// The restore's step 4 in the registry's order alone, as before its order search: the events a
// restore it accepts appends compared with the search's (store-pglite delete-cancel-successor).
export { registerActors } from "./ops/register-actors.fixture.ts";
export { ORDERS_TRIED, restoreOrderSearchForTests } from "./ops/restore-deletions.ts";
// An item's entries as its events give them (tests check a detail against them).
// What limits cancelling each deletion, for the plans of its reads (store-pglite cancel-limit-plan.test).
export { cancelLimits } from "./pending/cancellable-until.ts";
export { actorsNow, itemEntries } from "./pending/index.ts";
// The pending deletions read once in a transaction that pins them (store-pglite
// pending-targets-pin.test).
export { pinPendingTargets, readPendingTargets } from "./pending/pending-targets.ts";
export { CREATIONS_SQL } from "./read/changes.ts";
// `sql` in a transaction, for tests that wrap the transaction to see the statements it is given.
export { type LookupInput, type LookupOutput, lookupInTx } from "./read/lookup.ts";
// `query`'s order in SQL, held to `cmpKeys` (store-pglite order-sql.prop).
export {
  afterKeysSql,
  type KeyValue,
  orderBySql,
  rowAfterSql,
  type SqlKey,
  type SqlKeyType,
} from "./read/order-sql.ts";
// `query` in a transaction, with the hook to read the state after an operation as a later page
// does (tests compare it with the first page's path).
export { type QueryInput, queryInTx } from "./read/query.ts";
export { cmpKeys, type KeySpec } from "./read/rows.ts";
export { Params } from "./read/select.ts";
export { type SqlInput, type SqlOutput, sqlInTx } from "./read/sql.ts";
export { decodeColumns } from "./request/index.ts";
export {
  type AsGivenCheck,
  asGivenDiffers,
  checkRowsAsGiven,
} from "./row-as-given.fixture.ts";
export { keptRulesUncheckedForTests } from "./schema/compile-change.ts";
export * from "./store/anchor-conformance.fixture.ts";
export { scratchAnchorStore } from "./store/anchor-scratch.fixture.ts";
export { type KernelCatalog, kernelCatalog } from "./store/kernel-catalog.fixture.ts";
// An operation's events and their blocks, as receipts read them (store-pglite receipt-blocks.test).
export {
  READABLE_CONTENT,
  rawContentOf,
  readableContentOf,
} from "./store/readable-content.ts";
export { restoreHistory } from "./store/restore-point.ts";
export { versionOps } from "./store/version-ops.ts";
// A store of format 6 taken back to the shape of format 5, for the step from 5 to 6 on either
// backend (store-pglite, store-postgres).
export { toFormat5InTx } from "./upgrade/format-5.fixture.ts";
export { toFormat6InTx } from "./upgrade/format-6.fixture.ts";
export { toFormat7InTx } from "./upgrade/format-7.fixture.ts";
export { fromFormat8InTx, toFormat8InTx } from "./upgrade/format-8.fixture.ts";
export { activity7To8 } from "./upgrade/format-8-activity.ts";
export { MARK_CAP, recordMarks } from "./write/affected-reads.ts";
export { failPremiseDetectionForTests } from "./write/detect-premises.ts";
export {
  createKeyCache,
  entitiesByKey,
  existingKeys,
  keyOf,
  similarKeys,
} from "./write/keys.ts";
export {
  entitiesByKeyWhole,
  existingKeysWhole,
  keyOfWhole,
  similarKeysWhole,
  tableKeys,
} from "./write/keys-whole.fixture.ts";
// The literal checker, for tests holding a write's literal blocks to it.
export { checkLiteral, indexEvidence } from "./write/literal.ts";
export {
  asWritten,
  eventsOfRequest,
  eventsOfSteps,
  FIRST_OP,
  judgeStateFromLog,
  type LoggedEvent,
} from "./write/log.fixture.ts";
// A compiled table's shape, for tests that read a row's state back from the log. The message of the
// refusal on a row a deletion touched whose items differ from the source table (store-pglite
// `expectNoGuard`, delete-op.test).
export {
  loadRow,
  proposalOwnDepsOnlyForTests,
  ROW_AS_READ_DIFFERS,
  ROW_WAITS_FOR_DELETION,
  type WriteInput,
  writeInTx,
} from "./write/pipeline.ts";
export { tableShape } from "./write/plan.ts";
// A write's `premise_affected` with a visibility of its own (tests pin the rows not listed).
export { premiseAffected } from "./write/premise-affected.ts";
export { premiseFanInLimitForTests } from "./write/premises.ts";
export { BLOCKS_OF_EVENTS_SQL, rowEvents } from "./write/reads.ts";
export { operationEvents } from "./write/receipt.ts";
export { replayedReader, targetStateOf } from "./write/replayed-state.ts";
export { resolveInTx, revertEntriesOf } from "./write/resolve.ts";
export { readRowRecords } from "./write/row-as-given.ts";
export { judgeAsWrittenForTests, rowRecords } from "./write/row-replay.ts";
