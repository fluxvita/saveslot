// `schema`'s part (docs/zh-CN/spec/02-architecture.md §4): the schema document that creates a slot
// (07-schema-evolution «Schema document format»). Imported as `@fluxvita/saveslot-schema-core/schema`.

// One folding of names (../fold.ts), for the modules that reach it through `schema`.
export { fold } from "../fold.ts";
export * from "./compile-base.ts";
export { compiledLabel, isObject, readDocument, unsupportedKey, withLabel } from "./document.ts";
export * from "./linked.ts";
export type * from "./model.ts";
export { FIELD_TYPE_SET } from "./model.ts";
export * from "./units.ts";
export * from "./units-currency.ts";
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
} from "./validate.ts";
