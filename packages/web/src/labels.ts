// Display name selection for schema `label` maps (never used for URLs or name resolution).

import type { ViewerLocale } from "./i18n.ts";

/**
 * Picks the best localized display name from a table or field `label` map, falling back to the
 * technical schema name when no label is defined.
 */
export function pickDisplayName(
  label: Readonly<Record<string, string>> | undefined,
  fallback: string,
  locale: ViewerLocale,
): string {
  if (label === undefined) return fallback;
  const candidates =
    locale === "zh-CN"
      ? ["zh-CN", "zh-Hans", "zh", "en", "en-US"]
      : ["en", "en-US", "zh-CN", "zh-Hans", "zh"];

  const lowerMap = new Map<string, string>();
  for (const [k, v] of Object.entries(label)) {
    const trimmed = v.trim();
    if (trimmed !== "") {
      lowerMap.set(k.toLowerCase(), trimmed);
    }
  }
  for (const key of candidates) {
    const hit = lowerMap.get(key.toLowerCase());
    if (hit !== undefined) return hit;
  }
  for (const v of lowerMap.values()) {
    return v;
  }
  return fallback;
}

/** Strips the `"<slot>."` qualifier prefix from a table name for compact display inside a slot. */
export function shortTableName(tableName: string, slotName?: string): string {
  if (slotName !== undefined && tableName.startsWith(`${slotName}.`)) {
    return tableName.slice(slotName.length + 1);
  }
  const dot = tableName.indexOf(".");
  return dot >= 0 ? tableName.slice(dot + 1) : tableName;
}
