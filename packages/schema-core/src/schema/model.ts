// Inputs, results and errors of compiling the schema document that creates a slot
// (docs/zh-CN/spec/03-data-model/07-schema-evolution.md «Schema document format»; the error codes are
// 04-contract «schema_draft» and 04-contract-types §9).

import type {
  ChangesBlock,
  ChangeTarget,
  CompiledBaseField,
  CompiledSchema,
  FieldType,
  FieldValue,
  RefTarget,
  Rounding,
  SlotId,
  SqlReason,
  TableId,
  TimeDependency,
} from "@fluxvita/saveslot-contract-core";

/** The detail codes the compiler reports (04-contract-types `ValidationDetailCode`, schema part). */
export type SchemaDetailCode =
  /** A linked table's time, fields or write-side key written (07 «Changes to linked tables»). */
  | "linked_structure"
  | "reserved_name"
  | "duplicate_name"
  | "description_missing"
  | "unknown_type"
  | "entity_key_not_required"
  | "cross_slot_ref"
  | "untrusted_marker"
  | "alias_invalid"
  | "label_invalid"
  | "unit_unknown"
  | "external_key_table_kind"
  | "external_key_field_type"
  | "external_key_existing_field"
  | "external_key_in_together"
  | "unknown_reference"
  | "key_not_applicable"
  | "out_of_bounds"
  | "duplicate_entry"
  | "timezone_unknown"
  // A derived table's rule (11-restricted-sql.md «What is reported on rejection», derived rule column).
  | "rule_sql_rejected"
  | "nondeterministic_function"
  | "unit_inference_failed"
  // A change to an existing slot (04-contract «schema_draft», «Compile detail codes»: the four that concern
  // data).
  | "still_referenced"
  | "backfill_const_required"
  | "backfill_both_forms"
  // A constant `backfill` not a value of its field (04-contract-types: the write's value codes).
  | "type_mismatch"
  | "unit_missing"
  | "unit_dimension"
  | "out_of_range"
  | "enum_value"
  | "required_missing"
  // A new table or field named what another of the same draft is renamed away from.
  | "name_renamed_away";

/**
 * The rules of an alias (07 «Schema document format · Aliases»), in the order a finding takes the first
 * broken.
 */
/**
 * Which rule of a `label` is broken (`label_invalid`, 07 «Display names»): a tag not of the form,
 * two tags the same once their case is booked, more languages than allowed (with `max`), an empty
 * `label` or value, a value too long (with `max`), a control character, surrounding white space,
 * or a value the same as another's of the same scope for a reader's language.
 */
export type LabelRule =
  | "tag"
  | "tag_repeat"
  | "count"
  | "empty"
  | "length"
  | "control"
  | "surrounding_space"
  | "repeat";

export type AliasRule =
  | "count"
  | "length"
  | "empty"
  | "control"
  | "surrounding_space"
  | "repeat"
  | "name";

/** One finding, at its position in the document (`tables/0/fields/2`, `tables/1/entity_key/0`). */
export interface SchemaDetail {
  readonly path: string;
  readonly code: SchemaDetailCode;
  /** `unit_unknown`: codes of `units@1` the text may have meant; may be empty. */
  readonly allowed_units?: readonly string[];
  /**
   * `out_of_bounds`: the bounds that apply to the value at `path`, as decimal text: a count's or a
   * length's, a type's range, `min` on a `max` smaller than the `min` given.
   */
  readonly min?: string;
  readonly max?: string;
  /** `unknown_type`, and `key_not_applicable` where the type is wrong: the types it may be. */
  readonly allowed_values?: readonly string[];
  /**
   * `key_not_applicable` on an event table's `time/field`: the field is not required. `alias_invalid`:
   * the rule the alias breaks, the first in this order (`count` and `length` with `max`).
   */
  readonly reason?: AliasRule | LabelRule | "not_required";
  /** A rule's details: the line in its SQL, the reason, a fix when one can be given. */
  readonly line?: number;
  readonly sql_reason?: SqlReason;
  readonly suggestion?: string;
  /**
   * `still_referenced`: what still depends on the table to drop, as positions in the document
   * (`tables/1/fields/0`) or, for a table the draft does not list, as names (`runs.account`).
   */
  readonly referenced_by?: readonly string[];
}

