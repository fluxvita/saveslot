// Inputs and outputs of normalizing a write request (docs/zh-CN/spec/04-contract-types.md §5.1
// `write`, §7 warnings, §9 errors; 03-data-model/04-write-and-read.md «The order of judgement» step 1).

import type {
  CompiledSchema,
  DateStr,
  EntityId,
  FieldId,
  FieldValue,
  Instant,
  KernelErrorReason,
  OpNumber,
  RawFieldValue,
  RowId,
  SchemaChangeCode,
  SourceId,
  TableId,
} from "@fluxvita/saveslot-contract-core";

// --- business time parameters (05-time «Writing state: parameters and defaults»; the judge takes the same shapes) -------

// The parameters themselves are time's: the request takes them, judge and apply read them.
import type { FromParam, ToParam, ValidParam } from "../time/params.ts";

export type { FromParam, ToParam, ValidParam };

// --- input ------------------------------------------------------------------------------------

export interface NormalizeWriteInput {
  /** WriteParams as the caller sent them (with `task`, `idempotency_key`): unchecked JSON. */
  readonly params: unknown;
  /** The compiled definition of the request's slot (see resolveWriteSlot). */
  readonly compiled: CompiledSchema;
  readonly currentSv: number;
  /**
   * The slot's versions that were ever in effect (current and retired). A number a draft took and
   * gave up, or one awaiting confirmation, is no version a caller can have read (04-contract §2:
   * `sv` may skip). Left out, every number up to the current one counts.
   */
  readonly knownSv?: ReadonlySet<number>;
  /**
   * The versions each table of the slot is in, by table ID: from the first to the last version in
   * effect that has it (a table ID is never used again, and a dropped table never comes back). A
   * request at an earlier version names tables as that version has them: one it does not have is
   * `unknown_table`. Left out, every table counts as in every version.
   */
  readonly tableVersions?: TableVersions;
  /** What changed incompatibly since a version: a request at that version may not write it. */
  readonly changedSince: (sv: number) => ChangedFields;
  /**
   * The request's version by fallback (04-contract §2), when it gives no `sv` and the caller found
   * one before normalizing. Only for a table changed as a whole since (`restructure_unused`): an op
   * on it is refused before its shape is read, as one with that `sv` given is. Everything else the
   * fallback decides is the caller's, after normalizing.
   */
  readonly fallbackSv?: number;
  /**
   * The slots in the caller's range with their tables in range (04-contract «名字只在可见范围内
   * 解析»): a table named in another slot is `cross_slot` only when that slot and table are in
   * range, `unknown_table` otherwise. Left out, no range is known: a table named in another slot
   * is `cross_slot`.
   */
  readonly inRange?: readonly { readonly name: string; readonly tables: readonly string[] }[];
}

/** The versions each table is in, by table ID (`NormalizeWriteInput.tableVersions`). */
export type TableVersions = ReadonlyMap<string, { readonly from: number; readonly to: number }>;

/**
 * Changes since a version, by `<table ID>/<field ID>`, or `<table ID>/*` for a table changed as a
 * whole (`restructure_unused`): the change code (04-contract-types §5.3).
 */
export type ChangedFields = ReadonlyMap<`${TableId}/${FieldId}` | `${TableId}/*`, SchemaChangeCode>;

// --- output -----------------------------------------------------------------------------------

export type Intent = "insert" | "update" | "correct" | "revoke";

/**
 * A value of an op's `acknowledge` (04-contract-types §5.1 `WriteOp`): `overwrite`, a high-impact
 * overwrite confirmed with the user; `discard_unseen`, a text value shown in part replaced, the rest
 * dropped (04-contract «Replacing a text value the caller was shown only in part»).
 */
export type Acknowledgement = "overwrite" | "discard_unseen";

export type NormalizedTarget =
  | { readonly kind: "new" }
  | { readonly kind: "row"; readonly row: RowId }
  | { readonly kind: "entity"; readonly entity: EntityId }
  | {
      readonly kind: "entity_key";
      /** By key field ID: normalized as a value of the field, with the raw value as written. */
      readonly key: Readonly<Record<FieldId, NormalizedField>>;
    }
  | {
      /** By external key (04-write-and-read «Writing by external key»): located by the kernel, no `ver`. */
      readonly kind: "external_key";
      /** By key field ID, every field of the table's key: as `entity_key`'s. */
      readonly key: Readonly<Record<FieldId, NormalizedField>>;
    };

export interface NormalizedField {
  /**
   * Normalized (10 «Criteria for the same value»): what same-value judgement compares. Text in NFC; decimals and integers
   * in canonical form, rounded to the field's scale; a quantity converted to the field's unit; a
   * zoned date-time as its UTC instant with the zone name normalized (the runtime's spelling when
   * the written name differs from it only in case; the slot's zone when none was written).
   */
  readonly value: FieldValue;
  /**
   * As the caller wrote it, of the head event's `ops/<i>/set/<field>` shape (09 §1.3): text before
   * NFC; decimals and integers as the caller's decimal text (a JsonNumber's own text, a plain
   * number's shortest round-trip text: never a number); a quantity's value text with the caller's
   * unit; a zoned date-time as its UTC instant with the zone as written (the slot's zone when none
   * was written). Strings, booleans and `null` as given.
   */
  readonly raw: RawFieldValue;
}

