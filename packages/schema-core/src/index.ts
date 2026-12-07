// Reading schema documents and checking the values a write carries, as the kernel does, for callers
// that do not have the kernel and its storage (docs/zh-CN/spec/02-architecture.md §11): the kernel
// imports these from here, so what it accepts and refuses is what a caller checks against.
// Pure functions and types; no storage, no restricted SQL.

export { fold } from "./fold.ts";
// The keys written alike (`keymatch@1`, 10-types-and-units «相近的键»).
export * from "./request/keymatch/index.ts";
// Names, values, business time and the write request (04-contract §1; 04-write-and-read «判定顺序»
// step 1).
export {
  echoName,
  echoPath,
  type Named,
  nearest,
  qualifiedTable,
  splitTableName,
} from "./request/names.ts";
export {
  CONTROL,
  checkSvCompatibility,
  EVIDENCE_REQUEST_BYTES,
  EVIDENCE_SEGMENT_BYTES,
  evidence,
  FILE_REF_CHARS,
  intOf,
  invalid,
  MAX_EVIDENCE_SEGMENTS,
  MAX_OPS,
  MAX_PREMISES,
  MAX_TAG_CHARS,
  normalizeWrite,
  // A parameter or a value this version does not take yet (a write request's).
  notYet,
  Refused,
  type ResolveWriteSlotResult,
  refuse,
  requestContent,
  resolveWriteSlot,
  type SlotTables,
  segmentsAt,
  tag,
} from "./request/normalize.ts";
export * from "./request/number.ts";
export * from "./request/own.ts";
export * from "./request/times.ts";
export type * from "./request/types.ts";
export * from "./request/values.ts";
// The schema document that creates a slot (07-schema-evolution «schema 文档格式»).
export * from "./schema/compile-base.ts";
export { isObject, readDocument, unsupportedKey } from "./schema/document.ts";
export type * from "./schema/model.ts";
export { FIELD_TYPE_SET } from "./schema/model.ts";
export * from "./schema/units.ts";
export * from "./schema/units-currency.ts";
export {
  compareDecimal,
  FIELDS_MAX,
  fieldsByName,
  isTimeZone,
  refTable,
  SLOTS_MAX,
  TABLES_MAX,
  tablesByName,
  validate,
} from "./schema/validate.ts";
// Business time in a zone (05-time).
export type * from "./time/params.ts";
export * from "./time/zone.ts";
// Exact decimals and conversion between units of a dimension.
export * from "./values/convert-value.ts";
export * from "./values/decimal.ts";