export type CompileError =
  /** The document breaks the compilation rules: every finding, in document order. */
  | { readonly code: "validation_failed"; readonly details: readonly SchemaDetail[] }
  /** A key v1 does not support (07 «Kinds of change and means of migration», end). `param`: its position. */
  | {
      readonly code: "not_in_this_version";
      readonly param: string;
      /**
       * `not_implemented`: what this version will take once a later part is in (counting what a
       * change of unit or precision breaks needs the conversion that building a version brings);
       * absent: a parameter this version does not take.
       */
      readonly reason?: "not_implemented" | "table_written";
      /** The change or key, for the message (`change_type`, `migrate`, …). */
      readonly what?: string;
    }
  /** The document is not of the document's form: not an object, a key missing, a JSON type wrong, a key unknown. */
  | {
      readonly code: "invalid_argument";
      readonly reason: "missing" | "malformed";
      readonly param: string;
      /** At a derived table's rule, its keys, or a `sql` on the table: what a rule looks like. */
      readonly example?: Readonly<Record<string, string>>;
      /** At a rule's `time_dependency`: the values this version takes. */
      readonly allowed_values?: readonly string[];
    }
  /** In v1, but not compiled yet: changing a slot, rule forms not compiled yet. Not for callers to see as such. */
  | { readonly code: "not_implemented"; readonly what: string; readonly param: string };

/** What compiling a change to an existing slot adds to the errors of a new slot's. */
export type ChangeError =
  | CompileError
  /** A field of the slot's current version the draft neither matched nor drops (07 «Field matching rules»). */
  | {
      readonly code: "field_unmatched";
      readonly fields: readonly {
        readonly table: string;
        readonly id: string;
        readonly name: string;
      }[];
    }
  /** `base_version` is not the current version (04-contract «schema_draft»). */
  | {
      readonly code: "draft_outdated";
      readonly reason: "base_version";
      readonly current_sv: number;
    };

export type CompileWarning =
  | {
      readonly code: "single_field_external_key";
      /** The table's name: what `schema_draft` gives (04-contract-types §7 `Warning`). */
      readonly table: string;
      /** Position of the table's `external_key`. */
      readonly path: string;
    }
  | {
      /** A derived table's group key comes from free text: it goes with the group when deleted (06 «The identity of a derived row does not carry the group key values»). */
      readonly code: "group_key_free_text";
      /** The derived table's name: what `schema_draft` gives (04-contract-types §7 `Warning`). */
      readonly table: string;
      /** Position of the derived table's `rule`. */
      readonly path: string;
    };

export interface CompileNewSlotInput {
  /** The schema document as the caller gave it (parsed JSON). */
  readonly document: unknown;
  /** The new slot's ID, allocated by the caller. */
  readonly slotId: SlotId;
  /** The next table number free in the tenant: table IDs are unique in the tenant and never reused. */
  readonly nextTableNumber: number;
  /** The next rule number free in the tenant: rule IDs are unique in the tenant and never reused. */
  readonly nextRuleNumber: number;
  /** The names of the tenant's slots, for `duplicate_name`. */
  readonly existingSlotNames: readonly string[];
  /** The resolutions of the document's linked tables, by their path (`tables/<i>`). */
  readonly linked?: ReadonlyMap<string, LinkedTableResolution>;
}

export type CompileResult =
  | {
      readonly ok: true;
      readonly compiled: CompiledSchema;
      /** `schema.compiled` `changes`: `create_slot`, then `add_table` / `add_derived_table` per table. */
      readonly changes: ChangesBlock;
      readonly outcome: "applied";
      readonly targetVersion: 1;
      readonly warnings: readonly CompileWarning[];
    }
  | { readonly ok: false; readonly error: CompileError };

