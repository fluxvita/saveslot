// The viewer's own texts (its shell, pages and drawers), over those of the Artifact components, whose
// formatting it uses as they are. All formatted output is plain text (never HTML or Markdown).

import type {
  Actor,
  Decision,
  DeletionRowResultCode,
  ItemStatus,
  ItemType,
  NOT_DELETED_KINDS,
  PrincipalVia,
  ReadOperation,
  RefusedDecision,
  SHORTER_REASONS,
  WhereOp,
} from "@fluxvita/saveslot-contract";
import {
  type UiStrings,
  getStrings as uiStrings,
  type ViewerLocale,
} from "@fluxvita/saveslot-ui/i18n";
import { ASKED_EN, ASKED_ZH, type AskedStrings } from "./i18n-asked.ts";
import { BROWSE_EN, BROWSE_ZH, type BrowseStrings } from "./i18n-browse.ts";
import { PICTURE_EN, PICTURE_ZH, type PictureStrings } from "./i18n-picture.ts";
import { SHARED_EN, SHARED_ZH, type SharedStrings } from "./i18n-shared.ts";

export * from "@fluxvita/saveslot-ui/i18n";

export interface ViewerStrings extends UiStrings {
  // Shell & Navigation
  appTitle: string;
  navAria: string;
  navSlots: string;
  navPending: string;
  navArtifacts: string;
  navReads: string;
  navConnections: string;
  workbench: string;
  openWorkbench: string;
  backToList: string;
  backToSlots: string;
  modeLocal: string;
  modeServer: string;
  signOut: string;
  signingOut: string;
  help: string;
  themeLight: string;
  themeDark: string;
  toggleTheme: string;
  toggleLanguage: string;
  moreActions: string;
  retry: string;
  close: string;

  // Auth & Errors
  signedOutTitle: string;
  sessionExpiredNote: string;
  /** The person signed out in this browser. */
  youSignedOut: string;
  youSignedOutNote: string;
  signInBtn: string;
  signingInRedirect: string;
  localSignedOutDesc: string;
  localOpenCmd: string;
  codeUsedTitle: string;
  codeUsedLocalDesc: string;
  codeUsedServerDesc: string;
  codeInvalidTitle: string;
  codeInvalidDesc: (reason?: string) => string;
  restartSignIn: string;
  originErrorTitle: string;
  originErrorDesc: string;
  genericErrorTitle: string;
  notFoundTitle: string;
  notFoundDesc: string;

  // Browsing: Slots & Tables (0.6.0, #639)
  slotsHeading: string;
  slotsSubtitle: string;
  slotsEmptyTitle: string;
  slotsEmptyDesc: string;
  slotRowsCount: (n: number) => string;
  slotTablesCount: (n: number) => string;
  slotPendingCount: (n: number) => string;
  slotSchemaVer: (sv: number) => string;
  slotReadOnlyBadge: string;
  slotTablesHeading: string;
  slotArtifactsHeading: string;
  slotNoTables: string;
  slotNoArtifacts: string;
  loadMore: string;
  tableKindBase: string;
  tableKindDerived: string;
  tableKindLinked: string;
  tableTabFields: string;
  tableTabRecords: string;
  /** The record page on the browser tab: its heading is an identifier. */
  rowDetailHeading: string;
  tableNoFields: string;
  fieldColName: string;
  fieldColType: string;
  fieldColConstraints: string;
  fieldColDescription: string;
  fieldRequired: string;
  fieldUnit: (unit: string) => string;
  fieldRange: (min?: string, max?: string) => string;
  fieldRef: (target: string) => string;
  fieldExamples: (items: string[]) => string;
  tableTimeEvent: (field: string) => string;
  tableTimeState: (granularity: string) => string;
  tableTimeNone: string;
  tableEntityKey: string;
  tableExternalKey: string;
  tableDuplicateKeys: string;
  tableTogether: string;
  tableDerivedRule: string;
  tableDependsOn: string;
  tableLinkedProvider: string;
  tableLinkedUnavailable: string;
  tableTimeRange: string;
  tableScaleLarge: string;
  tableScaleBeyond: string;
  tableDescribedBy: (actor: string, sv: number) => string;

  readsHeading: string;
  readsSubtitle: string;
  readsSelfNotice: string;
  readsCoveredSince: (at: string) => string;
  readsConnectionFilter: string;
  readsAllReaders: string;
  readsConnectionsMissing: string;
  readsSlotsMissing: string;
  /** With a slot chosen: what `reads.list` cannot tell the slots of (04-contract §17). */
  readsSlotNotice: string;
  readsDropped: string;
  /** What a reader is called beside its name, by its kind, every kind given; a connection is by its name. */
  readsActorKind: Record<Actor["kind"], string | undefined>;
  readsSelfcheck: string;
  readsSource: string;
  readsArtifact: string;
  readsArtifactTrial: string;
  readsTask: string;
  readsEmptyTitle: string;
  readsEmptyDesc: string;
  connectionsHeading: string;
  connectionsSubtitle: string;
  connectionsShowInactive: string;
  manageSending: string;
  connectionRevoke: string;
  connectionRevokeAsk: (name: string) => string;
  connectionRevoked: (name: string) => string;
  connectionRename: string;
  connectionNewName: string;
  connectionRenameHint: string;
  connectionRenamed: (from: string, to: string) => string;
  connectionNarrow: string;
  connectionNarrowAsk: (name: string) => string;
  connectionNarrowFromAll: string;
  connectionNarrowKeep: string;
  connectionNarrowNone: string;
  /** Before the command that gives a slot back. */
  connectionNarrowDeleting: string;
  connectionNarrowRefused: string;
  connectionNarrowed: (name: string) => string;
  /** A person's operations that wait for confirmation elsewhere (13-web-viewer/05-browsing §11). */
  asked: AskedStrings;
  browse: BrowseStrings;
  /** Sharing an Artifact (13-web-viewer/05-browsing §13). */
  shared: SharedStrings;
  picture: PictureStrings;
  slotRemove: string;
  slotRemoveAsk: (slot: string) => string;
  slotRemoveArtifacts: string;
  slotRemoveConnections: string;
  slotRemoved: (slot: string) => string;
  /** An instant with the time zone it is in. */
  timeInZone: (time: string, zone: string) => string;
  slotRemoveNotEmpty: string;
  connectionsEmptyTitle: string;
  connectionsEmptyDesc: string;
  connectionScopes: string;
  connectionSlots: string;
  /** One issued soon after signing in, with no confirmation (`issued_via`), and whether it is in use. */
  connectionRecentLogin: (inUse: boolean) => string;
  connectionAllSlots: string;
  connectionNoSlots: string;
  connectionLastUsed: string;
  connectionNoUse: string;
  connectionLastActivity: string;
  connectionCreated: string;
  connectionRevokedAt: string;
  readsOperations: Readonly<Record<ReadOperation, string>>;
  readsRows: (n: number) => string;
  readsMoreRows: (n: number) => string;
  readsVersion: (seq: number) => string;
  readsWholeTable: (table: string, pos: number) => string;
  readsFetched: (n: number) => string;
  connectionStates: Readonly<Record<"revoked" | "disabled", string>>;
  connectionVia: Readonly<Record<PrincipalVia, string>>;

  pendingHeading: string;
  pendingSubtitle: string;

  // Records browsing, marks, row detail, history, sources, activity (PR 2 of #639)
  recordsFilterHeading: string;
  recordsAddFilter: string;
  recordsRemoveFilter: string;
  recordsApplyFilters: string;
  recordsClearFilters: string;
  recordsFilterField: string;
  recordsFilterOp: string;
  recordsFilterValue: string;
  recordsFilterUnit: string;
  recordsFilterValueListHint: string;
  recordsFilterInvalid: string;
  recordsFilterNullTrue: string;
  recordsFilterNullFalse: string;
  recordsCursorExpiredNotice: string;
  recordsEmptyTitle: string;
  recordsEmptyDesc: string;
  recordsPageSummary: (page: number, total: number) => string;
  recordsPageSize: string;
  recordsPrevPage: string;
  recordsNextPage: string;
  recordsColId: string;
  recordsColValidFrom: string;
  recordsColValidTo: string;
  recordsColMarks: string;
  recordsColAction: string;
  recordsOpenRow: string;
  recordsDerivedNoRowLink: string;
  recordsPartialDeletedNotice: string;
  recordsLinkedWindowNotice: (hours: number) => string;
  recordsLinkedFilteredNotice: (n: number) => string;
  recordsWhereOpLabels: Record<WhereOp, string>;
  recordsVerLabel: (ver: string) => string;
  recordsChangedBy: (actor: string) => string;

  markDisputed: (fields: string[]) => string;
  markAwaiting: (fields: string[], isRevert: boolean, isRevoke: boolean) => string;
  markFlagged: (reason: string) => string;
  markCorrected: string;
  markRevoked: string;
  markPossiblyAffected: string;
  markPartiallyDeleted: string;
  /** In place of a value a deletion took. */
  valueDeleted: string;
  valueDeletedHint: string;
  markPendingDeletion: string;
  markDanglingRef: (field: string, state: "revoked" | "deleted") => string;
  markPremiseChanged: (table: string) => string;
  markPremiseChangedHidden: string;
  markPremiseChangedTotal: (total: number, shown: number) => string;
  markComputedAtRead: string;
  markLinked: string;
  inputMarksPrefix: string;
  inputMarkDisputed: (n: number) => string;
  inputMarkAwaiting: (n: number) => string;
  inputMarkFlagged: (n: number) => string;
  inputMarkPremiseChanged: (n: number) => string;
  inputMarkItemsLabel: string;

  rowTabValues: string;
  rowTabHistory: string;
  rowHistoryTimeline: string;
  rowHistoryAsOf: string;
  rowSegmentHeading: (from: string, to: string) => string;
  rowFieldColValue: string;
  rowFieldColMeta: string;
  rowLevelLabel: (level: string) => string;
  rowLiteralLabel: (literal: string) => string;
  rowRefSummaryLabel: string;
  rowPremisesHeading: string;
  rowPremiseHidden: (state: string) => string;
  rowPremiseVisible: (table: string, state: string, seen: string) => string;
  rowNoHistory: string;
  rowLinkedNoHistory: string;
  rowHistoryDroppedFields: string;
  rowHistoryPartialDeleted: string;
  rowHistorySources: string;
  rowHistoryReadsHeading: string;
  rowHistoryViaResolve: (decision: string) => string;
  rowHistoryViaDeletion: (action: string) => string;
  rowHistoryViaUndo: (seq: number) => string;
  rowHistoryViaSchema: (sv: number) => string;
  rowHistoryBefore: string;
  rowHistoryAfter: string;
  rowHistoryNoValue: string;
  rowHistoryUncovered: string;
  rowHistoryRemoved: string;
  rowHistoryExistence: string;
  rowHistoryRecordRevoked: string;
  rowHistoryRecordRestored: string;
  rowHistoryPremises: string;
  rowHistoryAsOfInputLabel: string;
  rowHistoryAsOfInputPlaceholder: string;
  rowHistoryAsOfValidAtLabel: string;
  rowHistoryAsOfApply: string;
  rowHistoryAsOfMeta: (seq: number, recordedAt?: string) => string;
  rowHistoryAsOfInvalid: string;
  rowHistoryAsOfEmpty: string;
  rowHistoricalBadge: string;
  rowInspectSeq: (seq: number) => string;

  sourceDrawerTitle: string;
  sourceKindLabel: string;
  sourceLevelLabel: string;
  sourceRecordedAt: string;
  sourceStatedAt: string;
  sourceActor: string;
  sourceCorrectionBadge: string;
  sourceTextHeading: string;
  sourceFileHeading: string;
  sourceFileSize: (bytes: number) => string;
  sourceFileSha256: string;
  sourceFileOrigin: string;
  sourceFileExcerpt: string;
  sourceProducedHeading: string;
  sourceProducedTruncated: (shown: number, total: number) => string;
  sourceProducedRole: (role: "value" | "operation" | "interval") => string;
  sourceNoProduced: string;
  sourceDeletionPending: (until: string) => string;
  sourceDeletionUncancellable: (erasedAt: string) => string;
  sourceDeletionOverdue: (endedAt: string) => string;
  sourceDeletionRemoved: (at: string, reason: string) => string;
  sourceViewPendingItem: string;
  sourceNotFound: string;

  activityNewDataBanner: string;
  activityRefreshBtn: string;
  activityRestoredBanner: string;

