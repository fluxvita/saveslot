// Reads (docs/zh-CN/spec/02-architecture.md §4 `read`): `query` in this version.

export {
  ACTIVITY_SCAN,
  type ActivityEntry,
  type ActivityFeedResult,
  type ActivityPosition,
  type ActivityTablesResult,
  activityInTx,
  tablesChangedAt,
} from "./activity.ts";
export {
  type CatalogInput,
  type CatalogListResult,
  type CatalogResult,
  type CatalogSchemaResult,
  type CatalogTablesResult,
  catalogInTx,
  type LinkedCatalogFacts,
  policyGetInTx,
  type SlotPolicy,
} from "./catalog.ts";
export { changesInTx } from "./changes.ts";
export { derivedParams } from "./derived.ts";
export { draftDocument, ruleTexts, ruleTextsOf, slotDocument } from "./documents.ts";
export { lastExecutedDeletionInTx } from "./executed-deletion.ts";
export { FORMER_VERSIONS, formerVersions } from "./former.ts";
export {
  asOfInTx,
  type HistoryInput,
  type HistoryOutput,
  historyMode,
  historyTarget,
  taskOf,
} from "./history.ts";
export { historyInTx } from "./history-op.ts";
export * from "./linked.ts";
export {
  LOOKUP_DEFAULT_ROWS,
  LOOKUP_MAX_ROWS,
  type LookupInput,
  type LookupOutput,
  type LookupReadResult,
  lookupInTx,
  lookupLinkedStatement,
} from "./lookup.ts";
export {
  deletionOverdueNotices,
  type LastSv,
  lastReadSv,
  MAX_NOTICES,
  type NoticeCaller,
  type NoticeRefs,
  type PendingItemsNotice,
  pendingItemsNotices,
  type SchemaUpdatedNotice,
  schemaUpdatedNoticesWith,
} from "./notices.ts";
// Paging, for lists outside this module (the management operations).
export { digest, limitOf, pageAfter, positionOf } from "./page.ts";
export {
  type PendingInput,
  type PendingReadResult,
  pendingInTx,
  pendingItemNowInTx,
  pendingItemTypeInTx,
} from "./pending.ts";
export {
  profileOf,
  SCALE_BOUNDS,
  type Scale,
  type ScaleBounds,
  scaleOf,
  type TableProfile,
} from "./profile.ts";
export { fingerprint, type QueryInput, type QueryOutput, queryInTx } from "./query.ts";
export { type ReadsListResult, readsListInTx } from "./reads-list.ts";
export { rangeOf } from "./rows.ts";
export { logPosition, restoreCount } from "./select.ts";
export {
  type NamedTable,
  resolveTableAt,
  type SlotState,
  slotCreators,
  slotState,
  type Visibility,
  type VisibleSlot,
  visibleSlots,
  wholeSlot,
} from "./slots.ts";
export {
  SEARCH_SCAN,
  type SourcesGetResult,
  type SourcesListItem,
  type SourcesListResult,
  type SourcesResult,
  searchForm,
  sourcesInTx,
} from "./sources.ts";
export {
  analyzeSqlInTx,
  type LinkedSqlFetch,
  type LinkedSqlRef,
  READ_ROWS_THRESHOLD,
  SQL_DEFAULT_ROWS,
  SQL_MAX_ROWS,
  SQL_TIMEOUT_MS,
  type SqlColumn,
  type SqlInput,
  type SqlNames,
  type SqlOutput,
  type SqlReadResult,
  sqlInTx,
  sqlLinkedRefs,
  UnknownVersion,
} from "./sql.ts";
export { timelineInTx } from "./timeline.ts";
export * from "./types.ts";