export interface CompileChangeInput {
  /** The draft as the caller gave it (parsed JSON), `base_version` the version it was written on. */
  readonly document: unknown;
  /** The definition of the slot's current version, which the draft's `slot` names. */
  readonly current: CompiledSchema;
  /** The names of the tenant's slots, this one included, for `duplicate_name`. */
  readonly existingSlotNames: readonly string[];
  /** The next table number free in the tenant: table IDs are unique in the tenant and never reused. */
  readonly nextTableNumber: number;
  /** The slot policy's `auto_apply` classes. */
  readonly autoApply: readonly string[];
  /** Whether nobody but the submitter uses the table or field (07 «The precondition for a rename to take effect automatically is that nobody else is using it»). */
  readonly unused: (target: ChangeTarget) => boolean;
  /**
   * Whether no `write.base` was ever logged for the table (07 «Restructuring a table that was never written»: a revoked,
   * deleted, candidate or awaiting write counts as written; a read does not). Changes allowed only
   * on such a table compile as metadata, with no `migrate`, into a new, empty physical table.
   */
  readonly neverWritten: (table: TableId) => boolean;
  /**
   * The version number the draft gets: the slot's next number not used by any version in the log,
   * pending, rejected and superseded ones included. Numbers are never reused, so it may skip.
   */
  readonly targetVersion: number;
  /**
   * The names still resolvable in the slot (07 «Aliases»: the last 10 schema versions, the current
   * one included): table names, and each table's field names by table ID. An alias may not be one.
   */
  /**
   * Each derived table's rule text as a draft wrote it, by table ID: a derived table the draft
   * lists with this very text, and the rest as the catalog gives it, is unchanged. Left out, a
   * derived table listed is never taken as unchanged.
   */
  readonly ruleTexts?: ReadonlyMap<string, string>;
  /**
   * The next field number free in a table, by table ID: field IDs are never reused, so this counts
   * every version compiled, given-up ones included. Called only for a table the draft adds a field to.
   */
  readonly nextFieldNumber?: (table: string) => number;
  /**
   * The tenant's next free rule number (rule IDs are never reused). Read only when the draft adds a
   * derived table or makes a base table derived.
   */
  readonly nextRuleNumber?: number;
  /**
   * A constant `backfill` as the canonical value of field `f` (the caller's normalization of
   * values), or the finding against it at `path`. Called only for a constant the draft gives.
   */
  readonly constValue?: (
    f: CompiledBaseField,
    raw: unknown,
    path: string,
  ) => { readonly value: FieldValue } | { readonly detail: SchemaDetail };
  /** The resolutions of the linked tables the draft adds or re-points, by their path (`tables/<i>`). */
  readonly linked?: ReadonlyMap<string, LinkedTableResolution>;
  readonly formerNames: {
    readonly tables: readonly string[];
    readonly fields: ReadonlyMap<string, readonly string[]>;
  };
}

export type CompileChangeResult =
  | {
      readonly ok: true;
      readonly compiled: CompiledSchema;
      readonly changes: ChangesBlock;
      /** `applied` when every change is automatic under the policy, else `pending`. */
      readonly outcome: "applied" | "pending";
      readonly targetVersion: number;
      readonly warnings: readonly CompileWarning[];
      /**
       * Constraints tightened without a `backfill` (07 «Tightening a constraint»): the caller counts the positions
       * in effect that break the new definition, and refuses the draft when there are any.
       */
      readonly checks: readonly TightenedCheck[];
    }
  | { readonly ok: false; readonly error: ChangeError };

/** A field whose constraint the draft tightens without a `backfill`: `field` as it would be. */
export interface TightenedCheck {
  readonly table: TableId;
  readonly field: CompiledBaseField;
  /** The field's position in the draft, for the finding. */
  readonly path: string;
}

// --- the document, after its form is checked ---------------------------------------------------

/** A `label` as written (07 «Display names»): its tags as written, in order, each value in NFC. */
export type DocLabel = readonly (readonly [tag: string, value: string])[];

/** A field as written; `min` / `max` are canonical decimal text. */
export interface DocField {
  readonly path: string;
  readonly name: string;
  readonly type: string;
  readonly description?: string;
  /** NFC-normalized, in the order written; not checked yet (./validate.ts). */
  readonly aliases?: readonly string[];
  /** As written, NFC values; not checked yet (./validate.ts). */
  readonly label?: DocLabel;
  readonly required: boolean;
  /** Keys present, for the per-type rules. */
  readonly keys: ReadonlySet<string>;
  readonly min?: string;
  readonly max?: string;
  readonly values?: readonly string[];
  readonly unit?: string;
  readonly scale?: number;
  readonly rounding?: Rounding;
  readonly ref?: { readonly table: string; readonly target: RefTarget };
}

