// Display name selection for schema `label` maps (never used for URLs or name resolution).
// Delegates directly to `pickLabel` from `@fluxvita/saveslot-contract-core` (re-exported by
// `@fluxvita/saveslot-contract`), which follows RFC 4647 subtag lookup and never crosses languages.

import { type Label, pickLabel } from "@fluxvita/saveslot-contract";

/**
 * Picks the display name matching `locale` (or a shorter prefix of its subtags), falling back to
 * the technical schema name when no label exists in that language. Never crosses to another language.
 */
export function pickDisplayName(
  label: Label | undefined,
  fallback: string,
  locale: string,
): string {
  return pickLabel(label, locale) ?? fallback;
}

/** A table's name with its slot, `slot.table`, as a read outside the slot's own path names it. */
export type QualifiedTableName = `${string}.${string}`;

/** The catalog gives a table's name without its slot, and the slot beside it. */
export function qualifiedTableName(t: {
  readonly slot: string;
  readonly table: string;
}): QualifiedTableName {
  return `${t.slot}.${t.table}`;
}

/** Strips the `"<slot>."` qualifier prefix from a table name for compact display inside a slot. */
export function shortTableName(tableName: string, slotName?: string): string {
  if (slotName !== undefined && tableName.startsWith(`${slotName}.`)) {
    return tableName.slice(slotName.length + 1);
  }
  const dot = tableName.indexOf(".");
  return dot >= 0 ? tableName.slice(dot + 1) : tableName;
}