  // Pending items & privacy deletion (PR 3 of #639)
  pendingListNotice: string;
  pendingStatusFilterLabel: string;
  pendingTypeFilterLabel: string;
  pendingSlotFilterLabel: string;
  pendingAllTypes: string;
  pendingStatusAll: string;
  pendingStatusLabels: Record<ItemStatus, string>;
  pendingTypeLabels: Record<ItemType, string>;
  pendingDecisionLabels: Record<Decision, string>;
  pendingSummaryFields: (fields: string[]) => string;
  pendingSummaryWholeRow: string;
  pendingSummaryChanges: (n: number) => string;
  pendingSummaryDeletion: (sources: number, rows: number, derived: number) => string;
  pendingEmptyTitle: string;
  pendingEmptyDesc: string;
  pendingOpenDetail: string;
  pendingBadgeBlocked: string;
  pendingBadgeOverdue: string;
  pendingBadgeUserSessionOnly: string;
  pendingBackToList: string;
  pendingItemVerLabel: string;
  pendingReasonLabel: string;
  pendingOpenedByLabel: string;
  pendingOpenedAtLabel: string;
  pendingTargetLabel: string;
  pendingUnitLabel: string;
  pendingBlockedBanner: (expiresAt: string) => string;
  pendingRefusedBanner: (r: RefusedDecision) => string;
  pendingSwitchBlockedBanner: (expiresAt: string) => string;
  pendingSourceDeletionLost: (tables: string) => string;
  pendingResolveSourceDeletionLost: (tables: string) => string;
  pendingBlockedDeletionsLabel: string;
  pendingBlockedOpen: (n: number) => string;
  pendingOverdueBanner: (expiresAt: string) => string;
  pendingResolvedBanner: (decision: string, actor: string, at: string, seq: number) => string;
  pendingExecutedBanner: (reason: string, at: string, seq: number) => string;
  pendingSupersededBanner: (reason: string, at: string, by?: number) => string;
  pendingMismatchBanner: string;
  pendingMismatchReviewAck: string;
  pendingMismatchConfirmHint: string;
  pendingClosedErrorBanner: (detail: string) => string;
  pendingReadFirstBanner: string;
  pendingForbiddenBanner: string;
  pendingResolveSuccessBanner: (decision: string, itemVer: string) => string;
  pendingResolveSuccessCancelled: (rowsCount: number) => string;
  pendingResolveSuccessSchema: (sv: number) => string;
  pendingResolveSchemaNotSwitched: (
    state: string | undefined,
    progress?: { readonly done: number; readonly total: number },
  ) => string;
  pendingResolveSchemaFailure: (
    table: string,
    field: string,
    row: string,
    reason: string,
  ) => string;
  pendingUnknownDecisionsHint: (decisions: readonly string[]) => string;
  pendingActionsHeading: string;
  pendingNoteLabel: string;
  pendingNotePlaceholder: string;
  pendingSubmitting: string;
  pendingNoActionsAvailable: string;
  pendingUserSessionOnlyTitle: string;
  pendingUserSessionOnlyDesc: (decisions: string[], local: boolean) => string;
  pendingServerConfirmBtn: string;
  pendingServerConfirmUnavailable: string;
  pendingLocalCommandHint: string;
  pendingCopyCommand: string;
  pendingCopiedCommand: string;
  pendingAwaitingProposalHeading: string;
  pendingAwaitingCurrentHeading: string;
  pendingAwaitingImpactHeading: string;
  pendingProposalRevoke: string;
  pendingProposalRevert: (seq: number, includeLater: boolean) => string;
  pendingImpactOverwritten: string;
  pendingImpactFilledGaps: string;
  pendingImpactReverted: string;
  pendingImpactReferrers: string;
  pendingConflictEffectiveHeading: string;
  pendingConflictCandidatesHeading: string;
  pendingConflictPreviousHeading: string;
  pendingConflictRevertedByPrevious: string;
  pendingDroppedFields: (fields: string) => string;
  pendingConflictSelectCandidate: (name: string) => string;
  pendingConflictCandidateSelected: string;
  pendingConflictCandidateHeader: (name: string) => string;
  pendingConflictNoExists: string;
  pendingFlaggedKeysHeading: string;
  pendingFlaggedRelatedHeading: string;
  pendingSchemaDraftLabel: string;
  pendingSchemaTargetSv: (fromSv: number, toSv: number) => string;
  pendingSchemaChangesHeading: string;
  pendingSchemaRenamedFrom: (fromName: string) => string;
  pendingSchemaDestructive: string;
  pendingSchemaIncompatible: string;
  pendingSchemaAuto: string;
  pendingSchemaNeverWritten: string;
  pendingSchemaImpactHeading: string;
  pendingSchemaRowsAffected: (n: number) => string;
  pendingSchemaDerivedChanged: string;
  pendingSchemaEstimatedSec: (sec: number) => string;
  pendingSchemaTrialSummary: (rows: number, failed: number) => string;
  pendingSchemaMigrationHeading: string;
  pendingMigrationState: (state: string) => string;
  pendingDeletionGraceHeading: string;
  pendingDeletionCountdownLabel: string;
  pendingDeletionAbsoluteDeadline: (at: string) => string;
  pendingDeletionGraceEndedNote: string;
  /** What takes the way back away before the grace period ends. */
  deletionCancelCondition: string;
  /** Another deletion ends the way back sooner; its link follows. */
  deletionCancelSooner: string;
  /** That other one is due, and the service has not said yet that it was carried out; its link follows the second. */
  deletionLimitDue: string;
  deletionLimitDueOther: string;
  deletionErasedAt: (at: string) => string;
  deletionUncancellable: string;
  /** Its link follows. */
  deletionUncancellableErased: string;
  deletionUncancellableWritten: string;
  deletionCancelFirst: string;
  deletionStillPending: string;
  /** A cancellation did not go through. */
  deletionNotCancelled: (at: string) => string;
  deletionCancelOthers: (until: string | undefined) => string;
  /** Before the rows a cancellation brought back that another deletion had taken. */
  deletionRowsCameBack: string;
  deletionDue: (at: string) => string;
  /** After `deletionDue`, where its way back ends sooner, or has ended. */
  deletionDueSooner: (until: string) => string;
  deletionDueUncancellable: string;
  pendingDeletionSourcesHeading: string;
  pendingDeletionRowsHeading: string;
  pendingDeletionTruncated: (shown: number, total: number) => string;
  pendingDeletionStatesHeading: string;
  pendingDeletionUnmanagedBackup: string;
  pendingDeletionDeferredNextStart: string;
  pendingPartialDeletedNote: string;

  sourceDeleteAction: string;
  privacyDeleteTitle: string;
  privacyDeleteScopeNote: string;
  privacyDeleteTotals: (sources: number, rows: number, derived: number) => string;
  privacyDeleteGraceNote: string;
  privacyDeleteHandleExpires: (at: string) => string;
  privacyDeleteLocalDeferred: string;
  privacyDeleteAffectedSources: string;
  privacyDeleteAffectedRows: string;
  privacyDeleteAffectedArtifacts: string;
  privacyDeleteArtifactsNote: string;
  privacyDeleteOtherEffects: string;
  privacyDeleteNotDeleted: string;
  privacyDeleteConfirmBtn: string;
  privacyDeleteConfirmUpdatedBtn: string;
  privacyDeleteConfirming: string;
  privacyDeleteOutdatedBanner: string;
  privacyDeleteReviewAck: string;
  privacyDeleteRefusedBanner: (code: string, reason?: string, kind?: string) => string;
  privacyDeleteRefusedDeletionsLabel: string;
  privacyDeleteUnsupportedBanner: (kind?: string) => string;
  privacyDeleteUnsupportedItemsLabel: string;
  privacyDeleteExpiredBanner: string;
  privacyDeleteExecutedBanner: (itemId: string) => string;
  privacyDeleteReplayedBanner: string;
  privacyDeleteRefreshPreview: string;
  privacyDeleteReceiptTitle: string;
  privacyDeleteReceiptDesc: (itemId: string) => string;
  privacyDeleteCancelBtn: string;
  privacyDeleteCancelling: string;
  privacyDeleteCancelledBanner: string;
  privacyDeleteGraceExpiredBanner: string;
  privacyDeleteShowMoreRows: (remaining: number) => string;
  privacyDeleteRowResultLabels: Record<DeletionRowResultCode, string>;
  /** A row that exists only after the deletion (`absent_before`). */
  privacyDeleteRowComesBack: string;
  privacyDeleteNotDeletedLabels: Record<(typeof NOT_DELETED_KINDS)[number], string>;
  privacyDeleteRemovesOthersHeading: string;
  privacyDeleteRemovesOthersNote: string;
  privacyDeleteRemovesOthersWriters: (writers: readonly string[]) => string;
  privacyDeleteGoesBack: (field: string, value: string) => string;
  privacyDeleteReappears: (periods: string) => string;
  privacyDeleteHistoryHeading: string;
  privacyDeleteHistoryNote: string;
  privacyDeleteHistoryValuesStay: string;
  privacyDeleteShorterHeading: string;
  privacyDeleteShorterNote: string;
  privacyDeleteShorterFirst: (shown: number, total: number) => string;
  privacyDeleteShorterLost: (period: string, reason: string) => string;
  privacyDeleteShorterReasons: Record<(typeof SHORTER_REASONS)[number], string>;
  privacyDeleteShorterLeft: (periods: string) => string;
  privacyDeleteShorterNoneLeft: string;
  privacyDeleteShorterConstant: string;
  privacyDeleteOverriddenHeading: string;
  privacyDeleteOverriddenNote: string;
  privacyDeleteOverriddenBy: (decision: string) => string;
  privacyDeleteNowEffectiveHeading: string;
  privacyDeleteItemBecomes: (becomes: "superseded" | "open") => string;
  privacyDeleteNowAwaitingHeading: string;
  privacyDeleteGroupKeysClearedHeading: string;
  privacyDeleteGroupKeysClearedRow: (table: string, count: number) => string;
  privacyDeleteSupersededCount: (n: number) => string;
  privacyDeleteDanglingRefsCount: (n: number) => string;
  privacyDeleteOrphanedSourcesCount: (n: number) => string;

  // Artifact List
  listHeading: string;
  listSubtitle: string;
  searchPlaceholder: string;
  allSlots: string;
  emptyListTitle: string;
  emptyListDesc: string;
  emptySearchTitle: string;
  emptySearchDesc: string;
  healthOk: string;
  healthBroken: string;
  healthSourceRemoved: string;
  revBadge: (rev: number) => string;
  updatedByAt: (actor: string, time: string) => string;
  /** The person who looks, as who did something. */
  you: string;
  /** The same, inside a sentence. */
  youWithin: string;
  slotLabel: (slot: string) => string;
  slotShort: (index: number, tail: string) => string;
  lastChecked: (time: string) => string;
  refreshing: string;
  editLayout: string;
  revisions: string;
  healthCheck: string;
  deleteArtifact: string;
  hiddenBlocksNotice: (n: number) => string;

  // Layout Editor Drawer
  layoutTitle: string;
  layoutSaved: string;
  conflictReloadMsg: string;
  queriesNeedAgentMsg: string;

  // Revisions Drawer
  revisionsTitle: string;
  revisionsHint: string;
  currentRevTag: string;
  restoreBtn: string;
  restoring: string;
  restoreConfirm: (rev: number) => string;
  restoreBlockedQueryDiff: string;
  restoreDone: (rev: number) => string;
  loadMoreRevisions: string;
  noRevisions: string;

  // Health Drawer
  healthTitle: string;
  recheckHealth: string;
  checkingHealth: string;
  healthOkSummary: string;
  healthBrokenSummary: string;
  healthMomentarySummary: string;
  healthUnsettledSummary: string;
  healthMomentaryProblem: string;
  healthSourceRemovedSummary: string;
  affectedBlocks: (blocks: string[]) => string;
  noProblemsListed: string;

  // Delete Modal
  deleteTitle: string;
  deleteWarning: (title: string, revCount: number) => string;
  deleteConfirmBtn: string;
  deleting: string;
  sectionDefault: string;
  staleSuffix: string;
  goalMetPct: (pct: number) => string;
  goalMet: string;
  goalGap: (gap: string) => string;
  showingLatestTimeline: (n: number) => string;
  moreItems: (n: number) => string;
}