/**
 * One premise of an op (04-contract §5 «The premises of a write»), as step 1 reads it: the target as written
 * (resolved at step 5), the fields by ID (none: the whole row), the version, and the business time
 * given (state tables only).
 */
export interface NormalizedPremise {
  readonly table: TableId;
  readonly target:
    | { readonly kind: "row"; readonly row: RowId }
    | { readonly kind: "entity"; readonly entity: EntityId }
    | { readonly kind: "entity_key"; readonly key: Readonly<Record<FieldId, NormalizedField>> }
    /** A temporary name ("@name" in `row`): the row an earlier op of the request bound it to. */
    | { readonly kind: "name"; readonly name: string };
  readonly fields?: readonly FieldId[];
  readonly ver?: { readonly op: OpNumber; readonly restoreCount: number };
  readonly valid?:
    | { readonly at: DateStr | Instant }
    | {
        readonly during: {
          readonly from: DateStr | Instant;
          readonly to: DateStr | Instant | null;
        };
      };
}

export interface NormalizedOp {
  readonly index: number;
  readonly table: TableId;
  /** Undefined with `revert` and no intent given: the undone write's intent, which the caller looks up. */
  readonly intent: Intent | undefined;
  readonly target: NormalizedTarget;
  readonly ver: { readonly op: OpNumber; readonly restoreCount: number } | undefined;
  readonly kind: "write" | "revoke" | "undo";
  /** By field ID. */
  readonly fields?: Readonly<Record<FieldId, NormalizedField>>;
  /** State tables only. `now` carries no value: the caller takes it from the input. */
  readonly valid?: ValidParam;
  /**
   * `valid` is the default of a write on a state table given neither a start nor an end (from now
   * to the next change), not the caller's: it has no evidence (09 §5.7 `valid_sources`).
   */
  readonly validDefault?: true;
  readonly undo?: { readonly target: OpNumber; readonly includeLater: boolean };
  /** As the caller wrote it: the values given, each known, in the order given. */
  readonly acknowledge: readonly Acknowledgement[];
  /**
   * Request-level evidence segments this op refers to; absent = all of them, unless the op has
   * segments of its own (then none: 04-contract §3).
   */
  readonly evidenceRefs?: readonly number[];
  /** The op's own evidence segments (`ops[i].evidence`). */
  readonly evidence?: readonly EvidenceSegment[];
  /**
   * `ops[i].evidence_by_field`: by field, and for the interval (`valid`), the indices of the
   * segments the op sees (its own first, then the request's it cites) the value comes from. A
   * field mapped is explicit: the same value again is a corroboration, not a no-op.
   */
  readonly evidenceByField?: {
    readonly fields: ReadonlyMap<FieldId, readonly number[]>;
    readonly valid?: readonly number[];
  };
  /**
   * The fields the op names in `set`, then `entity_key`: field ID, its current name, and its path
   * in the request (for checkSvCompatibility).
   */
  readonly named: readonly {
    readonly field: FieldId;
    readonly name: string;
    readonly param: string;
  }[];
  /**
   * `ops[i].premises`: absent when not given; empty for a clearing (`premises: []`). An update
   * without `set` carries one (a restatement, or a clearing).
   */
  readonly premises?: readonly NormalizedPremise[];
  /**
   * The external key an update by `row` adds to its row (04-write-and-read «Adding keys to rows that have none»),
   * by key field ID. An op by key has its key in `target` instead.
   */
  readonly externalKey?: Readonly<Record<FieldId, NormalizedField>>;
  /**
   * `as`: the temporary name this op declares, for the row an insert creates or an op by key
   * creates or hits. A `ref` value of a later op naming it is "@name" in `fields`, resolved by the
   * write path.
   */
  readonly as?: string;
}

export type EvidenceSegment =
  | {
      readonly kind: "user_message" | "agent_note" | "tool_result";
      readonly text: string;
      readonly level?: "user_stated" | "agent_inferred";
      readonly stated_at?: Instant;
    }
  | {
      readonly kind: "file_ref";
      readonly name: string;
      readonly mime: string;
      readonly size: number;
      readonly sha256: string;
      readonly origin?: string;
      readonly excerpt?: string;
      readonly level?: "user_stated" | "agent_inferred";
      readonly stated_at?: Instant;
    }
  | {
      /** An existing source of the slot, by ID: not copied, no new source (04-contract §3). */
      readonly kind: "source_ref";
      readonly id: SourceId;
    };

