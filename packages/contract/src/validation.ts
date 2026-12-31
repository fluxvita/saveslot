// Validation details of errors (docs/zh-CN/spec/04-contract-types.md §9 `ValidationDetail`).
// Separate from errors.ts because schema results (`SchemaImpact.trial`) use the detail codes too.

import type { FieldName, Interval, Seq, TableName, TargetRef, Value } from "./common.ts";

/** 04-contract-types §9 `ValidationDetailCode`. */
export const VALIDATION_DETAIL_CODES = [
  // writes
  "type_mismatch",
  "unit_missing",
  "unit_unknown",
  "unit_dimension",
  "out_of_range",
  "enum_value",
  "required_missing",
  "required_in_gap",
  "ref_not_found",
  "ref_wrong_table",
  // an event or timeless insert giving no field a non-empty value: the row would not exist
  "empty_row",
  // a text value or an evidence segment holding a file encoded as base64
  "binary_payload",
  "malformed",
  // schema compilation
  "reserved_name",
  "duplicate_name",
  "description_missing",
  "unknown_type",
  "entity_key_not_required",
  "cross_slot_ref",
  "rule_sql_rejected",
  "nondeterministic_function",
  "unit_inference_failed",
  "backfill_required",
  "untrusted_marker",
  "migrate_failed",
  "backfill_const_required",
  "backfill_both_forms",
  "still_referenced",
  "name_renamed_away",
  "external_key_table_kind",
  "external_key_field_type",
  "external_key_existing_field",
  "external_key_in_together",
  "rule_eval_failed",
  "alias_invalid",
  "label_invalid",
  "unknown_reference",
  "key_not_applicable",
  "out_of_bounds",
  "duplicate_entry",
  "timezone_unknown",
  "link_target_not_found",
  "link_refused",
  "linked_structure",
  "link_provider_unknown",
  // saving an Artifact (section 10; path is a JSON pointer into the Spec)
  "unknown_key",
  "spec_version",
  "unknown_block_type",
  "args_mismatch",
  "query_failed",
  "binding_column_missing",
  "binding_type_mismatch",
  "binding_shape",
  "missing_query",
  "template_query_not_based_on",
  "trial_budget_exceeded",
  "patch_test_failed",
  "patch_path_missing",
] as const;
/** A column of an Artifact query's result (04-contract-types §10.4): its name, type and unit. */
export interface ArtifactColumn {
  name: string;
  type: FieldType | "unknown";
  unit?: string;
}

/** 04-contract-types §9 `ValidationDetailCode`. */
export type ValidationDetailCode = (typeof VALIDATION_DETAIL_CODES)[number];

/** 04-contract-types §9 `ValidationDetail.sql_reason`; the same values as `sql_rejected`'s `reason`. */
import type { FieldType, SqlReason } from "@fluxvita/saveslot-contract-core";

export { SQL_REASONS, type SqlReason } from "@fluxvita/saveslot-contract-core";

/** 04-contract-types §9 `ValidationDetail`: one item of a validation error. */
export interface ValidationDetail {
  /** Index into `ops`. */
  op?: number;
  table?: TableName;
  field?: FieldName;
  /** Position in the schema document: `"tables/0/fields/2"`. */
  path?: string;
  code: ValidationDetailCode;
  /** Line of the rule SQL. */
  line?: number;
  /** `required_in_gap`: the interval missing the field. */
  valid?: Interval;
  /**
   * `required_in_gap` of a decision (the error's `decision`): the revoke in effect that left this
   * stretch without a value: its number only. None where no revoke did, or where the caller's undo
   * of it would not take effect as it is (refused, or waiting for a confirmation).
   */
  revoked_by?: Seq;
  allowed_units?: string[];
  allowed_values?: string[];
  /** `out_of_bounds`: the bounds that apply to the value at `path`. */
  min?: string;
  max?: string;
  /**
   * `type_mismatch`: a valid value of the field's type, written as in the ops' `set`; independent
   * of the value given (`suggestion` is the fix for that value). Both may be given.
   */
  example?: Value;
  /**
   * `key_not_applicable` on an event table's `time/field`: the field is not required. `alias_invalid`:
   * the rule the alias breaks, the first in this order: `count`, `length` (both with `max`),
   * `empty`, `control`, `surrounding_space`, `repeat`, `name`. `label_invalid` (07 «Display
   * names»): the rule the entry breaks, the first in this order: `count` (with `max`), `tag`,
   * `tag_repeat`, then of its value `length` (with `max`), `empty`, `control`,
   * `surrounding_space`; `empty` too for a `label` with no entry; `repeat` for a display name the
   * same as another's of its scope for a reader's language. Only there.
   */
  reason?:
    | "not_required"
    | "count"
    | "length"
    | "empty"
    | "control"
    | "surrounding_space"
    | "repeat"
    | "name"
    | "tag"
    | "tag_repeat";
  /** `backfill_required`: number of violating rows. */
  rows?: number;
  /** `backfill_required`: sample rows. */
  samples?: TargetRef[];
  /**
   * `still_referenced`: the dependents, as positions in the schema document when the draft lists
   * them, else as names (`table.field`; a derived table by its name).
   */
  referenced_by?: string[];
  /** `timeout` only for an Artifact's `query_failed`: the query timed out in the trial run. */
  sql_reason?: SqlReason | "timeout";
  /**
   * An Artifact's `query_failed` only, not for a timeout or an internal error: what `sql` says of
   * the same SQL. It can quote names of the SQL, so it is shown as untrusted content.
   */
  sql_message?: string;
  /** `binding_*` of an Artifact: the columns the query actually has. */
  columns?: ArtifactColumn[];
  /** A machine-usable fix, such as a replacement SQL fragment. */
  suggestion?: string;
  /**
   * `link_refused` only: the reason the provider gave; outside text, shown as untrusted content,
   * at most 512 code points.
   */
  provider_reason?: string;
  /** `link_refused`: the provider's reason was longer and is cut. */
  provider_reason_truncated?: true;
  /**
   * `link_provider_unknown` only: the names of the providers the deployment configures, in code
   * point order; its configuration, not outside text.
   */
  providers?: string[];
}