const STRINGS: Record<ViewerLocale, Omit<ViewerStrings, keyof UiStrings>> = {
  "zh-CN": {
    appTitle: "SaveSlot",
    navAria: "主导航",
    navSlots: "数据",
    navPending: "待确认",
    navArtifacts: "页面",
    navReads: "访问记录",
    navConnections: "已连接的 AI",
    workbench: "工作台",
    openWorkbench: "在工作台打开",
    backToList: "返回页面列表",
    backToSlots: "返回数据",
    modeLocal: "本地模式",
    modeServer: "服务模式",
    signOut: "退出登录",
    signingOut: "正在退出…",
    help: "帮助",
    themeLight: "浅色",
    themeDark: "暗色",
    toggleTheme: "切换明暗主题",
    toggleLanguage: "切换中英文",
    moreActions: "更多操作",
    retry: "重试",
    close: "关闭",

    signedOutTitle: "尚未登录或会话已过期",
    sessionExpiredNote: "当前会话已失效，请重新登录以继续查看你的页面。",
    youSignedOut: "已退出登录",
    youSignedOutNote:
      "如果你是用别的服务的账户登录的，那边可能还登录着。在公用电脑上，请到那边也退出。",
    signInBtn: "前往登录",
    signingInRedirect: "正在跳转登录…",
    localSignedOutDesc: "本地查看需要一次性访问码，请在终端重新运行以下命令打开：",
    localOpenCmd: "saveslot open",
    codeUsedTitle: "此访问码已被使用",
    codeUsedLocalDesc:
      "该一次性码已被兑换过，首次兑换产生的会话也已自动作废。请重新运行 saveslot open，并确认本机是否有其他用户同时访问。",
    codeUsedServerDesc: "该一次性登录码已被使用，原会话已作废。请重新发起登录。",
    codeInvalidTitle: "访问码无效或已过期",
    codeInvalidDesc: (reason) =>
      reason === "expired"
        ? "一次性访问码已超过 60 秒有效期，请重新获取。"
        : reason === "login_ended"
          ? "原登录状态已结束，请重新登录。"
          : "无法验证本次访问码，请重新发起打开或登录流程。",
    restartSignIn: "重新登录",
    originErrorTitle: "请求来源被拒绝",
    originErrorDesc: "请通过正确的查看器地址打开本页面，不要跨站或改写 Host 访问。",
    genericErrorTitle: "暂时无法加载",
    notFoundTitle: "找不到内容",
    notFoundDesc: "找不到该内容，或当前会话无法查看。",

    slotsHeading: "数据",
    slotsSubtitle: "你的 AI 存下的内容。这里只能看，要改就直接告诉它。",
    slotsEmptyTitle: "还没有数据",
    slotsEmptyDesc: "让你的 AI 记下第一条内容，就会显示在这里。",
    slotRowsCount: (n) => `${n.toLocaleString("zh-CN")} 条`,
    slotTablesCount: (n) => `${n} 张表`,
    slotPendingCount: (n) => `${n} 项待确认`,
    slotSchemaVer: (sv) => `结构 v${sv}`,
    slotReadOnlyBadge: "只读浏览",
    slotTablesHeading: "表格",
    slotArtifactsHeading: "用到这些数据的页面",
    slotNoTables: "这里还没有表格。",
    slotNoArtifacts: "还没有页面用到这些数据。",
    loadMore: "加载更多",
    tableKindBase: "基础表",
    tableKindDerived: "自动汇总",
    tableKindLinked: "来自外部",
    tableTabFields: "字段说明",
    tableTabRecords: "记录",
    rowDetailHeading: "记录详情",
    tableNoFields: "这张表还没有字段。",
    fieldColName: "字段",
    fieldColType: "类型",
    fieldColConstraints: "填写要求",
    fieldColDescription: "说明",
    fieldRequired: "必填",
    fieldUnit: (unit) => `单位：${unit}`,
    fieldRange: (min, max) =>
      min !== undefined && max !== undefined
        ? `范围：${min} ~ ${max}`
        : min !== undefined
          ? `最小：${min}`
          : `最大：${max ?? ""}`,
    fieldRef: (target) => `引用：${target}`,
    fieldExamples: (items) => `示例：${items.join("、")}`,
    tableTimeEvent: (field) => `事件表 · 时间字段 ${field}`,
    tableTimeState: (granularity) => `状态表 · 粒度 ${granularity}`,
    tableTimeNone: "无时间表",
    tableEntityKey: "实体键",
    tableExternalKey: "外部键",
    tableDuplicateKeys: "判重键",
    tableTogether: "冲突单元",
    tableDerivedRule: "派生规则",
    tableDependsOn: "依赖字段",
    tableLinkedProvider: "数据提供方",
    tableLinkedUnavailable: "当前无法获取外部统计",
    tableTimeRange: "时间跨度",
    tableScaleLarge: "数据量较大",
    tableScaleBeyond: "超出已测规模",
    tableDescribedBy: (actor, sv) => `最近结构说明由 ${actor} 在 v${sv} 更新`,

    readsHeading: "访问记录",
    readsSubtitle: "谁在什么时候看过哪些数据。只记看了哪里，不记内容。",
    readsSelfNotice: "你自己在这里的查看不会记下来。",
    readsCoveredSince: (at) => `只保留 ${at} 之后的记录。`,
    readsConnectionFilter: "谁",
    readsAllReaders: "全部",
    readsConnectionsMissing: "连接没有取全",
    readsSlotsMissing: "空间没有取全",
    readsSlotNotice:
      "0.7.0 之前，没有限定空间的待处理事项列表、源数据列表与搜索没有记下涉及哪些空间，不在这里，请选「全部空间」查看。",
    readsDropped: "已移除",
    readsActorKind: {
      user: "用户会话",
      connection: undefined,
      member: undefined,
      system: undefined,
    },
    readsSelfcheck: "连接测试",
    readsSource: "原始内容",
    readsArtifact: "用于显示页面",
    readsArtifactTrial: "保存页面前的试算",
    readsTask: "任务",
    readsEmptyTitle: "没有访问记录",
    readsEmptyDesc: "换个筛选条件试试。",
    connectionsHeading: "已连接的 AI",
    connectionsSubtitle: "这些 AI 和程序能访问你的数据。不再用的可以随时断开。",
    manageSending: "正在提交…",
    connectionRevoke: "断开",
    connectionRevokeAsk: (name) =>
      `断开「${name}」后，它的下一次请求起就会被拒绝。断开不能撤销；要再给它访问，只能重新添加一个连接。它写过的数据不受影响。`,
    connectionRevoked: (name) => `已断开「${name}」。`,
    connectionRename: "改名",
    connectionNewName: "新名字",
    connectionRenameHint: "只改显示的名字；它的凭据、权限和历史不变。",
    connectionRenamed: (from, to) => `已把「${from}」改名为「${to}」。`,
    connectionNarrow: "收窄范围",
    connectionNarrowAsk: (name) =>
      `「${name}」只能再访问下面勾选的空间。这里只能收窄，放宽要用命令行。`,
    connectionNarrowFromAll:
      "它现在可以访问全部空间，包括以后新建的。改成列表后，以后新建的空间它看不到。",
    connectionNarrowKeep: "保留访问",
    connectionNarrowNone: "至少保留一个空间；要收回全部访问，请断开它。",
    connectionNarrowDeleting:
      "正在等待删除的空间不会列在这里，收窄时会一并移出范围。之后若撤回那次删除，要用命令行加回：",
    connectionNarrowRefused: "它的范围已经变了，这样改会放宽范围。请关闭后刷新，再重新选择。",
    connectionNarrowed: (name) => `已收窄「${name}」的范围。`,
    asked: ASKED_ZH,
    browse: BROWSE_ZH,
    shared: SHARED_ZH,
    picture: PICTURE_ZH,
    slotRemove: "移除空间",
    slotRemoveAsk: (slot) =>
      `移除空的数据空间「${slot}」，连同它的表结构和策略。移除不能撤销；这个名字之后可以再用。`,
    slotRemoveConnections:
      "只能访问这个空间的连接，移除后什么都看不到；以后用同名新建的是另一个空间，不会自动给它们访问。",
    slotRemoved: (slot) => `已移除空间「${slot}」。`,
    timeInZone: (time, zone) => `${time}（${zone}）`,
    slotRemoveArtifacts: "引用它的 Artifact 会保留，但会标为数据来源已移除。",
    slotRemoveNotEmpty:
      "这个空间有过记录，或有还没处理的结构变更，不是空的，不能在这里移除。要删除整个空间，请用命令行 saveslot slot delete。",
    connectionsShowInactive: "显示已断开的",
    connectionsEmptyTitle: "还没有连接",
    connectionsEmptyDesc: "连接一个 AI 后会显示在这里。",
    connectionScopes: "可以做什么",
    connectionSlots: "能看到",
    connectionRecentLogin: (inUse) =>
      `这个连接是在你登录后不久自动建立的，当时没有再问你。${inUse ? "如果不认得它，请断开。" : ""}`,
    connectionAllSlots: "全部，含以后新建的",
    connectionNoSlots: "什么都看不到",
    connectionLastUsed: "最近使用",
    connectionNoUse: "没有留存的使用记录",
    connectionLastActivity: "最近检查更新",
    connectionCreated: "连接时间",
    connectionRevokedAt: "断开于",
    readsOperations: {
      query: "查看记录",
      sql: "SQL",
      history: "查看修改记录",
      sources: "查看原始内容",
      catalog: "查看有哪些表",
      pending: "查看待确认",
      deletion_preview: "删除预览",
    },
    readsRows: (n) => `看了 ${n} 条`,
    readsMoreRows: (n) => `另有 ${n} 个没有列出`,
    readsVersion: (seq) => `版本 ${seq}`,
    readsWholeTable: (table, pos) => `${table}：行数多，只记到表（截至版本 ${pos}）`,
    readsFetched: (n) => `从提供方取回 ${n} 行`,
    connectionStates: { revoked: "已断开", disabled: "已停用" },
    connectionVia: { token: "令牌", oauth: "OAuth 授权" },
    pendingHeading: "待确认",
    pendingSubtitle: "你的 AI 拿不准或无权决定的事，由你来定。",

    recordsFilterHeading: "按字段筛选",
    recordsAddFilter: "添加筛选",
    recordsRemoveFilter: "移除",
    recordsApplyFilters: "应用筛选",
    recordsClearFilters: "清空",
    recordsFilterField: "字段",
    recordsFilterOp: "条件",
    recordsFilterValue: "值",
    recordsFilterUnit: "单位",
    recordsFilterValueListHint: "多个值用英文逗号分隔",
    recordsFilterInvalid: "请为高亮的筛选条件填写有效值（数量字段需填写单位）后再应用。",
    recordsFilterNullTrue: "为空",
    recordsFilterNullFalse: "不为空",
    recordsCursorExpiredNotice: "分页游标已过期，已从第 1 页重新读取。",
    recordsEmptyTitle: "没有符合条件的记录",
    recordsEmptyDesc: "可调整或清空上方的字段筛选条件。",
    recordsPageSummary: (page, total) => `第 ${page} 页 · 共 ${total} 条`,
    recordsPageSize: "每页",
    recordsPrevPage: "上一页",
    recordsNextPage: "下一页",
    recordsColId: "记录 ID",
    recordsColValidFrom: "生效自",
    recordsColValidTo: "生效至",
    recordsColMarks: "标记",
    recordsColAction: "详情",
    recordsOpenRow: "查看",
    recordsDerivedNoRowLink: "派生行",
    recordsPartialDeletedNotice: "该时间点的部分数据已被删除，被删除的内容不显示。",
    recordsLinkedWindowNotice: (hours) => `外部只读表未指定时间条件，默认读取近 ${hours} 小时。`,
    recordsLinkedFilteredNotice: (n) => `提供方为当前会话过滤了 ${n} 段数据或字段。`,
    recordsWhereOpLabels: {
      "=": "等于",
      "!=": "不等于",
      "<": "小于",
      "<=": "小于等于",
      ">": "大于",
      ">=": "大于等于",
      in: "属于列表",
      contains: "包含",
      is_null: "为空判断",
    },
    recordsVerLabel: (ver) => `版本 ${ver}`,
    recordsChangedBy: (actor) => `最近由 ${actor} 写入`,

    markDisputed: (fields) => (fields.length > 0 ? `${fields.join("、")}有两种说法` : "有两种说法"),
    markAwaiting: (fields, isRevert, isRevoke) => {
      const base = isRevert ? "待确认回退" : isRevoke ? "待确认撤销" : "待确认";
      return fields.length > 0 ? `${base}（${fields.join(", ")}）` : base;
    },
    markFlagged: (reason) => (reason === "duplicate_keys" ? "可能重复" : `要留意（${reason}）`),
    markCorrected: "已更正",
    markRevoked: "已撤销",
    markPossiblyAffected: "可能受影响",
    markPartiallyDeleted: "部分已删除",
    valueDeleted: "（已删除）",
    valueDeletedHint: "这个值已被删除",
    markPendingDeletion: "待删除",
    markDanglingRef: (field, state) =>
      state === "deleted" ? `引用失效（${field} 已删除）` : `引用失效（${field} 已撤销）`,
    markPremiseChanged: (table) => `依据的内容变了（${table}）`,
    markPremiseChangedHidden: "依据的内容变了（你看不到的表）",
    markPremiseChangedTotal: (total, shown) =>
      `依据的内容共有 ${total} 处变化（显示了 ${shown} 处）`,
    markComputedAtRead: "现算的",
    markLinked: "外部只读",
    inputMarksPrefix: "用到的记录：",
    inputMarkDisputed: (n) => `${n} 条有两种说法`,
    inputMarkAwaiting: (n) => `${n} 条待确认`,
    inputMarkFlagged: (n) => `${n} 条可能重复`,
    inputMarkPremiseChanged: (n) => `${n} 条依据变了`,
    inputMarkItemsLabel: "去确认",

    rowTabValues: "内容",
    rowTabHistory: "修改记录",
    rowHistoryTimeline: "每次修改",
    rowHistoryAsOf: "查看过去某一刻",
    rowSegmentHeading: (from, to) => `生效区间 ${from} — ${to}`,
    rowFieldColValue: "当前值",
    rowFieldColMeta: "来源与状态",
    rowLevelLabel: (level) => `来源等级：${level}`,
    rowLiteralLabel: (literal) => `字面量：${literal}`,
    rowRefSummaryLabel: "引用摘要",
    rowPremisesHeading: "生效前提声明",
    rowPremiseHidden: (state) => `不可见目标（${state}）`,
    rowPremiseVisible: (table, state, seen) => `${table} · ${state} · 基于 ${seen}`,
    rowNoHistory: "暂无历史记录。",
    rowLinkedNoHistory: "外部只读表不在 SaveSlot 日志中保存变更历史。",
    rowHistoryDroppedFields: "此次写入还包含当前表结构已移除的字段；可用历史时刻快照查看。",
    rowHistoryPartialDeleted: "此记录包含已被执行删除的历史区间，部分修改前的值不再显示。",
    rowHistorySources: "来源",
    rowHistoryReadsHeading: "关联读取记录",
    rowHistoryViaResolve: (decision) => `裁决：${decision}`,
    rowHistoryViaDeletion: (action) => `删除操作：${action}`,
    rowHistoryViaUndo: (seq) => `回退 #${seq}`,
    rowHistoryViaSchema: (sv) => `结构变更 v${sv}`,
    rowHistoryBefore: "前",
    rowHistoryAfter: "后",
    rowHistoryNoValue: "无值",
    rowHistoryUncovered: "未覆盖",
    rowHistoryRemoved: "内容已删除",
    rowHistoryExistence: "记录是否存在",
    rowHistoryRecordRevoked: "撤销",
    rowHistoryRecordRestored: "恢复",
    rowHistoryPremises: "前提",
    rowHistoryAsOfInputLabel: "时间，或修改编号",
    rowHistoryAsOfInputPlaceholder: "例如 2026-12-10T08:00:00Z 或 12",
    rowHistoryAsOfValidAtLabel: "业务时间（可选）",
    rowHistoryAsOfApply: "查看",
    rowHistoryAsOfMeta: (seq, recordedAt) =>
      recordedAt !== undefined ? `操作 #${seq} · ${recordedAt}` : `操作 #${seq}`,
    rowHistoryAsOfInvalid: "请输入非负整数序号或有效的 RFC 3339 时间。",
    rowHistoryAsOfEmpty: "该时刻此记录不存在。",
    rowHistoricalBadge: "过去的内容",
    rowInspectSeq: () => "看当时的内容",

    sourceDrawerTitle: "源数据详情",
    sourceKindLabel: "类型",
    sourceLevelLabel: "等级",
    sourceRecordedAt: "记录时间",
    sourceStatedAt: "声称时间",
    sourceActor: "写入方",
    sourceCorrectionBadge: "更正来源",
    sourceTextHeading: "原始文本",
    sourceFileHeading: "文件元数据",
    sourceFileSize: (bytes) => `${bytes.toLocaleString("zh-CN")} 字节`,
    sourceFileSha256: "SHA-256",
    sourceFileOrigin: "来源位置",
    sourceFileExcerpt: "摘要",
    sourceProducedHeading: "产生的写入",
    sourceProducedTruncated: (shown, total) => `仅显示前 ${shown} 条（共 ${total} 条）`,
    sourceProducedRole: (role) =>
      role === "value" ? "字段值" : role === "operation" ? "操作" : "时间区间",
    sourceNoProduced: "没有可见的关联写入。",
    sourceDeletionPending: (until) => `等待删除，内容已隐藏。${until} 前还可以撤回。`,
    sourceDeletionUncancellable: (at) =>
      `等待删除，内容已隐藏，已经不能撤回。内容将在 ${at} 抹除。`,
    sourceDeletionOverdue: (at) =>
      `等待删除，内容已隐藏。撤回期限已在 ${at} 结束，不能再撤回；内容还没有抹除。`,
    sourceDeletionRemoved: (at, reason) => `已于 ${at} 删除（原因：${reason}）。`,
    sourceViewPendingItem: "查看待处理事项",
    sourceNotFound: "找不到该源数据，或当前会话无法查看。",

    activityNewDataBanner: "可能有新数据。",
    activityRefreshBtn: "刷新",
    activityRestoredBanner: "数据已发生恢复或导入，请手动刷新。",

    pendingListNotice:
      "列表仅展示不含字段值的摘要。打开具体事项查看完整详情后，才能执行确认、裁决或撤回。",
    pendingStatusFilterLabel: "状态",
    pendingTypeFilterLabel: "类型",
    pendingSlotFilterLabel: "数据",
    pendingAllTypes: "全部类型",
    pendingStatusAll: "全部状态",
    pendingStatusLabels: {
      open: "待确认",
      resolved: "已处理",
      superseded: "不用再管",
    },
    pendingTypeLabels: {
      awaiting_confirmation: "确认一条内容",
      conflict: "两个说法对不上",
      flagged: "可能重复了",
      schema_change: "新增、修改或删除表格和字段",
      deletion: "删除内容",
    },
    pendingDecisionLabels: {
      confirm: "确认生效",
      reject: "拒绝",
      keep: "保留记录",
      revoke: "撤销记录",
      keep_effective: "保留现在的",
      take_candidate: "用选中的说法",
      take_previous: "退回之前的",
      cancel: "撤回删除",
    },
    pendingSummaryFields: (fields) => `涉及 ${fields.length} 个字段`,
    pendingSummaryWholeRow: "关于整条记录",
    pendingSummaryChanges: (n) => `${n} 处改动`,
    pendingSummaryDeletion: (sources, rows, derived) =>
      `${sources} 份原始内容 · ${rows} 条记录 · ${derived} 处汇总`,
    pendingEmptyTitle: "没有需要你确认的事",
    pendingEmptyDesc: "有新的会显示在这里。",
    pendingOpenDetail: "查看详情",
    pendingBadgeBlocked: "受一次还没执行的删除影响",
    pendingBadgeOverdue: "已过撤回期限",
    pendingBadgeUserSessionOnly: "只能你本人确认",
    pendingBackToList: "待确认",
    pendingItemVerLabel: "版本",
    pendingReasonLabel: "原因",
    pendingOpenedByLabel: "谁提出的",
    pendingOpenedAtLabel: "提出时间",
    pendingTargetLabel: "哪条记录",
    pendingUnitLabel: "涉及的字段",
    pendingRefusedBanner: ({ decision, reason, fields = [] }) => {
      if (decision === "confirm" && reason === "first_creation")
        return "不能确认：一次删除之后，它要撤回的那次写入成了创建这一行或实体的写入，不能撤回。可以拒绝。要改某个值，请直接写入；整行或整个实体都不要了，请改用撤销。";
      const what =
        reason === "row_left_absent"
          ? "这样实体会一天都没有值"
          : reason === "required_left_empty"
            ? `这样会有必填字段没有值${fields.length > 0 ? `（${fields.join("、")}）` : ""}`
            : undefined;
      if (what !== undefined && decision === "confirm")
        return `不能确认：${what}。可以拒绝。要改某个值，请直接写入；整行或整个实体都不要了，请改用撤销。`;
      if (what !== undefined && decision === "take_previous")
        return `不能回到冲突之前：${what}。请选其他处理方式。`;
      return `现在不能这样处理：${decision}。`;
    },
    pendingBlockedBanner: (expiresAt) =>
      `有一次还没执行的删除涉及这里，现在不能处理。要等那次删除执行完或被撤回，最晚的撤回期限是 ${expiresAt}。`,
    pendingSwitchBlockedBanner: (expiresAt) =>
      `这项改动会重建一张表，而有一次还没执行的删除涉及这张表，重建之后那次删除就不能撤回了，所以现在不能确认，但可以拒绝。等删除执行完或被撤回后，同一份改动就能确认。最晚的撤回期限是 ${expiresAt}。`,
    pendingSourceDeletionLost: (tables) =>
      `确认之后，到那时为止在 ${tables} 里写过记录的来源就不能再删除，它在别的表里写的也一样；之后再改这些已有的记录，来源同样删不掉。要删的请先删，等删除执行完再确认。`,
    pendingResolveSourceDeletionLost: (tables) =>
      `到切换为止在 ${tables} 里写过记录的来源不能再删除，它在别的表里写的也一样；之后再改这些已有的记录，来源同样删不掉。之后新增的记录可以按来源删除。`,
    pendingBlockedDeletionsLabel: "相关的删除",
    pendingBlockedOpen: (n) => `查看第 ${n} 项`,
    pendingOverdueBanner: (expiresAt) =>
      `撤回期限已在 ${expiresAt} 结束，正在等待永久清除，不能再撤回。`,
    pendingResolvedBanner: (decision, actor, at, seq) =>
      `已于 ${at} 由 ${actor} 处理（${decision}，第 ${seq} 次操作）。`,
    pendingExecutedBanner: (reason, at, seq) =>
      `已于 ${at} 永久清除（原因：${reason}，第 ${seq} 次操作）。`,
    pendingSupersededBanner: (reason, at, by) =>
      by !== undefined
        ? `已于 ${at} 失效（原因：${reason}，操作 #${by}）。`
        : `已于 ${at} 失效（原因：${reason}）。`,
    pendingMismatchBanner:
      "你打开之后，内容又变了。页面已经换成最新的，你刚才的决定没有提交。请核对后勾选下面的框，再提交一次。",
    pendingMismatchReviewAck: "我看过最新内容了",
    pendingMismatchConfirmHint: "先核对上面的最新内容并勾选，再提交。",
    pendingClosedErrorBanner: (detail) => `这件事已经处理过了，不能再提交：${detail}`,
    pendingReadFirstBanner: "请先刷新，看过最新内容后再提交。",
    pendingForbiddenBanner: "这个决定要你本人确认，不能在这一页直接提交。请按下面的指引操作。",
    pendingResolveSuccessBanner: (decision) => `已提交：${decision}。`,
    pendingResolveSuccessCancelled: (rowsCount) => `已撤回删除，恢复了 ${rowsCount} 条记录。`,
    pendingResolveSuccessSchema: (sv) => `表格的改动已生效（第 ${sv} 版）。`,
    pendingResolveSchemaNotSwitched: (state, progress) => {
      if (state === "failed") {
        return "已确认，但转换原有数据时失败，表格还没有改。";
      }
      const prog = progress !== undefined ? `（进度 ${progress.done}/${progress.total}）` : "";
      const stateLabel = state === "building" ? "正在转换原有数据" : (state ?? "处理中");
      return `已确认，表格还没有改完（${stateLabel}${prog}）。`;
    },
    pendingResolveSchemaFailure: (table, field, row, reason) =>
      `转换失败的位置：${table}.${field}（记录 ${row}，原因：${reason}）`,
    pendingUnknownDecisionsHint: (decisions) =>
      `当前查看器版本暂不支持直接提交以下决定：${decisions.join("、")}。`,
    pendingActionsHeading: "你的决定",
    pendingNoteLabel: "备注（可选）",
    pendingNotePlaceholder: "写一句为什么…",
    pendingSubmitting: "提交中…",
    pendingNoActionsAvailable: "现在没有可以在这一页提交的决定。",
    pendingUserSessionOnlyTitle: "要你本人确认",
    pendingUserSessionOnlyDesc: (decisions, local) =>
      `为了安全，这些决定${local ? "要在终端里用命令完成" : "要到确认页完成"}：${decisions.join("、")}。`,
    pendingServerConfirmBtn: "去确认页",
    pendingServerConfirmUnavailable: "暂时没有拿到确认页的地址，请刷新后再试。",
    pendingLocalCommandHint: "请复制下面的命令，在终端里执行：",
    pendingCopyCommand: "复制命令",
    pendingCopiedCommand: "已复制",
    pendingAwaitingProposalHeading: "要改成",
    pendingAwaitingCurrentHeading: "现在是",
    pendingAwaitingImpactHeading: "确认后会影响",
    pendingProposalRevoke: "撤销这条记录",
    pendingProposalRevert: (seq, includeLater) =>
      includeLater ? `撤销第 ${seq} 次操作，连同之后相关的修改` : `撤销第 ${seq} 次操作`,
    pendingImpactOverwritten: "会被换掉的内容",
    pendingImpactFilledGaps: "会补上的时间段",
    pendingImpactReverted: "之后受影响的修改",
    pendingImpactReferrers: "还在用这条记录的",
    pendingConflictEffectiveHeading: "现在用的是",
    pendingConflictCandidatesHeading: "另外的说法",
    pendingConflictPreviousHeading: "之前是",
    pendingConflictRevertedByPrevious: "选「退回之前的」会撤掉这些修改",
    pendingDroppedFields: (fields) => `这些字段已经删掉，退回时不会恢复：${fields}`,
    pendingConflictSelectCandidate: (name) => `选说法 ${name}`,
    pendingConflictCandidateSelected: "已选",
    pendingConflictCandidateHeader: (name) => `说法 ${name}`,
    pendingConflictNoExists: "没有记录",
    pendingFlaggedKeysHeading: "这些内容一样",
    pendingFlaggedRelatedHeading: "和它一样的记录",
    pendingSchemaDraftLabel: "草稿编号",
    pendingSchemaTargetSv: (fromSv, toSv) => `第 ${fromSv} 版 → 第 ${toSv} 版`,
    pendingSchemaChangesHeading: "要改什么",
    pendingSchemaRenamedFrom: (fromName) => `原名称：${fromName}`,
    pendingSchemaDestructive: "会丢掉内容",
    pendingSchemaIncompatible: "旧的写法会失效",
    pendingSchemaAuto: "这一项本身不需要确认",
    pendingSchemaNeverWritten: "还没有内容",
    pendingSchemaImpactHeading: "确认后会影响",
    pendingSchemaRowsAffected: (n) => `${n} 条记录`,
    pendingSchemaDerivedChanged: "会重新算的汇总表",
    pendingSchemaEstimatedSec: (sec) => `大约要 ${sec} 秒`,
    pendingSchemaTrialSummary: (rows, failed) => `先试了 ${rows} 条，${failed} 条转换不了`,
    pendingSchemaMigrationHeading: "转换原有数据",
    pendingMigrationState: (x) => (x === "building" ? "进行中" : x === "failed" ? "失败了" : x),
    pendingDeletionGraceHeading: "还能撤回多久",
    pendingDeletionCountdownLabel: "剩余时间",
    pendingDeletionAbsoluteDeadline: (at) => `到 ${at} 为止`,
    pendingDeletionGraceEndedNote: "按你设备的时间已经到期；如果服务那边还没到，仍可以试着撤回。",
    deletionCancelCondition:
      "到期之前可以撤回；但删除涉及的记录只要又有写入，就不能再撤回。可能反悔的话，先撤回，再写入。",
    deletionCancelSooner:
      "到那时，同一条记录上的另一项删除会先执行，之后这一项就不能再撤回。想留下内容，请在那之前撤回这一项。先执行的是：",
    deletionErasedAt: (at) => `内容将在 ${at} 抹除`,
    deletionLimitDue: "时间已到",
    deletionLimitDueOther: "正在执行同一条记录上的另一项删除，执行之后这一项就不能再撤回：",
    deletionUncancellable: "已经不能撤回",
    deletionUncancellableErased: "同一条记录上的另一项删除已经执行：",
    deletionUncancellableWritten: "确认删除之后，它涉及的记录又有写入。",
    deletionCancelFirst:
      "同样的记录上，或与之牵连的记录上，还有比这一项更晚确认的删除。那些也想撤回的话，请按下面的次序先撤回它们：先撤回这一项，可能让它们再也不能撤回，到期就会执行。",
    deletionRowsCameBack:
      "下面的记录此前被另一次删除去掉，后来它们缺的字段改成了可不填，所以这次撤回让它们重新出现。冒号后是重新有值的字段；已经抹除的内容不会回来。",
    deletionNotCancelled: (at) => `没有撤回。这项删除仍会在 ${at} 执行，到时内容会被抹除。`,
    deletionCancelOthers: (until) =>
      `先撤回下面的某一项，再来撤回这项，可能就行${until === undefined ? "" : `；最晚到 ${until}`}。`,
    deletionStillPending:
      "同样的记录上，或与之牵连的记录上，还有下面这些删除没有执行，它们现在可能互相挡住。也想撤回的话，请按这个次序撤回（最后确认的在前）；不能撤回的，到期就会执行。",
    deletionDue: (at) => `${at} 到期`,
    deletionDueSooner: (until) => `只能撤回到 ${until}`,
    deletionDueUncancellable: "已不能撤回",
    pendingDeletionSourcesHeading: "会删掉的原始内容",
    pendingDeletionRowsHeading: "受影响的记录",
    pendingDeletionTruncated: (shown, total) => `仅显示前 ${shown} 条（共 ${total} 条）`,
    pendingDeletionStatesHeading: "清除进度",
    pendingDeletionUnmanagedBackup: "不归 SaveSlot 管的备份",
    pendingDeletionDeferredNextStart: "若到期时服务未运行，将于下次启动时执行",
    pendingPartialDeletedNote: "有些内容正在等待删除，这里不显示。",

    sourceDeleteAction: "删除此源数据…",
    privacyDeleteTitle: "按源数据隐私删除",
    privacyDeleteScopeNote: "只删除这份原始内容和由它得到的记录。确认后有一段时间可以撤回。",
    privacyDeleteTotals: (sources, rows, derived) =>
      `将影响 ${sources} 条源数据 · ${rows} 条记录 · ${derived} 处派生`,
    privacyDeleteGraceNote: "现在确认的话，这个时间之前可以撤回：",
    privacyDeleteHandleExpires: (at) => `本次预览有效至 ${at}`,
    privacyDeleteLocalDeferred: "本地模式：若到期时服务未运行，永久清除将顺延至下次启动。",
    privacyDeleteAffectedSources: "待删除源数据",
    privacyDeleteAffectedRows: "受影响记录预览",
    privacyDeleteAffectedArtifacts: "引用此空间的页面（Artifacts）",
    privacyDeleteArtifactsNote: "页面的 Spec 文本与历史修订不在级联删除范围内。",
    privacyDeleteOtherEffects: "其他联动影响",
    privacyDeleteNotDeleted: "不在删除范围内",
    privacyDeleteConfirmBtn: "确认隐私删除",
    privacyDeleteConfirmUpdatedBtn: "确认更新后的删除",
    privacyDeleteConfirming: "确认中…",
    privacyDeleteOutdatedBanner:
      "自上次预览后数据已发生变化。上方已刷新为最新影响预览，系统不会自动提交——请核对变更并勾选下方确认框后再确认。",
    privacyDeleteReviewAck: "我已核对更新后的删除影响",
    privacyDeleteRefusedBanner: (code, reason, kind) => {
      if (kind === "pending_items_touched") {
        return "当前版本暂不支持在受影响记录存在未处理异常项时删除此源数据。请先处理下方关联事项，再重新尝试删除。";
      }
      if (reason === "source") {
        return "相关源数据已进入待删除状态或已被移除，无法继续执行本次删除。";
      }
      return `自预览后数据状态已发生变化，当前无法执行此删除（${reason ?? code}）。`;
    },
    privacyDeleteRefusedDeletionsLabel: "关联删除事项",
    privacyDeleteUnsupportedBanner: (kind) => {
      if (kind === "pending_items_touched") {
        return "当前版本暂不支持在受影响记录存在未处理异常项（如疑似重复标记）时删除此源数据。请先处理下方关联事项，再重新尝试删除。";
      }
      if (kind === "external_key") {
        return "当前版本暂不支持删除包含外部键约束记录的源数据。";
      }
      return "当前版本的 SaveSlot 暂不支持删除此源数据。";
    },
    privacyDeleteUnsupportedItemsLabel: "需先处理的待确认事项",
    privacyDeleteExpiredBanner: "本次删除预览已过期，请刷新预览后重新确认。",
    privacyDeleteExecutedBanner: (itemId) => `该删除预览已确认执行（事项 ${itemId}）。`,
    privacyDeleteReplayedBanner:
      "该删除此前已确认提交。请打开下方删除事项查看最新状态；没到期的话可以在那里撤回。",
    privacyDeleteRefreshPreview: "刷新预览",
    privacyDeleteReceiptTitle: "已确认删除，到期前可以撤回",
    privacyDeleteReceiptDesc: (itemId) => `已创建删除事项 ${itemId}。`,
    privacyDeleteCancelBtn: "撤回删除",
    privacyDeleteCancelling: "撤回中…",
    privacyDeleteCancelledBanner: "删除已撤回，数据已恢复。",
    privacyDeleteGraceExpiredBanner: "已过撤回期限，不能再撤回。",
    privacyDeleteShowMoreRows: (remaining) => `展开更多受影响记录（剩余 ${remaining} 条）`,
    privacyDeleteRowResultLabels: {
      deleted: "整行删除",
      kept_fields_cleared: "保留记录、清空部分字段",
      fields_reverted: "回退为更早的值",
      resegmented: "有效期分段已调整",
      sources_changed: "源数据引用已更新",
    },
    privacyDeleteRowComesBack: "删除后会重新出现（之前不在）",
    privacyDeleteNotDeletedLabels: {
      external_file: "SaveSlot 之外的外部文件",
      schema_text: "表与字段的结构定义文本",
      retained_metadata: "操作元数据（时间、操作者与记录存在标记）",
      connection_names: "连接端名称",
      operation_labels: "操作标签与任务名称",
    },
    privacyDeleteRemovesOthersHeading: "将移除其他写者写入的数据",
    privacyDeleteRemovesOthersNote:
      "删除这些源数据后，之前受限的撤回、撤销或裁决会随之生效，进而移除其他写者写入的数据。",
    privacyDeleteRemovesOthersWriters: (writers) => `受影响写者：${writers.join("、")}`,
    privacyDeleteGoesBack: (field, value) => `${field} 回到 ${value}`,
    privacyDeleteReappears: (periods) => `这段时间的值会重新出现：${periods}`,
    privacyDeleteHistoryHeading: "会失去一段历史的行",
    privacyDeleteHistoryNote:
      "删除执行之后，这些行从标出的那次操作起、到确认这次删除为止是什么样，都读不到了，没被删的字段也一样。",
    privacyDeleteHistoryValuesStay: "现在的值不变",
    privacyDeleteShorterHeading: "没有被删、但会少掉几天的值",
    privacyDeleteShorterNote:
      "这些值不在这次删除的范围内，但删除之后，下面标出的日子里读不到它们了。",
    privacyDeleteShorterFirst: (shown, total) => `共 ${total} 处，下面列出前 ${shown} 处`,
    privacyDeleteShorterLost: (period, reason) => `读不到：${period}（${reason}）`,
    privacyDeleteShorterReasons: {
      end_recomputed: "写入时没有给终点，现在提前结束",
      no_required_value: "这一行必须有的字段在这几天没有值了",
      revoked: "一次撤销延伸到了这几天",
      covered: "另一次写入延伸到了这几天",
      undone: "一次撤回让这几天没有值了",
      undecided: "这次写入重新等待处理",
      closed_with_item: "这次写入在这几天有冲突，而它的事项已经关闭",
      constant_deleted: "这个值是表结构补的常量，随它所依附的内容一起删除",
      judged_again: "这次写入在这几天不再生效",
    },
    privacyDeleteShorterLeft: (periods) => `仍能读到：${periods}`,
    privacyDeleteShorterNoneLeft: "之后哪一天都读不到",
    privacyDeleteShorterConstant: "表结构补的常量",
    privacyDeleteOverriddenHeading: "将被之前的冲突处理结果盖住的时段",
    privacyDeleteOverriddenNote:
      "这些时段现在的内容本身没有被删除：可能是一个值，也可能是有人撤销后没有值。删除这些源数据后，之前处理冲突时选定的值会延伸到这里，盖住它们。",
    privacyDeleteOverriddenBy: (decision) => `来自冲突处理：${decision}`,
    privacyDeleteNowEffectiveHeading: "将随之生效的待确认写入",
    privacyDeleteItemBecomes: (becomes) =>
      becomes === "superseded" ? "事项随之关闭" : "事项保持待处理",
    privacyDeleteNowAwaitingHeading: "删除后需重新确认的写入",
    privacyDeleteGroupKeysClearedHeading: "将清空的派生汇总分组",
    privacyDeleteGroupKeysClearedRow: (table, count) => `${table}：清空 ${count} 个分组`,
    privacyDeleteSupersededCount: (n) => `随之关闭的待确认事项：${n}`,
    privacyDeleteDanglingRefsCount: (n) => `将失效的跨表引用：${n}`,
    privacyDeleteOrphanedSourcesCount: (n) => `不再关联任何记录的源数据：${n}`,

    listHeading: "页面",
    listSubtitle: "你的 AI 为你做的页面，数据变了会自动更新。",
    searchPlaceholder: "搜索页面标题…",
    allSlots: "全部数据",
    emptyListTitle: "还没有页面",
    emptyListDesc: "跟你的 AI 说“用这些数据做一个页面”，做好后会显示在这里。",
    emptySearchTitle: "没有匹配的页面",
    emptySearchDesc: "试试清空搜索关键词或切换空间筛选。",
    healthOk: "正常",
    healthBroken: "查询异常",
    healthSourceRemoved: "来源已删除",
    revBadge: (rev) => `版本 ${rev}`,
    updatedByAt: (actor, time) => `${actor} · 更新于 ${time}`,
    you: "你",
    youWithin: "你",
    slotLabel: (slot) => `空间 ${slot}`,
    slotShort: (index, tail) => `空间 ${index} (···${tail})`,
    lastChecked: (time) => `刚检查于 ${time}`,
    refreshing: "刷新中…",
    editLayout: "调整版式",
    revisions: "历史版本",
    healthCheck: "健康检查",
    deleteArtifact: "删除",
    hiddenBlocksNotice: (n) => `已隐藏 ${n} 个区块，可在「调整版式」中重新显示`,

    layoutTitle: "调整页面版式",
    layoutSaved: "版式已保存",
    conflictReloadMsg: "页面已有更新版本，请先加载最新内容再保存。",
    queriesNeedAgentMsg: "网页端只能调整展示版式，涉及查询或参数的改动请交给你的 Agent 完成。",

    revisionsTitle: "历史版本",
    revisionsHint: "仅可恢复与当前版本查询部分一致的历史修订；若查询已变，请让 Agent 协助恢复。",
    currentRevTag: "当前版本",
    restoreBtn: "恢复此版本",
    restoring: "恢复中…",
    restoreConfirm: (rev) => `确定恢复到版本 ${rev} 吗？这会生成一条新的当前修订。`,
    restoreBlockedQueryDiff: "查询部分与当前版本不同，需由 Agent 恢复",
    restoreDone: (rev) => `已恢复并生成版本 ${rev}`,
    loadMoreRevisions: "加载更多版本",
    noRevisions: "暂无历史版本记录",

    healthTitle: "页面健康状态",
    recheckHealth: "重新检查",
    checkingHealth: "检查中…",
    healthOkSummary: "所有查询与区块绑定均正常。",
    healthBrokenSummary: "部分查询或字段已失效，需要由你的 Agent 根据下方明细修复。",
    healthMomentarySummary:
      "部分数据的来源暂时连不上，这次没能查全。页面不需要修复，请稍后重新检查。",
    healthUnsettledSummary:
      "这个页面标着“查询异常”，但有数据的来源暂时连不上，这次没法确认是否仍有问题。请稍后重新检查。",
    healthMomentaryProblem: "来源暂时连不上，不需要修复，请稍后重新检查。",
    healthSourceRemovedSummary: "该页面依赖的数据空间已被移除，无法继续读取数据。",
    affectedBlocks: (blocks) => `受影响区块：${blocks.join("、")}`,
    noProblemsListed: "未返回具体异常明细。",

    deleteTitle: "删除页面",
    deleteWarning: (title, revCount) =>
      `确定永久删除「${title}」及其全部 ${revCount} 个历史版本吗？删除后无法撤销（不会影响原始数据表）。`,
    deleteConfirmBtn: "确认删除",
    deleting: "删除中…",
    sectionDefault: "分节",
    staleSuffix: " · 之后数据有更新",
    goalMetPct: (pct) => `达标 ${pct}%`,
    goalMet: "已达标",
    goalGap: (gap) => `还差 ${gap}`,
    showingLatestTimeline: (n) => `仅显示前 ${n} 条记录`,
    moreItems: (n) => `还有 ${n} 项`,
  },
  en: {
    appTitle: "SaveSlot",
    navAria: "Primary navigation",
    navSlots: "Data",
    navPending: "Pending",
    navArtifacts: "Artifacts",
    navReads: "Access log",
    navConnections: "Connections",
    workbench: "Workbench",
    openWorkbench: "Open in workbench",
    backToList: "All Artifacts",
    backToSlots: "Back to data",
    modeLocal: "Local",
    modeServer: "Server",
    signOut: "Sign out",
    signingOut: "Signing out…",
    help: "Help",
    themeLight: "Light",
    themeDark: "Dark",
    toggleTheme: "Switch theme",
    toggleLanguage: "Switch language",
    moreActions: "More actions",
    retry: "Retry",
    close: "Close",

    signedOutTitle: "Sign in required",
    youSignedOut: "You have signed out",
    youSignedOutNote:
      "If you signed in with an account of another service, you may still be signed in there. On a shared computer, sign out there too.",
    sessionExpiredNote:
      "Your web session is missing or has expired. Sign in to view your Artifacts.",
    signInBtn: "Sign in",
    signingInRedirect: "Redirecting to sign in…",
    localSignedOutDesc:
      "Opening the local viewer requires a fresh one-time link. Run this command in your terminal:",
    localOpenCmd: "saveslot open",
    codeUsedTitle: "This one-time code has already been used",
    codeUsedLocalDesc:
      "The code was already redeemed, and the session created from the first redemption has been voided. Run saveslot open again and check whether other users are active on this machine.",
    codeUsedServerDesc:
      "This sign-in code was already redeemed, and its original session has been voided. Start sign-in again.",
    codeInvalidTitle: "Sign-in code invalid or expired",
    codeInvalidDesc: (reason) =>
      reason === "expired"
        ? "One-time codes expire after 60 seconds. Request a new one to continue."
        : reason === "login_ended"
          ? "The underlying login has ended. Please sign in again."
          : "This code could not be verified. Please start again.",
    restartSignIn: "Sign in again",
    originErrorTitle: "Request origin refused",
    originErrorDesc: "Open the viewer directly from its configured origin.",
    genericErrorTitle: "Unable to load",
    notFoundTitle: "Not found",
    notFoundDesc: "This item could not be found, or is not available in this session.",

    slotsHeading: "Data",
    slotsSubtitle:
      "Browse slots, tables, fields, and linked Artifacts read-only. Ask your agent to add or change records.",
    slotsEmptyTitle: "No data yet",
    slotsEmptyDesc:
      "Ask a connected agent to create a slot or record data, then refresh to inspect it here.",
    slotRowsCount: (n) => (n === 1 ? "1 row" : `${n.toLocaleString("en-US")} rows`),
    slotTablesCount: (n) => (n === 1 ? "1 table" : `${n} tables`),
    slotPendingCount: (n) => `${n} pending`,
    slotSchemaVer: (sv) => `Schema v${sv}`,
    slotReadOnlyBadge: "Read-only",
    slotTablesHeading: "Tables",
    slotArtifactsHeading: "Artifacts that use this data",
    slotNoTables: "This slot has no tables yet.",
    slotNoArtifacts: "No Artifacts are linked to this slot yet.",
    loadMore: "Load more",
    tableKindBase: "Base",
    tableKindDerived: "Derived",
    tableKindLinked: "Linked",
    tableTabFields: "About the fields",
    tableTabRecords: "Records",
    rowDetailHeading: "Record detail",
    tableNoFields: "No declared fields on this table.",
    fieldColName: "Field",
    fieldColType: "Type",
    fieldColConstraints: "Constraints & refs",
    fieldColDescription: "Description",
    fieldRequired: "Required",
    fieldUnit: (unit) => `Unit: ${unit}`,
    fieldRange: (min, max) =>
      min !== undefined && max !== undefined
        ? `Range: ${min} – ${max}`
        : min !== undefined
          ? `Min: ${min}`
          : `Max: ${max ?? ""}`,
    fieldRef: (target) => `Ref: ${target}`,
    fieldExamples: (items) => `Examples: ${items.join(", ")}`,
    tableTimeEvent: (field) => `Event table · time field ${field}`,
    tableTimeState: (granularity) => `State table · ${granularity}`,
    tableTimeNone: "Timeless table",
    tableEntityKey: "Entity key",
    tableExternalKey: "External key",
    tableDuplicateKeys: "Duplicate keys",
    tableTogether: "Conflict units",
    tableDerivedRule: "Derivation rule",
    tableDependsOn: "Depends on",
    tableLinkedProvider: "Provider",
    tableLinkedUnavailable: "Provider stats currently unavailable",
    tableTimeRange: "Time span",
    tableScaleLarge: "Large table",
    tableScaleBeyond: "Beyond tested scale",
    tableDescribedBy: (actor, sv) => `Schema described by ${actor} at v${sv}`,

    readsHeading: "Access log",
    readsSubtitle:
      "Which connection or user session read what, and when. Versions only, no values.",
    readsSelfNotice: "Does not include your own views in the web viewer.",
    readsCoveredSince: (at) => `Read records are kept since ${at}.`,
    readsConnectionFilter: "Who",
    readsAllReaders: "Everyone",
    readsConnectionsMissing: "Not all connections could be loaded",
    readsSlotsMissing: "Not all slots could be loaded",
    readsSlotNotice:
      "A list of pending items, or a list or search of source data, not confined to one slot and made before 0.7.0 did not record which slots it covered, and is not here: choose “All slots” to see it.",
    readsDropped: "dropped",
    readsActorKind: {
      user: "User session",
      connection: undefined,
      member: undefined,
      system: undefined,
    },
    readsSelfcheck: "Connection self-check",
    readsSource: "Source text",
    readsArtifact: "Evaluating the Artifact",
    readsArtifactTrial: "Trial run when saving the Artifact",
    readsTask: "Task",
    readsEmptyTitle: "No reads",
    readsEmptyDesc: "No read is recorded for these filters.",
    connectionsHeading: "Connections",
    connectionsSubtitle:
      "The connections that can reach this data, with their scopes, slot range and last use.",
    manageSending: "Sending…",
    connectionRevoke: "Revoke",
    connectionRevokeAsk: (name) =>
      `Once “${name}” is revoked, its requests are refused from the next one on. This cannot be undone: to give it access again, issue a new connection. The data it wrote stays.`,
    connectionRevoked: (name) => `“${name}” is revoked.`,
    connectionRename: "Rename",
    connectionNewName: "New name",
    connectionRenameHint: "Only the name shown changes; its credential, scopes and history stay.",
    connectionRenamed: (from, to) => `“${from}” is now named “${to}”.`,
    connectionNarrow: "Narrow range",
    connectionNarrowAsk: (name) =>
      `“${name}” keeps access only to the slots ticked below. The range can only be narrowed here; to widen it, use the command line.`,
    connectionNarrowFromAll:
      "It can reach every slot now, those created later included. With a list, it does not see slots created later.",
    connectionNarrowKeep: "Keeps access to",
    connectionNarrowNone: "Keep at least one slot; to take back all access, revoke it.",
    connectionNarrowDeleting:
      "A slot waiting to be deleted is not listed here, and is taken out of the range too. If that deletion is cancelled later, give the slot back on the command line:",
    connectionNarrowRefused:
      "Its range has changed, and this would widen it. Close this, refresh, and choose again.",
    connectionNarrowed: (name) => `The range of “${name}” is narrowed.`,
    asked: ASKED_EN,
    browse: BROWSE_EN,
    shared: SHARED_EN,
    picture: PICTURE_EN,
    slotRemove: "Remove slot",
    slotRemoveAsk: (slot) =>
      `Removes the empty slot “${slot}”, with its table structure and its policy. This cannot be undone; the name can be used again.`,
    slotRemoveConnections:
      "A connection that can reach only this slot then sees nothing. A slot created later with this name is another slot, and such a connection does not get it.",
    slotRemoved: (slot) => `The slot “${slot}” is removed.`,
    timeInZone: (time, zone) => `${time} (${zone})`,
    slotRemoveArtifacts:
      "Artifacts that use it are kept, and are marked as having lost their source.",
    slotRemoveNotEmpty:
      "This slot has had records, or has a schema change still open: it is not empty and cannot be removed here. To delete a whole slot, use the command line: saveslot slot delete.",
    connectionsShowInactive: "Show revoked and disabled ones",
    connectionsEmptyTitle: "No connections",
    connectionsEmptyDesc: "There is no connection for this filter.",
    connectionScopes: "Can do",
    connectionSlots: "Can see",
    connectionRecentLogin: (inUse) =>
      `Issued by your provider's web app soon after you signed in, without asking you to confirm.${inUse ? " If you don't recognize it, revoke it." : ""}`,
    connectionAllSlots: "All, later ones included",
    connectionNoSlots: "None: it sees no slot",
    connectionLastUsed: "Last use",
    connectionNoUse: "No use on record",
    connectionLastActivity: "Last check for changes",
    connectionCreated: "Created",
    connectionRevokedAt: "Revoked",
    readsOperations: {
      query: "Query",
      sql: "SQL",
      history: "History",
      sources: "Sources",
      catalog: "Catalog",
      pending: "Pending items",
      deletion_preview: "Deletion preview",
    },
    readsRows: (n) => `${n} row version${n === 1 ? "" : "s"} read`,
    readsMoreRows: (n) => `${n} more not listed`,
    readsVersion: (seq) => `version ${seq}`,
    readsWholeTable: (table, pos) =>
      `${table}: many rows, recorded for the table only (as of version ${pos})`,
    readsFetched: (n) => `${n} row${n === 1 ? "" : "s"} fetched from the provider`,
    connectionStates: { revoked: "Revoked", disabled: "Disabled" },
    connectionVia: { token: "Token", oauth: "OAuth" },
    pendingHeading: "Pending",
    pendingSubtitle:
      "Confirmations, conflict decisions, reverts, and privacy deletion cancellations. Lists carry no values.",

    recordsFilterHeading: "Filter by field",
    recordsAddFilter: "Add filter",
    recordsRemoveFilter: "Remove",
    recordsApplyFilters: "Apply filters",
    recordsClearFilters: "Clear",
    recordsFilterField: "Field",
    recordsFilterOp: "Operator",
    recordsFilterValue: "Value",
    recordsFilterUnit: "Unit",
    recordsFilterValueListHint: "Comma-separated values",
    recordsFilterInvalid:
      "Enter a valid value for every highlighted filter (including a unit for quantity fields) before applying.",
    recordsFilterNullTrue: "Is null",
    recordsFilterNullFalse: "Is not null",
    recordsCursorExpiredNotice: "This page cursor expired; reloaded from page 1.",
    recordsEmptyTitle: "No matching records",
    recordsEmptyDesc: "Adjust or clear the field filters above.",
    recordsPageSummary: (page, total) => `Page ${page} · ${total} total`,
    recordsPageSize: "Per page",
    recordsPrevPage: "Previous",
    recordsNextPage: "Next",
    recordsColId: "Record ID",
    recordsColValidFrom: "Valid from",
    recordsColValidTo: "Valid to",
    recordsColMarks: "Marks",
    recordsColAction: "Detail",
    recordsOpenRow: "Open",
    recordsDerivedNoRowLink: "Derived",
    recordsPartialDeletedNotice:
      "Part of the data at this point has been deleted and is not shown.",
    recordsLinkedWindowNotice: (hours) =>
      `No time filter given; showing the provider's default ${hours}h window.`,
    recordsLinkedFilteredNotice: (n) =>
      `The provider filtered ${n} stretch(es) or field(s) for this session.`,
    recordsWhereOpLabels: {
      "=": "=",
      "!=": "!=",
      "<": "<",
      "<=": "<=",
      ">": ">",
      ">=": ">=",
      in: "in",
      contains: "contains",
      is_null: "is null",
    },
    recordsVerLabel: (ver) => `Ver ${ver}`,
    recordsChangedBy: (actor) => `Last changed by ${actor}`,

    markDisputed: (fields) => (fields.length > 0 ? `Disputed (${fields.join(", ")})` : "Disputed"),
    markAwaiting: (fields, isRevert, isRevoke) => {
      const base = isRevert
        ? "Awaiting revert"
        : isRevoke
          ? "Awaiting revoke"
          : "Awaiting confirmation";
      return fields.length > 0 ? `${base} (${fields.join(", ")})` : base;
    },
    markFlagged: (reason) =>
      reason === "duplicate_keys" ? "Possible duplicate" : `Flagged (${reason})`,
    markCorrected: "Corrected",
    markRevoked: "Revoked",
    markPossiblyAffected: "Possibly affected",
    markPartiallyDeleted: "Partly deleted",
    valueDeleted: "(deleted)",
    valueDeletedHint: "This value was deleted",
    markPendingDeletion: "Pending deletion",
    markDanglingRef: (field, state) => `Dangling ref (${field}: ${state})`,
    markPremiseChanged: (table) => `Premise changed (${table})`,
    markPremiseChangedHidden: "Premise changed (a table you cannot see)",
    markPremiseChangedTotal: (total, shown) => `${total} premise changes total (${shown} shown)`,
    markComputedAtRead: "Computed at read",
    markLinked: "Linked",
    inputMarksPrefix: "Input marks:",
    inputMarkDisputed: (n) => `${n} disputed`,
    inputMarkAwaiting: (n) => `${n} awaiting`,
    inputMarkFlagged: (n) => `${n} flagged`,
    inputMarkPremiseChanged: (n) => `${n} premise changed`,
    inputMarkItemsLabel: "Pending item",

    rowTabValues: "Content",
    rowTabHistory: "History",
    rowHistoryTimeline: "Every change",
    rowHistoryAsOf: "At an earlier moment",
    rowSegmentHeading: (from, to) => `Valid ${from} — ${to}`,
    rowFieldColValue: "Value",
    rowFieldColMeta: "Provenance",
    rowLevelLabel: (level) => `Level: ${level}`,
    rowLiteralLabel: (literal) => `Literal: ${literal}`,
    rowRefSummaryLabel: "Ref summary",
    rowPremisesHeading: "Active premise declarations",
    rowPremiseHidden: (state) => `Hidden target (${state})`,
    rowPremiseVisible: (table, state, seen) => `${table} · ${state} · seen ${seen}`,
    rowNoHistory: "No history entries yet.",
    rowLinkedNoHistory: "Linked tables do not store change history in the SaveSlot log.",
    rowHistoryDroppedFields:
      "This write also touched fields removed from the current schema; inspect as-of snapshot to read them.",
    rowHistoryPartialDeleted:
      "This record includes a stretch erased by an executed deletion; some prior values are omitted.",
    rowHistorySources: "Sources",
    rowHistoryReadsHeading: "Recorded reads",
    rowHistoryViaResolve: (decision) => `Resolved: ${decision}`,
    rowHistoryViaDeletion: (action) => `Deletion: ${action}`,
    rowHistoryViaUndo: (seq) => `Undo #${seq}`,
    rowHistoryViaSchema: (sv) => `Schema v${sv}`,
    rowHistoryBefore: "Before",
    rowHistoryAfter: "After",
    rowHistoryNoValue: "No value",
    rowHistoryUncovered: "Uncovered",
    rowHistoryRemoved: "Removed",
    rowHistoryExistence: "Whether it exists",
    rowHistoryRecordRevoked: "Revoked",
    rowHistoryRecordRestored: "Restored",
    rowHistoryPremises: "Premises",
    rowHistoryAsOfInputLabel: "Operation number or RFC 3339 instant",
    rowHistoryAsOfInputPlaceholder: "e.g. 12 or 2026-12-10T08:00:00Z",
    rowHistoryAsOfValidAtLabel: "Business time (optional)",
    rowHistoryAsOfApply: "Load snapshot",
    rowHistoryAsOfMeta: (seq, recordedAt) =>
      recordedAt !== undefined ? `Op #${seq} · ${recordedAt}` : `Op #${seq}`,
    rowHistoryAsOfInvalid: "Enter a non-negative integer seq or a valid RFC 3339 instant.",
    rowHistoryAsOfEmpty: "This record did not exist at that point.",
    rowHistoricalBadge: "Historical",
    rowInspectSeq: (seq) => `As of #${seq}`,

    sourceDrawerTitle: "Source detail",
    sourceKindLabel: "Kind",
    sourceLevelLabel: "Level",
    sourceRecordedAt: "Recorded at",
    sourceStatedAt: "Stated at",
    sourceActor: "Actor",
    sourceCorrectionBadge: "Correction",
    sourceTextHeading: "Original text",
    sourceFileHeading: "File metadata",
    sourceFileSize: (bytes) => `${bytes.toLocaleString("en-US")} bytes`,
    sourceFileSha256: "SHA-256",
    sourceFileOrigin: "Origin",
    sourceFileExcerpt: "Excerpt",
    sourceProducedHeading: "Produced writes",
    sourceProducedTruncated: (shown, total) => `Showing first ${shown} of ${total}`,
    sourceProducedRole: (role) =>
      role === "value" ? "Value" : role === "operation" ? "Operation" : "Interval",
    sourceNoProduced: "No visible produced writes.",
    sourceDeletionPending: (until) =>
      `Deletion pending; content withheld. It can be cancelled until ${until}.`,
    sourceDeletionUncancellable: (at) =>
      `Deletion pending; content withheld. It can no longer be cancelled, and the content is erased at ${at}.`,
    sourceDeletionOverdue: (at) =>
      `Deletion pending; content withheld. Its grace period ended at ${at} and it can no longer be cancelled; the content is not erased yet.`,
    sourceDeletionRemoved: (at, reason) => `Removed at ${at} (reason: ${reason}).`,
    sourceViewPendingItem: "Open pending item",
    sourceNotFound: "Source not found, or not available in this session.",

    activityNewDataBanner: "New data may be available.",
    activityRefreshBtn: "Refresh",
    activityRestoredBanner: "Data was restored or imported. Refresh to load the latest state.",

    pendingListNotice:
      "This list shows value-free summaries only. Open an item to inspect full details before confirming, deciding, or cancelling.",
    pendingStatusFilterLabel: "Status",
    pendingTypeFilterLabel: "Type",
    pendingSlotFilterLabel: "Slot",
    pendingAllTypes: "All types",
    pendingStatusAll: "All statuses",
    pendingStatusLabels: {
      open: "Open",
      resolved: "Resolved",
      superseded: "Superseded",
    },
    pendingTypeLabels: {
      awaiting_confirmation: "Awaiting confirmation",
      conflict: "Conflict",
      flagged: "Flagged",
      schema_change: "Schema change",
      deletion: "Privacy deletion",
    },
    pendingDecisionLabels: {
      confirm: "Confirm",
      reject: "Reject",
      keep: "Keep record",
      revoke: "Revoke record",
      keep_effective: "Keep effective",
      take_candidate: "Take selected candidate",
      take_previous: "Revert to previous",
      cancel: "Cancel deletion",
    },
    pendingSummaryFields: (fields) =>
      fields.length === 1 ? "About 1 field" : `About ${fields.length} fields`,
    pendingSummaryWholeRow: "Whole-row existence",
    pendingSummaryChanges: (n) => (n === 1 ? "1 schema change" : `${n} schema changes`),
    pendingSummaryDeletion: (sources, rows, derived) =>
      `${sources} source(s) · ${rows} row(s) · ${derived} derived`,
    pendingEmptyTitle: "No matching pending items",
    pendingEmptyDesc: "Try switching status, type, or slot filters.",
    pendingOpenDetail: "Open details",
    pendingBadgeBlocked: "Blocked by deletion",
    pendingBadgeOverdue: "Overdue",
    pendingBadgeUserSessionOnly: "User session only",
    pendingBackToList: "Pending items",
    pendingItemVerLabel: "Item version",
    pendingReasonLabel: "Reason",
    pendingOpenedByLabel: "Opened by",
    pendingOpenedAtLabel: "Opened at",
    pendingTargetLabel: "Target",
    pendingUnitLabel: "Conflict unit",
    pendingRefusedBanner: ({ decision, reason, fields = [] }) => {
      if (decision === "confirm" && reason === "first_creation")
        return "Cannot be confirmed: after a deletion, what it would undo is the write that creates this row or entity, which cannot be undone. You can reject it. To change a value, write it; to have the row or entity gone, revoke it.";
      const what =
        reason === "row_left_absent"
          ? "it would leave the entity without a value on any day"
          : reason === "required_left_empty"
            ? `it would leave a required field without a value${fields.length > 0 ? ` (${fields.join(", ")})` : ""}`
            : undefined;
      if (what !== undefined && decision === "confirm")
        return `Cannot be confirmed: ${what}. You can reject it. To change a value, write it; to have the row or entity gone, revoke it.`;
      if (what !== undefined && decision === "take_previous")
        return `Cannot go back to before the conflict: ${what}. Choose one of the others.`;
      return `This cannot be done now: ${decision}.`;
    },
    pendingBlockedBanner: (expiresAt) =>
      `Target is affected by a pending deletion and cannot be resolved now. Latest grace deadline: ${expiresAt}.`,
    pendingSwitchBlockedBanner: (expiresAt) =>
      `This change rebuilds a table a pending deletion affects, and the deletion could not be cancelled after that: it cannot be confirmed now, but can be rejected. Once the deletion has run or is cancelled, the same draft can be confirmed. Latest grace deadline: ${expiresAt}.`,
    pendingSourceDeletionLost: (tables) =>
      `Once confirmed, a source that recorded something in ${tables} until then can no longer be deleted, with anything it recorded in other tables, and neither can one that later changes the records there. If something is to go, delete it first and wait until that deletion has run.`,
    pendingResolveSourceDeletionLost: (tables) =>
      `A source that recorded something in ${tables} until the switch can no longer be deleted, with anything it recorded in other tables, and neither can one that later changes the records already there. Records added after it can be deleted by their source.`,
    pendingBlockedDeletionsLabel: "Blocking deletions",
    pendingBlockedOpen: (n) => `Open ${n}`,
    pendingOverdueBanner: (expiresAt) =>
      `Grace period ended at ${expiresAt}; awaiting permanent removal. Cancellation is no longer available.`,
    pendingResolvedBanner: (decision, actor, at, seq) =>
      `Resolved at ${at} by ${actor} (decision: ${decision}, op #${seq}).`,
    pendingExecutedBanner: (reason, at, seq) =>
      `Permanently removed at ${at} (reason: ${reason}, op #${seq}).`,
    pendingSupersededBanner: (reason, at, by) =>
      by !== undefined
        ? `Superseded at ${at} (reason: ${reason}, op #${by}).`
        : `Superseded at ${at} (reason: ${reason}).`,
    pendingMismatchBanner:
      "This item changed since you loaded it. Updated details and item version are shown above — nothing was resent automatically. Review the updated details and check the box below before submitting again.",
    pendingMismatchReviewAck: "I have reviewed the updated details",
    pendingMismatchConfirmHint:
      "Check the box above after reviewing the updated details to re-enable the action buttons.",
    pendingClosedErrorBanner: (detail) => `This item is already closed: ${detail}`,
    pendingReadFirstBanner:
      "Web sessions do not fall back on earlier reads. Reload this item's details before submitting a decision.",
    pendingForbiddenBanner:
      "This decision now requires a user session and cannot be submitted from the web viewer. Details have been reloaded — use the confirmation page or CLI instructions below.",
    pendingResolveSuccessBanner: (decision, itemVer) =>
      `Submitted decision "${decision}" (new item version ${itemVer}).`,
    pendingResolveSuccessCancelled: (rowsCount) =>
      `Privacy deletion cancelled (${rowsCount} row(s) restored).`,
    pendingResolveSuccessSchema: (sv) => `Schema change switched to v${sv}.`,
    pendingResolveSchemaNotSwitched: (state, progress) => {
      if (state === "failed") {
        return "Schema change was confirmed, but the migration failed and the schema has not switched.";
      }
      const prog = progress !== undefined ? ` (${progress.done}/${progress.total})` : "";
      const stateLabel =
        state === "building" ? "migration still building" : (state ?? "in progress");
      return `Schema change was confirmed, but has not switched yet (${stateLabel}${prog}).`;
    },
    pendingResolveSchemaFailure: (table, field, row, reason) =>
      `Migration failure at ${table}.${field} (row ${row}: ${reason})`,
    pendingUnknownDecisionsHint: (decisions) =>
      `Decisions not supported in this viewer version: ${decisions.join(", ")}.`,
    pendingActionsHeading: "Resolve item",
    pendingNoteLabel: "Note (optional)",
    pendingNotePlaceholder: "Add an optional note…",
    pendingSubmitting: "Submitting…",
    pendingNoActionsAvailable: "No decisions can be submitted directly in the viewer right now.",
    pendingUserSessionOnlyTitle: "Requires user session in person",
    pendingUserSessionOnlyDesc: (decisions) =>
      `These decisions are restricted to a user session and have no direct submit button here: ${decisions.join(", ")}.`,
    pendingServerConfirmBtn: "Open confirmation page",
    pendingServerConfirmUnavailable:
      "No confirmation link was returned for this item. Reload details or resolve from the CLI.",
    pendingLocalCommandHint: "Local mode: run this exact command in your terminal:",
    pendingCopyCommand: "Copy command",
    pendingCopiedCommand: "Copied",
    pendingAwaitingProposalHeading: "Proposed change",
    pendingAwaitingCurrentHeading: "Current row state",
    pendingAwaitingImpactHeading: "Impact if confirmed",
    pendingProposalRevoke: "Proposes revoking this record",
    pendingProposalRevert: (seq, includeLater) =>
      includeLater
        ? `Proposes reverting op #${seq} (including later writes)`
        : `Proposes reverting op #${seq}`,
    pendingImpactOverwritten: "Values overwritten",
    pendingImpactFilledGaps: "Gaps filled",
    pendingImpactReverted: "Later writes reverted",
    pendingImpactReferrers: "Still referenced by",
    pendingConflictEffectiveHeading: "Effective side",
    pendingConflictCandidatesHeading: "Candidates",
    pendingConflictPreviousHeading: "Merge base (previous)",
    pendingConflictRevertedByPrevious: "Writes reverted if you choose Revert to previous",
    pendingDroppedFields: (fields) =>
      `Reverting does not write back these fields, dropped from the schema since: ${fields}`,
    pendingConflictSelectCandidate: (name) => `Select candidate ${name}`,
    pendingConflictCandidateSelected: "Selected",
    pendingConflictCandidateHeader: (name) => `Candidate ${name}`,
    pendingConflictNoExists: "No row existed here",
    pendingFlaggedKeysHeading: "Matched duplicate keys & values",
    pendingFlaggedRelatedHeading: "Suspected duplicate rows",
    pendingSchemaDraftLabel: "Draft ID",
    pendingSchemaTargetSv: (fromSv, toSv) => `Schema v${fromSv} → v${toSv}`,
    pendingSchemaChangesHeading: "Schema changes",
    pendingSchemaRenamedFrom: (fromName) => `Renamed from: ${fromName}`,
    pendingSchemaDestructive: "Destructive",
    pendingSchemaIncompatible: "Incompatible with old writes",
    pendingSchemaAuto: "Auto-applicable",
    pendingSchemaNeverWritten: "Never written",
    pendingSchemaImpactHeading: "Estimated impact",
    pendingSchemaRowsAffected: (n) => `Rows affected: ${n}`,
    pendingSchemaDerivedChanged: "Derived tables updated",
    pendingSchemaEstimatedSec: (sec) => `Estimated pause: ~${sec}s`,
    pendingSchemaTrialSummary: (rows, failed) => `Trial check: ${rows} row(s), ${failed} failed`,
    pendingMigrationState: (x) =>
      x === "building" ? "In progress" : x === "failed" ? "Failed" : x,
    pendingSchemaMigrationHeading: "Migration status",
    pendingDeletionGraceHeading: "Grace period countdown",
    pendingDeletionCountdownLabel: "Time remaining",
    pendingDeletionAbsoluteDeadline: (at) => `Absolute deadline: ${at}`,
    pendingDeletionGraceEndedNote:
      "Your device clock is past the deadline. If the service still has time left, you can still try cancelling below.",
    deletionCancelCondition:
      "It can be cancelled until then, unless a row it changes is written to. If you may change your mind, cancel first, then write.",
    deletionCancelSooner:
      "Another deletion of the same row is carried out then, and this one can no longer be cancelled after it. To keep the content, cancel this one before that. Carried out first:",
    deletionErasedAt: (at) => `The content is erased at ${at}`,
    deletionLimitDue: "Time is up",
    deletionLimitDueOther:
      "Another deletion of the same row is being carried out, and this one can no longer be cancelled after it:",
    deletionUncancellable: "It can no longer be cancelled",
    deletionUncancellableErased: "Another deletion of the same row was carried out:",
    deletionUncancellableWritten: "A row it changes was written to after it was confirmed.",
    deletionCancelFirst:
      "Other deletions of the same or connected rows were confirmed after this one. To have those back too, cancel them first, in this order: cancelling this one first may leave them impossible to cancel, and each is then carried out when it is due.",
    deletionRowsCameBack:
      "Another deletion had taken these rows. A field they lack was made optional since, so this cancellation brings them back. The fields that have a value again follow the colon; what was erased does not come back.",
    deletionNotCancelled: (at) =>
      `Not cancelled. This deletion is still carried out at ${at}, and its content is erased then.`,
    deletionCancelOthers: (until) =>
      `Cancelling one of these first may let this one be cancelled${until === undefined ? "" : `, until ${until} at the latest`}.`,
    deletionStillPending:
      "These deletions of the same or connected rows are still pending and may now hold each other up. To have them back too, cancel them in this order, the last confirmed first; one that cannot be cancelled is carried out when it is due.",
    deletionDue: (at) => `due ${at}`,
    deletionDueSooner: (until) => `can be cancelled only until ${until}`,
    deletionDueUncancellable: "can no longer be cancelled",
    pendingDeletionSourcesHeading: "Sources to delete",
    pendingDeletionRowsHeading: "Affected rows",
    pendingDeletionTruncated: (shown, total) => `Showing first ${shown} of ${total}`,
    pendingDeletionStatesHeading: "Removal progress",
    pendingDeletionUnmanagedBackup: "Unmanaged backups",
    pendingDeletionDeferredNextStart: "Deferred to next start if service is offline at expiry",
    pendingPartialDeletedNote:
      "Some values are omitted due to a pending deletion (not rendered as null).",

    sourceDeleteAction: "Delete source data…",
    privacyDeleteTitle: "Privacy deletion by source",
    privacyDeleteScopeNote:
      "Deletes by source data, after a grace period. Whole-slot deletion is not available in the web viewer.",
    privacyDeleteTotals: (sources, rows, derived) =>
      `Affects ${sources} source(s) · ${rows} row(s) · ${derived} derived`,
    privacyDeleteGraceNote: "If confirmed now, the grace period ends at:",
    privacyDeleteHandleExpires: (at) => `Preview valid until ${at}`,
    privacyDeleteLocalDeferred:
      "Local mode: if SaveSlot is not running at expiry, permanent removal runs on next start.",
    privacyDeleteAffectedSources: "Sources included",
    privacyDeleteAffectedRows: "Affected rows preview",
    privacyDeleteAffectedArtifacts: "Artifacts reading this slot",
    privacyDeleteArtifactsNote:
      "Artifact Specs and prior revisions are outside the deletion cascade.",
    privacyDeleteOtherEffects: "Additional effects",
    privacyDeleteNotDeleted: "Not deleted",
    privacyDeleteConfirmBtn: "Confirm privacy deletion",
    privacyDeleteConfirmUpdatedBtn: "Confirm updated deletion",
    privacyDeleteConfirming: "Confirming…",
    privacyDeleteOutdatedBanner:
      "Slot data changed since this preview was generated. The updated impact is shown above — nothing was submitted automatically. Review the updated preview and check the box below before confirming.",
    privacyDeleteReviewAck: "I have reviewed the updated deletion impact",
    privacyDeleteRefusedBanner: (code, reason, kind) => {
      if (kind === "pending_items_touched") {
        return "This source cannot be deleted in this version while an affected record has an open pending item. Resolve the linked item(s) first, then try deleting again.";
      }
      if (reason === "source") {
        return "This deletion can no longer proceed because one or more sources are already pending deletion or removed.";
      }
      return `This deletion can no longer proceed because the data changed (${reason ?? code}).`;
    },
    privacyDeleteRefusedDeletionsLabel: "Related deletion items",
    privacyDeleteUnsupportedBanner: (kind) => {
      if (kind === "pending_items_touched") {
        return "This source cannot be deleted in this version while an affected record has an open pending item (such as a flagged duplicate). Resolve the linked item(s) first, then try deleting again.";
      }
      if (kind === "external_key") {
        return "This source cannot be deleted in this version because it affects a table with an external key.";
      }
      return "Deleting this source is not supported in this version of SaveSlot.";
    },
    privacyDeleteUnsupportedItemsLabel: "Pending items to resolve first",
    privacyDeleteExpiredBanner:
      "This deletion preview expired. Refresh the preview before confirming.",
    privacyDeleteExecutedBanner: (itemId) =>
      `This preview was already confirmed as deletion item ${itemId}.`,
    privacyDeleteReplayedBanner:
      "This confirmation was already processed earlier. Open the deletion item to check its current status or cancel if it is still within the grace period.",
    privacyDeleteRefreshPreview: "Refresh preview",
    privacyDeleteReceiptTitle: "Privacy deletion scheduled",
    privacyDeleteReceiptDesc: (itemId) => `Created deletion item ${itemId}.`,
    privacyDeleteCancelBtn: "Cancel deletion",
    privacyDeleteCancelling: "Cancelling…",
    privacyDeleteCancelledBanner: "Deletion cancelled and affected data restored.",
    privacyDeleteGraceExpiredBanner:
      "The grace period has ended, so this deletion can no longer be cancelled.",
    privacyDeleteShowMoreRows: (remaining) => `Show more rows (${remaining} remaining)`,
    privacyDeleteRowResultLabels: {
      deleted: "Row deleted",
      kept_fields_cleared: "Kept, some fields cleared",
      fields_reverted: "Reverted to earlier values",
      resegmented: "Time ranges adjusted",
      sources_changed: "Source links updated",
    },
    privacyDeleteRowComesBack: "Comes back after the deletion (not there before)",
    privacyDeleteNotDeletedLabels: {
      external_file: "External files outside SaveSlot",
      schema_text: "Table and field schema text",
      retained_metadata: "Operation metadata (timestamps, actors, row existence)",
      connection_names: "Connected client names",
      operation_labels: "Operation labels and task names",
    },
    privacyDeleteRemovesOthersHeading: "Removes data written by other writers",
    privacyDeleteRemovesOthersNote:
      "Deleting these sources lets an earlier undo, revoke, or decision take effect and remove data written by another writer.",
    privacyDeleteRemovesOthersWriters: (writers) => `Writers affected: ${writers.join(", ")}`,
    privacyDeleteGoesBack: (field, value) => `${field} goes back to ${value}`,
    privacyDeleteReappears: (periods) => `The values for this period will reappear: ${periods}`,
    privacyDeleteHistoryHeading: "Rows that lose part of their history",
    privacyDeleteHistoryNote:
      "Once the deletion is carried out, what these rows were from the operation shown to the confirmation can no longer be read, fields not deleted included.",
    privacyDeleteHistoryValuesStay: "Its values do not change",
    privacyDeleteShorterHeading: "Values not deleted that will be read on fewer days",
    privacyDeleteShorterNote:
      "These values are not part of this deletion, but on the days shown below they can no longer be read after it.",
    privacyDeleteShorterFirst: (shown, total) => `${total} in all; the first ${shown} are listed`,
    privacyDeleteShorterLost: (period, reason) => `Not read: ${period} (${reason})`,
    privacyDeleteShorterReasons: {
      end_recomputed: "written without an end, and now ends earlier",
      no_required_value: "a field this row needs has no value there any more",
      revoked: "a revoke now reaches these days",
      covered: "another write now reaches these days",
      undone: "an undo leaves no value on these days",
      undecided: "this write waits for a decision again",
      closed_with_item: "this write conflicts there, and its item is closed already",
      constant_deleted: "the schema's constant goes with the values it was filled beside",
      judged_again: "this write no longer applies on these days",
    },
    privacyDeleteShorterLeft: (periods) => `Still read: ${periods}`,
    privacyDeleteShorterNoneLeft: "Read on no day any more",
    privacyDeleteShorterConstant: "the schema's constant",
    privacyDeleteOverriddenHeading: "Periods an earlier conflict decision will cover",
    privacyDeleteOverriddenNote:
      "What stands in these periods is not deleted itself: a value, or none where somebody revoked it. After these sources are deleted, the value chosen in an earlier conflict extends over them.",
    privacyDeleteOverriddenBy: (decision) => `From the conflict decision: ${decision}`,
    privacyDeleteNowEffectiveHeading: "Pending writes that will now take effect",
    privacyDeleteItemBecomes: (becomes) =>
      becomes === "superseded" ? "Item closes" : "Item stays open",
    privacyDeleteNowAwaitingHeading: "Writes needing confirmation after deletion",
    privacyDeleteGroupKeysClearedHeading: "Derived summary groups cleared",
    privacyDeleteGroupKeysClearedRow: (table, count) => `${table}: ${count} group(s) cleared`,
    privacyDeleteSupersededCount: (n) => `Pending items closed: ${n}`,
    privacyDeleteDanglingRefsCount: (n) => `References left pointing to deleted rows: ${n}`,
    privacyDeleteOrphanedSourcesCount: (n) => `Sources left with no remaining rows: ${n}`,

    listHeading: "Artifacts",
    listSubtitle: "Live views built by your agents, refreshed as your data changes.",
    searchPlaceholder: "Filter by title…",
    allSlots: "All slots",
    emptyListTitle: "No Artifacts yet",
    emptyListDesc: "Ask your agent to build a live page from your slot data.",
    emptySearchTitle: "No matching Artifacts",
    emptySearchDesc: "Clear the search box or pick another slot.",
    healthOk: "Healthy",
    healthBroken: "Needs repair",
    healthSourceRemoved: "Source removed",
    revBadge: (rev) => `Rev ${rev}`,
    updatedByAt: (actor, time) => `${actor} · Updated ${time}`,
    you: "You",
    youWithin: "you",
    slotLabel: (slot) => `Slot ${slot}`,
    slotShort: (index, tail) => `Slot ${index} (···${tail})`,
    lastChecked: (time) => `Checked ${time}`,
    refreshing: "Refreshing…",
    editLayout: "Edit layout",
    revisions: "Revisions",
    healthCheck: "Health",
    deleteArtifact: "Delete",
    hiddenBlocksNotice: (n) =>
      n === 1
        ? "1 block hidden — open Edit layout to show it"
        : `${n} blocks hidden — open Edit layout to show them`,

    layoutTitle: "Adjust layout",
    layoutSaved: "Layout saved",
    conflictReloadMsg: "A newer revision exists. Reload the latest version before saving.",
    queriesNeedAgentMsg:
      "The web viewer only edits display layout. Ask your agent to update queries or parameters.",

    revisionsTitle: "Revisions",
    revisionsHint:
      "You can restore revisions whose queries and parameters match the current revision. Ask your agent to restore earlier query changes.",
    currentRevTag: "Current",
    restoreBtn: "Restore",
    restoring: "Restoring…",
    restoreConfirm: (rev) =>
      `Restore revision ${rev}? This creates a new revision with that layout.`,
    restoreBlockedQueryDiff: "Query part differs — ask your agent to restore",
    restoreDone: (rev) => `Restored as revision ${rev}`,
    loadMoreRevisions: "Load older revisions",
    noRevisions: "No revisions found",

    healthTitle: "Artifact health",
    recheckHealth: "Recheck",
    checkingHealth: "Checking…",
    healthOkSummary: "All queries and block bindings are healthy.",
    healthBrokenSummary:
      "One or more queries or bindings failed. Share these details with your agent to fix.",
    healthMomentarySummary:
      "Some data comes from a source that cannot be reached right now, so not everything could be checked. Nothing needs repair: check again later.",
    healthUnsettledSummary:
      "This Artifact is marked as needing repair, but some of its data comes from a source that cannot be reached right now, so this check could not tell whether it still does. Check again later.",
    healthMomentaryProblem:
      "The source cannot be reached right now. Nothing to repair: check again later.",
    healthSourceRemovedSummary:
      "The referenced slot has been removed, so this Artifact can no longer evaluate.",
    affectedBlocks: (blocks) => `Affected blocks: ${blocks.join(", ")}`,
    noProblemsListed: "No individual problems reported.",

    deleteTitle: "Delete Artifact",
    deleteWarning: (title, revCount) =>
      `Permanently delete "${title}" and all ${revCount} revision(s)? This cannot be undone (your slot data is not touched).`,
    deleteConfirmBtn: "Delete permanently",
    deleting: "Deleting…",
    sectionDefault: "Section",
    staleSuffix: " · Updated since",
    goalMetPct: (pct) => `${pct}%`,
    goalMet: "On target",
    goalGap: (gap) => `${gap} left`,
    showingLatestTimeline: (n) => `Showing latest ${n} records`,
    moreItems: (n) => `+${n} more`,
  },
};

export function getStrings(locale: ViewerLocale): ViewerStrings {
  return { ...uiStrings(locale), ...(STRINGS[locale] ?? STRINGS.en) };
}
