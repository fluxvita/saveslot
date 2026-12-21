// Pure formatting and filter helpers for table record browsing and row details (#639).
// All output is plain text (never HTML or Markdown).

import type {
  EntityId,
  FieldType,
  Quantity,
  RowId,
  TargetRef,
  Value,
  WhereOp,
} from "@fluxvita/saveslot-contract";
import { formatInstantShort, getStrings, type ViewerLocale } from "./i18n.ts";

/** Valid `WhereOp` choices per declared field type (04-contract-types §4.3). */
export function validWhereOpsForType(
  fieldType: FieldType | "valid_from" | "valid_to",
): readonly WhereOp[] {
  switch (fieldType) {
    case "text":
      return ["=", "!=", "contains", "in", "is_null"];
    case "enum":
    case "ref":
      return ["=", "!=", "in", "is_null"];
    case "boolean":
      return ["=", "!=", "is_null"];
    case "integer":
    case "decimal":
    case "quantity":
      return ["=", "!=", "<", "<=", ">", ">=", "in", "is_null"];
    case "date":
    case "zoned_datetime":
    case "valid_from":
    case "valid_to":
      return ["=", "!=", "<", "<=", ">", ">=", "is_null"];
  }
}

/** Whether a `WhereOp` accepts a list of values (`in`). */
export function isListWhereOp(op: WhereOp): boolean {
  return op === "in";
}

/** Parses a `Value` for a `where` filter clause without coercing decimals through IEEE-754 float. */
export function parseFilterValue(
  raw: string,
  fieldType: FieldType | "valid_from" | "valid_to",
  op: WhereOp,
): Value | Value[] | boolean | undefined {
  const trimmed = raw.trim();
  if (op === "is_null") {
    return trimmed !== "false";
  }
  if (trimmed === "") return undefined;
  if (op === "in") {
    const items = trimmed
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s !== "");
    if (items.length === 0) return undefined;
    if (fieldType === "integer" || fieldType === "decimal") {
      return items;
    }
    return items;
  }
  if (fieldType === "boolean") {
    if (trimmed === "true") return true;
    if (trimmed === "false") return false;
    return undefined;
  }
  // Keep integer/decimal/quantity as exact decimal strings per contract §1.4.
  return trimmed;
}

export function isQuantity(value: Value | undefined): value is Quantity {
  return (
    value !== null &&
    value !== undefined &&
    typeof value === "object" &&
    "value" in value &&
    "unit" in value &&
    typeof value.value === "string" &&
    typeof value.unit === "string"
  );
}

/** Formats a contract `Value` as safe plain text without losing decimal precision. */
export function formatRecordValue(
  value: Value | undefined,
  locale: ViewerLocale,
  opts?: { readonly unit?: string; readonly timeZone?: string; readonly fieldType?: FieldType },
): string {
  const s = getStrings(locale);
  if (value === null || value === undefined) return "—";
  if (typeof value === "boolean") return value ? s.yes : s.no;
  if (isQuantity(value)) {
    return `${value.value} ${value.unit}`.trim();
  }
  if (typeof value === "string") {
    if (
      opts?.fieldType === "zoned_datetime" ||
      (/^\d{4}-\d{2}-\d{2}T/.test(value) && opts?.fieldType !== "text")
    ) {
      return formatInstantShort(value, locale, {
        includeYear: true,
        ...(opts?.timeZone !== undefined ? { timeZone: opts.timeZone } : {}),
      });
    }
    if (
      (opts?.fieldType === "decimal" || opts?.fieldType === "integer") &&
      opts.unit !== undefined &&
      opts.unit !== ""
    ) {
      return `${value} ${opts.unit}`;
    }
    return value;
  }
  const str = String(value);
  return opts?.unit !== undefined && opts.unit !== "" ? `${str} ${opts.unit}` : str;
}

/** Returns the permanent row/entity identifier of a `TargetRef`, or undefined for derived groups. */
export function recordLinkId(target: TargetRef): string | undefined {
  if (target.row !== undefined) return target.row;
  if (target.entity !== undefined) return target.entity;
  return undefined;
}

/** Formats a derived row's group key or fallback target label as plain text. */
export function formatTargetLabel(target: TargetRef, locale: ViewerLocale): string {
  if (target.row !== undefined) return target.row;
  if (target.entity !== undefined) return target.entity;
  if (target.key !== undefined) {
    const entries = Object.entries(target.key);
    if (entries.length === 0) return locale === "zh-CN" ? "汇总" : "Aggregate";
    return entries.map(([k, v]) => `${k}=${formatRecordValue(v, locale)}`).join(", ");
  }
  return target.table;
}

/**
 * Checks whether a URL record ID matches the table's expected temporal dispatch rule:
 * - state tables expect `e_...` (`entity`)
 * - event and timeless tables expect `r_...` (`row`)
 * - derived tables have no single-record `row`/`entity` lookup
 */
export function dispatchRecordTarget(
  tableKind: "base" | "derived" | "linked",
  timeType: "none" | "event" | "state" | undefined,
  id: string,
):
  | { readonly kind: "row"; readonly row: RowId }
  | { readonly kind: "entity"; readonly entity: EntityId }
  | undefined {
  if (tableKind === "derived") return undefined;
  if (timeType === "state") {
    return id.startsWith("e_") ? { kind: "entity", entity: id as EntityId } : undefined;
  }
  if (timeType === "event" || timeType === "none") {
    return id.startsWith("r_") ? { kind: "row", row: id as RowId } : undefined;
  }
  return undefined;
}
