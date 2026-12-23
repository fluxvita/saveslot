// The viewer's names for the contract's types its browsing pages use (#639). Type-only, so that
// Vite's dev mock middleware can import it without pulling runtime workspace modules.

import type { CatalogList, CatalogTable, CatalogTables } from "@fluxvita/saveslot-contract";

/** One slot of `catalog` (`list`), its `counts` included when asked for. */
export type BrowsingCatalogSlot = CatalogList["slots"][number];

/** `catalog` (`list`)'s answer. */
export type BrowsingCatalogList = CatalogList;

/** One table of `catalog` (`table`). */
export type BrowsingCatalogTable = CatalogTable;

/** `catalog` (`table`)'s answer. */
export type BrowsingCatalogTables = CatalogTables;