/** Warnings normalization gives (04-contract-types §7), by op and field name. */
export type WriteWarning =
  | {
      readonly code: "unit_converted";
      readonly op: number;
      readonly field: string;
      readonly from: { readonly value: string; readonly unit: string };
      readonly to: { readonly value: string; readonly unit: string };
    }
  | {
      readonly code: "rounded";
      readonly op: number;
      readonly field: string;
      readonly from: string;
      readonly to: string;
      readonly scale: number;
    }
  | {
      readonly code: "timezone_assumed";
      readonly op?: number;
      readonly field?: string;
      readonly param?: string;
      readonly timezone: string;
    }
  | {
      readonly code: "time_truncated";
      readonly op?: number;
      readonly param: string;
      readonly from: Instant;
      readonly to: DateStr;
    }
  | {
      /**
       * A local time without an offset that the zone's clock skips (`local_time_shifted`, taken
       * later by the gap) or reads twice (`local_time_ambiguous`, the earlier taken): `from` as
       * written, `to` as taken (a field's value as it reads back, a point's instant or day).
       */
      readonly code: "local_time_shifted" | "local_time_ambiguous";
      readonly op: number;
      readonly field?: string;
      readonly param?: string;
      readonly from: string;
      readonly to: string;
    };

export interface NormalizedWrite {
  /** As given; undefined when not given (the caller falls back). */
  readonly sv: number | undefined;
  readonly task: string | undefined;
  /** Request-level evidence. */
  readonly evidence: readonly EvidenceSegment[];
  readonly ops: readonly NormalizedOp[];
  readonly warnings: readonly WriteWarning[];
  readonly requestKey: {
    /** RFC 8785 canonical form of the request without `task` and `idempotency_key`. */
    readonly content: string;
    readonly idempotencyKey?: string;
    /** With an explicit key: SHA-256 (hex) of `content`. */
    readonly fingerprint?: string;
  };
}

/** A value as a write's `set` gives it (04-contract-types §1.4 `Value`): `type_mismatch`'s example. */
export type ExampleValue =
  | string
  | number
  | boolean
  | { readonly value: string; readonly unit: string }
  | null;

/** A detail of `validation_failed` (04-contract-types §9, the write group). */
export interface WriteValidationDetail {
  /** The op; none where the request has no ops (a decision's triggered write). */
  readonly op?: number;
  /** The table's name, `slot.table`: the op's table, given with every detail of a write. */
  readonly table?: string;
  readonly field?: string;
  /**
   * Where in the request the value is when it is not the op's own (a premise's key:
   * `ops/<i>/premises/<j>/entity_key/<name>`); `table` is then that premise's table.
   */
  readonly path?: string;
  readonly code:
    | "type_mismatch"
    | "unit_missing"
    | "unit_unknown"
    | "unit_dimension"
    | "out_of_range"
    | "enum_value"
    | "required_missing"
    | "required_in_gap"
    | "ref_not_found"
    | "ref_wrong_table"
    | "empty_row"
    | "binary_payload"
    | "malformed";
  /** `type_mismatch`: a valid value of the field's type, as `set` takes it (not the one given). */
  readonly example?: ExampleValue;
  /** `required_in_gap`: the stretch the field has no value over. */
  readonly valid?: {
    readonly valid_from: string | null;
    readonly valid_to: string | null;
    readonly valid_to_inclusive?: DateStr;
  };
  /** `required_in_gap` of a decision: the revoke in effect that left the stretch without a value. */
  readonly revoked_by?: number;
  readonly allowed_units?: readonly string[];
  readonly allowed_values?: readonly string[];
  readonly min?: string;
  readonly max?: string;
  /** A fix worked out from what was written (04-contract-types §9 ValidationDetail). */
  readonly suggestion?: string;
}

/** The error of a refused request, of the contract's ErrorObject shape (04-contract-types §9). */
export type RequestError =
  | {
      readonly code: "invalid_argument";
      readonly reason: KernelErrorReason<"invalid_argument">;
      readonly param: string;
      readonly candidates?: readonly string[];
      readonly example?: Readonly<Record<string, unknown>>;
    }
  | {
      readonly code: "unknown_table" | "unknown_field";
      readonly param: string;
      readonly name: string;
      readonly nearest: readonly string[];
    }
  | {
      readonly code: "derived_readonly";
      readonly param: string;
      readonly table: string;
      readonly base_tables: readonly string[];
    }
  | {
      readonly code: "validation_failed";
      readonly reason: "write";
      readonly details: readonly WriteValidationDetail[];
    }
  | {
      readonly code: "schema_incompatible";
      readonly param: string;
      readonly current_sv: number;
      /** `field` is the field's current name, or `"*"` for the whole table. */
      readonly changed_fields: readonly {
        readonly field: string;
        readonly change: SchemaChangeCode;
      }[];
    }
  | {
      readonly code: "not_in_this_version";
      readonly reason: "parameter" | "value";
      readonly param: string;
    }
  | {
      readonly code: "too_large";
      readonly reason:
        | "evidence_segment"
        | "request"
        | "ops"
        | "evidence_segments"
        | "premise_entries";
      readonly param: string;
      /** `evidence_segment`, `request`: the evidence's size in bytes. */
      readonly limit_bytes?: number;
      readonly actual_bytes?: number;
      /**
       * `ops`, `evidence_segments`: how many a request may have, and how many it had;
       * `premise_entries`: how many premises an op may have, and how many it had.
       */
      readonly limit?: number;
      readonly actual?: number;
    };

export type NormalizeWriteResult =
  | { readonly ok: true; readonly request: NormalizedWrite }
  | { readonly ok: false; readonly error: RequestError };
