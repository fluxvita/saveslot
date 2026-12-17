// Write requests: checking and normalizing before anything depends on the tenant's state
// (docs/zh-CN/spec/03-data-model/04-write-and-read.md «The order of judgement» step 1).

// Names, values, business time and the write request's checks are schema-core's, which callers
// outside the kernel share.
export type {
  ChangedFields,
  EvidenceSegment,
  ExampleValue,
  FromParam,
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
  ToParam,
  ValidParam,
  WriteValidationDetail,
  WriteWarning,
} from "@fluxvita/saveslot-schema-core/request";
export {
  checkSvCompatibility,
  decimalText,
  echoName,
  echoPath,
  // keymatch@1's steps ① and ②, for `read`'s `lookup` (04-contract §10 `lookup` «Words are matched against four things»).
  foldCase,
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
} from "@fluxvita/saveslot-schema-core/request";
// Shared with `read` (02-architecture §4: names, values and business time in query parameters by
// the same rules as in writes).
// One folding of names, as `schema` gives it.
export { fold } from "@fluxvita/saveslot-schema-core/schema";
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
