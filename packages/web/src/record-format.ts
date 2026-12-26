// Pure formatting and filter helpers for table record browsing and row details (#639).
// All output is plain text (never HTML or Markdown).

import type {
  EntityId,
  FieldType,
  Marks,
  Quantity,
  RowId,
  TargetRef,
  Value,
  WhereOp,
} from "@fluxvita/saveslot-contract";
import { formatInstantShort, getStrings, type ViewerLocale } from "./i18n.ts";

/** Valid `WhereOp` choices per declared field type (04-contract-types §4.3). */
export function validWhereOpsForType(fieldType: FieldType): readonly WhereOp[] {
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
      return ["=", "!=", "<", "<=", ">", ">=", "is_null"];
  }
}

/** Whether a `WhereOp` accepts a list of values (`in`). */
export function isListWhereOp(op: WhereOp): boolean {
  return op === "in";
}

const INTEGER_RE = /^-?\d+$/;
const DECIMAL_RE = /^-?\d+(?:\.\d+)?$/;

function parseQuantityItem(rawItem: string, defaultUnit?: string): Quantity | undefined {
  const t = rawItem.trim();
  if (t === "") return undefined;
  // Accept explicit "<decimal> <unit>" (e.g. "5000 m") or bare "<decimal>" paired with a unit.
  const inlineMatch = /^(-?\d+(?:\.\d+)?)\s+(\S+(?:\s+\S+)*)$/.exec(t);
  if (inlineMatch?.[1] !== undefined && inlineMatch[2] !== undefined) {
    return { value: inlineMatch[1], unit: inlineMatch[2] };
  }
  const unit = defaultUnit?.trim() ?? "";
  if (unit !== "" && DECIMAL_RE.test(t)) {
    return { value: t, unit };
  }
  return undefined;
}

/**
 * Parses a `Value` for a `where` filter clause without coercing decimals through IEEE-754 float.
 * Quantity fields always produce `{ value, unit }` (or `Quantity[]` for `in`) per 04-contract.
 */
export function parseFilterValue(
  raw: string,
  fieldType: FieldType,
  op: WhereOp,
  defaultUnit?: string,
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
    if (fieldType === "quantity") {
      const quantities: Quantity[] = [];
      for (const item of items) {
        const parsed = parseQuantityItem(item, defaultUnit);
        if (parsed === undefined) return undefined;
        quantities.push(parsed);
      }
      return quantities;
    }
    if (fieldType === "integer") {
      return items.every((item) => INTEGER_RE.test(item)) ? items : undefined;
    }
    if (fieldType === "decimal") {
      return items.every((item) => DECIMAL_RE.test(item)) ? items : undefined;
    }
    return items;
  }
  if (fieldType === "boolean") {
    if (trimmed === "true") return true;
    if (trimmed === "false") return false;
    return undefined;
  }
  if (fieldType === "quantity") {
    return parseQuantityItem(trimmed, defaultUnit);
  }
  if (fieldType === "integer") {
    return INTEGER_RE.test(trimmed) ? trimmed : undefined;
  }
  if (fieldType === "decimal") {
    return DECIMAL_RE.test(trimmed) ? trimmed : undefined;
  }
  return trimmed;
}

export interface FilterDraftInput {
  readonly id: number;
  readonly field: string;
  readonly op: WhereOp;
  readonly value: string;
  readonly unit?: string | undefined;
}

export interface FilterFieldMeta {
  readonly name: string;
  readonly type: FieldType;
  readonly unit?: string | undefined;
}

export interface AppliedFilterClause {
  readonly field: string;
  readonly op: WhereOp;
  readonly value: Exclude<ReturnType<typeof parseFilterValue>, undefined>;
}

export type ValidateFilterDraftsResult =
  | { readonly ok: true; readonly filters: readonly AppliedFilterClause[] }
  | { readonly ok: false; readonly invalidIds: readonly number[] };

/**
 * Validates every filter draft before applying. Never drops unparseable drafts: if any draft is
 * invalid, returns its IDs so the UI keeps all drafts intact and highlights what needs fixing.
 */
export function validateFilterDrafts(
  drafts: readonly FilterDraftInput[],
  fieldMap: ReadonlyMap<string, FilterFieldMeta>,
): ValidateFilterDraftsResult {
  const filters: AppliedFilterClause[] = [];
  const invalidIds: number[] = [];
  for (const draft of drafts) {
    const meta = fieldMap.get(draft.field);
    if (meta === undefined) {
      invalidIds.push(draft.id);
      continue;
    }
    const effectiveUnit =
      meta.type === "quantity" ? (draft.unit !== undefined ? draft.unit : meta.unit) : undefined;
    const parsed = parseFilterValue(draft.value, meta.type, draft.op, effectiveUnit);
    if (parsed === undefined) {
      invalidIds.push(draft.id);
      continue;
    }
    filters.push({ field: draft.field, op: draft.op, value: parsed });
  }
  if (invalidIds.length > 0) {
    return { ok: false, invalidIds };
  }
  return { ok: true, filters };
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

/**
 * Whether a deletion took what a row does not give: a field, or an end of its interval. An empty
 * value and an open end are `null` (04-contract-types «4.1 A row in a read result»).
 */
export function isDeletedValue(
  value: Value | undefined,
  marks: Pick<Marks, "partially_deleted"> | undefined,
): boolean {
  return value === undefined && marks?.partially_deleted === true;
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
    if (opts?.fieldType === "zoned_datetime") {
      return formatInstantShort(value, locale, {
        includeYear: true,
        ...(opts.timeZone !== undefined ? { timeZone: opts.timeZone } : {}),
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

/** A target's table: one dropped since is told so, as another may have the name it had. */
export function formatTargetTable(target: TargetRef, locale: ViewerLocale): string {
  if (target.dropped_table === undefined) return target.table;
  return `${target.table} (${locale === "zh-CN" ? "已移除" : "dropped"}, ${target.dropped_table})`;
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
 * - derived and linked tables have no single-record `row`/`entity` lookup (04-contract §10 `query`)
 */
export function dispatchRecordTarget(
  tableKind: "base" | "derived" | "linked",
  timeType: "none" | "event" | "state" | undefined,
  id: string,
):
  | { readonly kind: "row"; readonly row: RowId }
  | { readonly kind: "entity"; readonly entity: EntityId }
  | undefined {
  if (tableKind === "derived" || tableKind === "linked") return undefined;
  if (timeType === "state") {
    return id.startsWith("e_") ? { kind: "entity", entity: id as EntityId } : undefined;
  }
  if (timeType === "event" || timeType === "none") {
    return id.startsWith("r_") ? { kind: "row", row: id as RowId } : undefined;
  }
  return undefined;
}
