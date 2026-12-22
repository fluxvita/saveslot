// The viewer's names for the contract's types its browsing pages use (#639). Type-only, so that
// Vite's dev mock middleware can import it without pulling runtime workspace modules.

import type {
  CatalogList,
  CatalogTable,
  CatalogTables,
  Decision,
  DeleteConfirm,
  ItemVer,
  SourceId,
} from "@fluxvita/saveslot-contract";

/** One slot of `catalog` (`list`), its `counts` included when asked for. */
export type BrowsingCatalogSlot = CatalogList["slots"][number];

/** `catalog` (`list`)'s answer. */
export type BrowsingCatalogList = CatalogList;

/** One table of `catalog` (`table`). */
export type BrowsingCatalogTable = CatalogTable;

/** `catalog` (`table`)'s answer. */
export type BrowsingCatalogTables = CatalogTables;

/** Parameters sent in the body of `POST /web/pending/{id}/resolution` (`id` is in the URL path). */
export interface WebResolveParams {
  readonly decision: Decision;
  /** Required on `/web` for all non-`cancel` resolves (zero read-record fallback). */
  readonly item_ver?: ItemVer;
  /** Required for `conflict` `take_candidate`. */
  readonly candidate?: number;
  /** Optional note; never sent for `deletion` `cancel`. */
  readonly note?: string;
}

/**
 * Privacy-only deletion preview parameters for `/web/deletions/preview`.
 * Whole-slot deletion (`kind: "slot"`) is intentionally absent on `/web` (05-browsing.md §6).
 */
export type WebPrivacyDeletionPreviewParams =
  | {
      readonly sources: readonly SourceId[];
      readonly limit?: number;
      readonly cursor?: string;
    }
  | {
      readonly confirm: DeleteConfirm;
      readonly limit?: number;
      readonly cursor?: string;
    };
