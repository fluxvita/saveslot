// `request`'s part (docs/zh-CN/spec/02-architecture.md §4): names, values, business time and the
// write request (04-contract §1; 04-write-and-read «The order of judgement» step 1). Imported as
// `@fluxvita/saveslot-schema-core/request`.

export * from "../shared/times.ts";
// The keys written alike (`keymatch@1`, 10-types-and-units «Similar keys»).
export * from "./keymatch/index.ts";
export {
  echoName,
  echoPath,
  type Named,
  nearest,
  qualifiedTable,
  splitTableName,
} from "./names.ts";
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
} from "./normalize.ts";
export * from "./number.ts";
export * from "./own.ts";
export type * from "./types.ts";
export * from "./values.ts";
