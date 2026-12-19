// The compiled schema definition (docs/zh-CN/spec/09-event-format.md §7): the `compiled` block of
// `schema.compiled`. Replay, as-of reads, deletion replay and migrations read only this.
//
// `reextract` declarations are not part of the v1 compilation result (§7, §10) and are not
// admitted. Multi-field `migrate` / `backfill` and the unit `offset` key are later additions (§10).

import type { Label } from "../label.ts";
import type { FieldType, Granularity, RefTarget, Rounding, TimeDependency } from "./enums.ts";
import type {
  DecimalString,
  FieldId,
  FieldValue,
  RuleId,
  SlotId,
  TableId,
  TimeZoneName,
  UnitCode,
  VersionNumber,
} from "./values.ts";

/** Unit of a `quantity` field, from the unit vocabulary `units@1`. No `to_base` for currencies and temperatures. */
export interface CompiledUnit {
  readonly code: UnitCode;
  readonly dimension: string;
  readonly to_base?: DecimalString;
}

/** Precision of `quantity` / `decimal` fields: scale 0–12; filled with defaults by the compiler. */
export interface CompiledPrecision {
  readonly scale: number;
  readonly rounding: Rounding;
}

/** `{"sql": …}`: a restricted SQL expression bound to the previous version's table and field IDs. */
export interface SqlExpression {
  readonly sql: string;
}

/** Constant backfill: the only form that gives a value where there was none. A canonical value. */
export interface ConstBackfill {
  readonly const: FieldValue;
}

/** Keys every field has; `description` is required on every field (§7). */
interface FieldBase<T extends FieldType> {
  readonly id: FieldId;
  readonly name: string;
  readonly type: T;
  readonly description: string;
  readonly aliases?: readonly string[];
  /** For people only (§7, 07 «Display names»): absent when not given, never empty. */
  readonly label?: Label;
}

/** Keys only base table fields have. */
interface BaseFieldExtras {
  /** Present only when `true`; absent = optional (§7). */
  readonly required?: true;
  readonly migrate?: SqlExpression;
  readonly backfill?: SqlExpression | ConstBackfill;
  /** The field ID in the previous version this field comes from (rename, type change). */
  readonly from?: FieldId;
}

interface NumericBounds {
  readonly min?: DecimalString;
  readonly max?: DecimalString;
}

/** A field of a base table, by field type. */
export type CompiledBaseField = BaseFieldExtras &
  (
    | FieldBase<"text">
    | FieldBase<"boolean">
    | FieldBase<"date">
    | FieldBase<"zoned_datetime">
    | (FieldBase<"enum"> & { readonly values: readonly string[] })
    | (FieldBase<"integer"> & NumericBounds)
    | (FieldBase<"decimal"> & NumericBounds & { readonly precision: CompiledPrecision })
    | (FieldBase<"quantity"> &
        NumericBounds & { readonly unit: CompiledUnit; readonly precision: CompiledPrecision })
    | (FieldBase<"ref"> & {
        readonly ref: { readonly table: TableId; readonly target: RefTarget };
      })
  );

/** A field of a derived table: type, unit and precision are inferred by the compiler. */
export type CompiledDerivedField =
  | FieldBase<"text">
  | FieldBase<"boolean">
  | FieldBase<"date">
  | FieldBase<"zoned_datetime">
  | FieldBase<"enum">
  | FieldBase<"integer">
  | FieldBase<"ref">
  | (FieldBase<"decimal"> & { readonly precision: CompiledPrecision })
  | (FieldBase<"quantity"> & {
      readonly unit: CompiledUnit;
      readonly precision: CompiledPrecision;
    });

/** `physical`: `since` may be omitted when it equals this version's `sv` (a new physical table). */
export interface CompiledPhysical {
  readonly table: string;
  readonly since?: VersionNumber;
}

/** Time type of a base table. */
export type CompiledTime =
  | { readonly type: "none" }
  | { readonly type: "event"; readonly field: FieldId }
  | { readonly type: "state"; readonly granularity: Granularity };

interface TableBase {
  readonly id: TableId;
  readonly name: string;
  /** Required on every table (§7). */
  readonly description: string;
  readonly aliases?: readonly string[];
  /** For people only (§7, 07 «Display names»): absent when not given, never empty. */
  readonly label?: Label;
  readonly physical: CompiledPhysical;
}

