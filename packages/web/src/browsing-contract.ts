// Temporary contract extensions for the 0.6.0 web viewer browsing and human-step pages (#639),
// aligned with spec PR #1298. Keep this module type-only so Vite's dev mock middleware can import
// it without pulling runtime workspace modules. Remove each extension once the matching backend
// contract types land in `@fluxvita/saveslot-contract`.

import type {
  CatalogList,
  CatalogTable,
  CatalogTables,
  Connection,
  DeletionDetail,
  DeletionPreviewResult,
  EntityId,
  FieldName,
  Instant,
  PendingListResult,
  QueryParams,
  RowId,
  SourceId,
  SourcesGetResult,
  TargetRef,
} from "@fluxvita/saveslot-contract";

/** Stable table identifier (`t_...`), unchanged across table renames. */
export type TableId = string;

/** One table entry in `catalog` (`list`) extended with its stable `table_id`. */
export type BrowsingCatalogSlotTable = CatalogList["slots"][number]["tables"][number] & {
  table_id: TableId;
};

/** One slot entry in `catalog` (`list`) extended with opt-in `counts` and table IDs. */
export type BrowsingCatalogSlot = Omit<CatalogList["slots"][number], "tables"> & {
  counts?: { rows: number; pending: number };
  tables: BrowsingCatalogSlotTable[];
};

/** `catalog` (`list`) response with 0.6.0 viewer fields. */
export type BrowsingCatalogList = Omit<CatalogList, "slots"> & {
  slots: BrowsingCatalogSlot[];
};

/** One table in `catalog` (`table`) extended with its stable `table_id`. */
export type BrowsingCatalogTable = CatalogTable & {
  table_id: TableId;
};

/** `catalog` (`table`) response with 0.6.0 viewer fields. */
export type BrowsingCatalogTables = Omit<CatalogTables, "tables"> & {
  tables: BrowsingCatalogTable[];
};

/** `query` parameters extended with single-record lookup by `row` or `entity`. */
export type BrowsingQueryParams = QueryParams & {
  row?: RowId;
  entity?: EntityId;
};

/** Value-free one-line summary returned by `pending` (`list`) when `summary: true`. */
export interface BrowsingPendingSummary {
  fields?: FieldName[];
  changes?: number;
  totals?: { sources: number; rows: number; derived: number };
}

/** One item in `pending` (`list`) with optional `summary`. */
export type BrowsingPendingListItem = PendingListResult["items"][number] & {
  summary?: BrowsingPendingSummary;
};

/** `pending` (`list`) response with optional summaries. */
export type BrowsingPendingListResult = Omit<PendingListResult, "items"> & {
  items: BrowsingPendingListItem[];
};

/** Privacy deletion preview extended with absolute grace expiry timestamp (`grace_until`). */
export type BrowsingDeletionPreview = DeletionPreviewResult & {
  grace_until: Instant;
};

/** Deletion pending item detail extended with affected source and row IDs (capped at 50 each). */
export type BrowsingDeletionDetail = DeletionDetail & {
  sources: SourceId[];
  rows: TargetRef[];
};

/** Source detail extended with `produced_total` when `produced` is capped at 50 entries. */
export type BrowsingSourcesGetResult = SourcesGetResult & {
  produced_total?: number;
};

/** Connection summary extended with `last_used_at`. */
export type BrowsingConnection = Connection & {
  last_used_at?: Instant;
};