export type DocTime =
  | { readonly type: "none" }
  | { readonly type: "event"; readonly field: string }
  | { readonly type: "state"; readonly granularity: "date" | "instant" };

export interface DocTable {
  readonly kind: "base";
  readonly path: string;
  /** Keys present: a derived table's `rule` is reported, not read. */
  readonly keys: ReadonlySet<string>;
  readonly name: string;
  readonly description?: string;
  readonly aliases?: readonly string[];
  /** As written, NFC values; not checked yet (./validate.ts). */
  readonly label?: DocLabel;
  readonly time: DocTime;
  readonly fields: readonly DocField[];
  readonly entity_key?: readonly string[];
  readonly external_key?: readonly string[];
  readonly together?: readonly (readonly string[])[];
  readonly duplicate_keys?: readonly (readonly string[])[];
}

/** A field of a derived table as written: type, unit and precision only where inference needs them. */
export interface DocDerivedField {
  readonly path: string;
  readonly name: string;
  readonly description?: string;
  readonly aliases?: readonly string[];
  /** As written, NFC values; not checked yet (./validate.ts). */
  readonly label?: DocLabel;
  /** Keys present: keys only base fields take are reported, not read. */
  readonly keys: ReadonlySet<string>;
  readonly type?: string;
  readonly unit?: string;
  readonly scale?: number;
  readonly rounding?: Rounding;
}

export interface DocDerivedTable {
  readonly kind: "derived";
  readonly path: string;
  readonly name: string;
  readonly description?: string;
  readonly aliases?: readonly string[];
  /** As written, NFC values; not checked yet (./validate.ts). */
  readonly label?: DocLabel;
  /** Keys present: keys only base tables take are reported, not read. */
  readonly keys: ReadonlySet<string>;
  readonly rule: { readonly sql: string; readonly time_dependency: TimeDependency };
  readonly fields: readonly DocDerivedField[];
}

/**
 * A linked table as written (07 «Changes to linked tables»): its name, description, aliases and link. Its
 * time and fields are the provider's: a draft writing them, or a key only base tables take, is
 * found in `keys` and reported (`linked_structure`), never read.
 */
export interface DocLinkedTable {
  readonly kind: "linked";
  readonly path: string;
  readonly name: string;
  readonly description?: string;
  readonly aliases?: readonly string[];
  /** As written, NFC values; not checked yet (./validate.ts). */
  readonly label?: DocLabel;
  readonly keys: ReadonlySet<string>;
  /** `refresh`: resolve the same target again (07 «Changes to linked tables · Resolving again»); this draft only. */
  readonly link: { readonly provider: string; readonly target: string; readonly refresh?: boolean };
}

/**
 * What a provider resolved a linked table's target to (02-architecture «A provider of linked tables»), checked
 * by the caller before it compiles: fields, each with a unit the vocabulary has; an event table's
 * time field one of them.
 */
export interface LinkedTableResolution {
  readonly fields: readonly {
    readonly name: string;
    readonly type: Exclude<FieldType, "ref">;
    readonly description: string;
    /** The provider's names of the field for people (07 «Changes to linked tables»); none: absent. */
    readonly aliases?: readonly string[];
    readonly values?: readonly string[];
    readonly unit?: string;
    readonly scale?: number;
  }[];
  readonly time: { readonly type: "event"; readonly field: string } | { readonly type: "none" };
  readonly structure_version: string;
  readonly default_window_hours?: number;
}

export type DocAnyTable = DocTable | DocDerivedTable | DocLinkedTable;

export interface DocSlot {
  readonly slot: string;
  readonly timezone: string;
  /** The slot's description, when the document writes one (07 «Schema document format»). */
  readonly description?: string;
  readonly tables: readonly DocAnyTable[];
}

export const FIELD_TYPE_SET: ReadonlySet<string> = new Set<FieldType>([
  "text",
  "integer",
  "decimal",
  "quantity",
  "boolean",
  "enum",
  "date",
  "zoned_datetime",
  "ref",
]);