interface BaseTableCommon extends TableBase {
  readonly kind: "base";
  readonly fields: readonly CompiledBaseField[];
  /** Conflict groups: a field in at most one group, each of two fields or more. */
  readonly together?: readonly (readonly FieldId[])[];
}

/** External key: 1–4 key fields. */
export type ExternalKey =
  | readonly [FieldId]
  | readonly [FieldId, FieldId]
  | readonly [FieldId, FieldId, FieldId]
  | readonly [FieldId, FieldId, FieldId, FieldId];

/**
 * A base table. `external_key` and `duplicate_keys` only on event and timeless tables; `entity_key`
 * only on state tables.
 */
export type CompiledBaseTable = BaseTableCommon &
  (
    | {
        readonly time:
          | { readonly type: "none" }
          | { readonly type: "event"; readonly field: FieldId };
        readonly external_key?: ExternalKey;
        readonly duplicate_keys?: readonly (readonly FieldId[])[];
        readonly entity_key?: never;
      }
    | {
        readonly time: { readonly type: "state"; readonly granularity: Granularity };
        /** Not empty; every key field required. */
        readonly entity_key?: readonly [FieldId, ...FieldId[]];
        readonly external_key?: never;
        readonly duplicate_keys?: never;
      }
  );

/** A derived rule. Rules keep the `rsql` version they were compiled with. */
export interface CompiledRule {
  readonly id: RuleId;
  readonly version: VersionNumber;
  readonly rsql: string;
  readonly sql: string;
  readonly time_dependency: TimeDependency;
  readonly depends_on: readonly { readonly table: TableId; readonly field: FieldId }[];
  readonly scope:
    | {
        readonly kind: "group";
        readonly key: readonly FieldId[];
        readonly key_from_free_text: boolean;
      }
    | { readonly kind: "tenant" };
}

/** A derived table. */
export interface CompiledDerivedTable extends TableBase {
  readonly kind: "derived";
  readonly rule: CompiledRule;
  readonly fields: readonly CompiledDerivedField[];
}

/**
 * A field of a linked table, as the provider gave it when the table was compiled: type, unit and
 * precision. None of a base field's write-side keys (no write), and no `ref`: a linked table's rows
 * have no stable identity to refer to or from.
 */
export type CompiledLinkedField =
  | FieldBase<"text">
  | FieldBase<"boolean">
  | FieldBase<"date">
  | FieldBase<"zoned_datetime">
  | (FieldBase<"enum"> & { readonly values: readonly string[] })
  | FieldBase<"integer">
  | (FieldBase<"decimal"> & { readonly precision: CompiledPrecision })
  | (FieldBase<"quantity"> & {
      readonly unit: CompiledUnit;
      readonly precision: CompiledPrecision;
    });

/** Time type of a linked table: an event table or a timeless one (no state table). */
export type CompiledLinkedTime =
  | { readonly type: "none" }
  | { readonly type: "event"; readonly field: FieldId };

/** Where a linked table's rows are read from, as the provider resolved it at compile time. */
export interface CompiledLink {
  /** The provider the deployment configures under this name. */
  readonly provider: string;
  /** Opaque to the kernel: kept and handed back to the provider as given. */
  readonly target: string;
  /** The provider's version of the target's structure when it was resolved. */
  readonly structure_version: string;
  /** The provider's default read window for this table, in whole hours; absent: the kernel's own. */
  readonly default_window_hours?: number;
}

/**
 * A linked table (`kind: "linked"`): defined in the log, its rows not stored by the kernel but read
 * from a provider at read time. No physical table, no write, no history.
 */
export interface CompiledLinkedTable extends Omit<TableBase, "physical"> {
  readonly kind: "linked";
  readonly link: CompiledLink;
  readonly time: CompiledLinkedTime;
  readonly fields: readonly CompiledLinkedField[];
}

export type CompiledTable = CompiledBaseTable | CompiledDerivedTable | CompiledLinkedTable;

/**
 * What a table is, by what is asked of it, so that a third kind of table is decided once here and
 * not at every check of `kind`:
 * - `hasPhysicalTable`: a base or derived table, stored in a physical table of the tenant's storage;
 * - `isWritable`: a base table, the only one written to (writes, revokes, `undo`, deletions);
 * - `hasRowHistory`: a base or derived table, whose rows have versions, history, items and sources;
 * - `isLinked`: a linked table, read from its provider.
 */
