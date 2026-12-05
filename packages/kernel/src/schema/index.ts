// The versions of a slot and an item's content from one version's shape to another's
// (07-schema-evolution «确定性转换怎么重放»), for the reads that answer in the current version.
export {
  contentThrough,
  mapsBetween,
  type SlotVersion,
  slotVersions,
  versionAt,
} from "../apply/shapes.ts";
export {
  type ChangedFields,
  changedSinceOf,
  type RecordedChange,
  type SwitchedVersion,
  switchedVersions,
} from "./changed-since.ts";
export { changesByName, type SchemaChange } from "./changes-by-name.ts";
export * from "./compile.ts";
export { compileChange } from "./compile-change.ts";
export { derivedTableDocument, documentOf } from "./document-of.ts";
export { filledDocument } from "./fill.ts";
export {
  migrationCause,
  migrationFailure,
  migrationItem,
  type SlotMigration,
  slotMigration,
  versionOf,
} from "./migration-failure.ts";
export type * from "./model.ts";
export { DEFAULT_SLOT_POLICY } from "./policy.ts";
// One folding of names (apply/names.ts), for the modules below `apply` in reach only through here.
export { breaksField, tightenedWithout } from "./tightened.ts";
export { defaultScale, unitCandidates, unitCodes, unitOf } from "./units.ts";
export { ISO_4217_PUBLISHED } from "./units-currency.ts";
export { compareDecimal, fold } from "./validate.ts";
