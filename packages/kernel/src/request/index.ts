// Write requests: checking and normalizing before anything depends on the tenant's state
// (docs/zh-CN/spec/03-data-model/04-write-and-read.md «判定顺序» step 1).

// Names, values, business time and the write request's checks are schema-core's, which callers
// outside the kernel share.
export type {
  ChangedFields,
  EvidenceSegment,
  ExampleValue,
  Intent,
  NormalizedField,
  NormalizedOp,
  NormalizedPremise,
  NormalizedTarget,
  NormalizedWrite,
  NormalizeWriteInput,
  NormalizeWriteResult,
  RequestError,
  TableVersions,
  WriteValidationDetail,
  WriteWarning,
} from "@fluxvita/saveslot-schema-core";
export {
  checkSvCompatibility,
  decimalText,
  echoName,
  echoPath,
  fold,
  get,
  has,
  instantText,
  isDenseArray,
  isJsonNumber,
  isObj,
  JsonNumber,
  jsonNumber,
  keepNumberText,
  keysOf,
  type Named,
  nearest,
  normalizeValue,
  normalizeWrite,
  type Obj,
  type ParsedDateTime,
  parseDateTime,
  qualifiedTable,
  type ResolveWriteSlotResult,
  requestContent,
  resolveWriteSlot,
  type SlotTables,
  splitTableName,
  tag,
  type ValueResult,
  validDate,
} from "@fluxvita/saveslot-schema-core";
// Shared with `read` (02-architecture §4: names, values and business time in query parameters by
// the same rules as in writes).
export {
  canonical,
  compare,
  divide,
  multiply,
  parseDecimal,
  type Rational,
  rationalOf,
} from "../values/index.ts";
export { decodeColumns } from "./columns.ts";
export {
  type NormalizedResolve,
  type NormalizeResolveResult,
  normalizeResolve,
  type ResolveDecision,
} from "./resolve.ts";
export {
  FieldVisibilityNotImplemented,
  type Visibility,
  visibleTables,
} from "./visibility.ts";