export const hasPhysicalTable = (t: CompiledTable): t is CompiledBaseTable | CompiledDerivedTable =>
  t.kind !== "linked";
export const isWritable = (t: CompiledTable): t is CompiledBaseTable => t.kind === "base";
export const hasRowHistory = (t: CompiledTable): t is CompiledBaseTable | CompiledDerivedTable =>
  t.kind !== "linked";
export const isLinked = (t: CompiledTable): t is CompiledLinkedTable => t.kind === "linked";

/** The whole compiled definition of one schema version: every table, not only the changed ones. */
export interface CompiledSchema {
  /**
   * Compiler output format version (§7): 5 for a definition with a `label`, else 4 for one with a
   * linked table's field aliases, else 3 for one with a linked table, else 2 for one with the slot's
   * `description`, else 1; unknown values stop `apply` (§1.6).
   */
  readonly compiler: 1 | 2 | 3 | 4 | 5;
  /** Restricted SQL whitelist version (e.g. `rsql@1`); unknown versions stop `apply`. */
  readonly rsql: string;
  readonly slot: SlotId;
  readonly name: string;
  readonly sv: VersionNumber;
  readonly timezone: TimeZoneName;
  /**
   * The slot's description (§7): absent when the schema document has none, never an empty string.
   * Read only: no judgement and no replay computation uses it.
   */
  readonly description?: string;
  readonly tables: readonly CompiledTable[];
}

/** Whether a linked table's field has aliases (§7): what `compiler` 4 and `v` = 4 are for. */
export function linkedAliases(
  tables: readonly {
    readonly kind: string;
    readonly fields?: readonly { readonly aliases?: readonly unknown[] }[];
  }[],
): boolean {
  return tables.some(
    (t) => t.kind === "linked" && (t.fields ?? []).some((f) => (f.aliases ?? []).length > 0),
  );
}

/** Whether a table or a field of the definition has a `label` (§7): what `compiler` 5 is for. */
export function hasLabels(
  tables: readonly {
    readonly label?: object;
    readonly fields?: readonly { readonly label?: object }[];
  }[],
): boolean {
  return tables.some(
    (t) => t.label !== undefined || (t.fields ?? []).some((f) => f.label !== undefined),
  );
}

/**
 * The compiler output format version of a definition (§7): the largest of what it uses.
 */
export function compilerVersion(compiled: {
  readonly description?: string;
  readonly tables: readonly {
    readonly kind: string;
    readonly label?: object;
    readonly fields?: readonly { readonly aliases?: readonly unknown[]; readonly label?: object }[];
  }[];
}): 1 | 2 | 3 | 4 | 5 {
  if (hasLabels(compiled.tables)) return 5;
  if (linkedAliases(compiled.tables)) return 4;
  if (compiled.tables.some((t) => t.kind === "linked")) return 3;
  return compiled.description !== undefined ? 2 : 1;
}

/**
 * The format version of a `schema.compiled` event (§1.6, §5.5): 5 when its definition has a
 * `label` or its changes have a `change_labels`; else 4 when a linked table's field in its
 * definition has aliases; else 3 when its definition has a linked
 * table or its changes re-point one (`change_link_target`); else 2 when its definition has the
 * slot's `description` or its changes have a slot-level `change_description`; else 1, so that an
 * event using none of them keeps the bytes it had before they existed.
 */
export function compiledEventVersion(
  compiled: {
    readonly description?: string;
    readonly tables?: readonly {
      readonly kind: string;
      readonly label?: object;
      readonly fields?: readonly {
        readonly aliases?: readonly unknown[];
        readonly label?: object;
      }[];
    }[];
  },
  changes: readonly { readonly target: object; readonly change: string }[],
): 1 | 2 | 3 | 4 | 5 {
  if (hasLabels(compiled.tables ?? []) || changes.some((c) => c.change === "change_labels"))
    return 5;
  if (linkedAliases(compiled.tables ?? [])) return 4;
  const linked =
    (compiled.tables ?? []).some((t) => t.kind === "linked") ||
    changes.some((c) => c.change === "change_link_target");
  if (linked) return 3;
  const slotDescription = changes.some(
    (c) => "slot" in c.target && c.change === "change_description",
  );
  return compiled.description !== undefined || slotDescription ? 2 : 1;
}
