// The codes and reasons the kernel's errors carry (contract-core, 04-contract-types §9).
// A slot name refused for the shape of a slot ID (03-data-model/10 «Names»), for the outer layers.
// The event format version an event belongs to (09-event-format §1.7), for export files outside.
// The canonical JSON form (JCS) request keys are computed over (04-contract §14), for the service
// layer's own operations (Artifacts).
// The kind of a principal from its ID, for the outer layers.
export {
  byPrincipalKind,
  canonicalize,
  eventFormatVersion,
  hasSlotIdShape,
  JcsError,
  type JcsValue,
  KERNEL_OUTER_ERROR_REASONS,
  type KernelErrorCode,
  type KernelErrorDetail,
  type KernelErrorReason,
  principalKind,
} from "@fluxvita/saveslot-contract-core";
export * from "./apply/index.ts";
export * from "./audit/index.ts";
export * from "./delete/index.ts";
export * from "./derive/index.ts";
export * from "./judge/index.ts";
export * from "./linked/index.ts";
export * from "./log/index.ts";
export * from "./ops/index.ts";
export { actorsNow, type UserName, withUserName } from "./pending/actors.ts";
export type { DecisionResolution } from "./pending/closing.ts";
export {
  type AsOfResult,
  type CatalogInput,
  type CatalogResult,
  catalogInTx,
  deletionOverdueNotices,
  LOOKUP_DEFAULT_ROWS,
  LOOKUP_MAX_ROWS,
  type LookupReadResult,
  MAX_NOTICES,
  type NoticeCaller,
  type NoticeRefs,
  type PendingItemsNotice,
  type PendingReadResult,
  pendingItemsNotices,
  type QueryReadResult,
  READ_ROWS_THRESHOLD,
  ReadError,
  type ReadsListResult,
  type Row,
  SCALE_BOUNDS,
  type ScaleBounds,
  type SchemaUpdatedNotice,
  SEARCH_SCAN,
  type SlotState,
  type SourcesGetResult,
  type SourcesListItem,
  type SourcesListResult,
  type SourcesResult,
  SQL_DEFAULT_ROWS,
  SQL_MAX_ROWS,
  SQL_TIMEOUT_MS,
  type SqlColumn,
  type SqlReadResult,
  scaleOf,
  slotCreators,
  slotState,
  sourcesInTx,
  type TimelineResult,
  tablesChangedAt,
  taskOf,
  type VisibleSlot,
  visibleSlots,
} from "./read/index.ts";
// The business time parameter types (FromParam, ToParam, ValidParam) are time's (request and judge
// re-export them); they come out through time.
export {
  type ChangedFields,
  checkSvCompatibility,
  type EvidenceSegment,
  type Intent,
  isJsonNumber,
  JsonNumber,
  jsonNumber,
  keepNumberText,
  type NormalizedField,
  type NormalizedOp,
  type NormalizedTarget,
  type NormalizedWrite,
  type NormalizeWriteInput,
  type NormalizeWriteResult,
  normalizeWrite,
  type RequestError,
  type ResolveWriteSlotResult,
  resolveWriteSlot,
  type SlotTables,
  type WriteValidationDetail,
  type WriteWarning,
} from "./request/index.ts";
export * from "./rules/index.ts";
export * from "./schema/index.ts";
export * from "./store/anchor.ts";
export * from "./store/anchor-check.ts";
export * from "./store/appended.ts";
export * from "./store/commit-count.ts";
export * from "./store/format-v1.ts";
export { type HashColumn, hashParams, hashText, storedAsBytes } from "./store/log-columns.ts";
export * from "./store/ports.ts";
export {
  type RestorePoint,
  restoreAt,
  restoreHistory,
  restorePoint,
  seenOfVer,
} from "./store/restore-point.ts";
export { goesBackToSavepoint } from "./store/savepoint.ts";
export { mergedSegments, type SegmentColumns, segmentColumns } from "./store/segments.ts";
export * from "./store/session-role.ts";
export { noteSqlReader, type SqlReader, sqlReaderOf } from "./store/sql-reader.ts";
export { countOthersAtWork, takingTurns } from "./store/turns.ts";
export * from "./store/upgrade.ts";
export * from "./time/index.ts";
export * from "./upgrade/index.ts";
export { readCitations } from "./write/citations.ts";
