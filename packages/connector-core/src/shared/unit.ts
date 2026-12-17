// Built from shared/contract-values/unit.ts by scripts/shared-sources.ts: edit that file, not this copy.
// A unit of `units@1` as a compiled field carries it (docs/zh-CN/spec/03-data-model/10-types-and-units.md
// «Unit vocabulary»; contract-core's `CompiledUnit` is this shape).

/** A unit: its code, its dimension and, when it converts within the dimension, its factor to the base unit. */
export interface Unit {
  readonly code: string;
  readonly dimension: string;
  /** The factor to the dimension's base unit, an exact decimal; none for a currency or a temperature. */
  readonly to_base?: `${number}`;
}
