// Temporary contract extensions for the 0.6.0 web viewer browsing and human-step pages (#639),
// aligned with spec PR #1298. Keep this module type-only so Vite's dev mock middleware can import
// it without pulling runtime workspace modules. Remove each extension once the matching backend
// contract types land in `@fluxvita/saveslot-contract`.

import type {
  CatalogList,
  CatalogTable,
  CatalogTables,
  EntityId,
  QueryParams,
  RowId,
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
