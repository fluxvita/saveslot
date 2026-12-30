// The versions of a slot and an item's content from one version's shape to another's
// (07-schema-evolution «How deterministic conversions are replayed»), for the reads that answer in the current version.

// Reading and checking the document, its types and the unit vocabulary are schema-core's, which
// callers outside the kernel share.
export type {
  AliasRule,
  ChangeError,
  CompileChangeInput,
  CompileChangeResult,
  CompileError,
  CompileNewSlotInput,
  CompileResult,
  CompileWarning,
  DocDerivedField,
  DocDerivedTable,
  DocField,
  DocLinkedTable,
  DocSlot,
  DocTable,
  DocTime,
  FIELD_TYPE_SET,
  LinkedTableResolution,
  SchemaDetail,
  SchemaDetailCode,
  TightenedCheck,
} from "@fluxvita/saveslot-schema-core/schema";
export {
  compareDecimal,
  compileField,
  compileLinkedTable,
  compileTable,
  defaultScale,
  // One folding of names (apply/names.ts), for the modules below `apply` in reach only through here.
  fold,
  type Ids,
  ISO_4217_PUBLISHED,
  linkedResolutionProblem,
  unitCandidates,
  unitCodes,
  unitOf,
} from "@fluxvita/saveslot-schema-core/schema";
// A row's items with their content, for the reads that need a value of the log and not of a cell.
export { constsOf, givenBefore, rowItems } from "../apply/row-items.ts";
export {
  contentThrough,
  itemsInShape,
  mapsBetween,
  rebuildsOf,
  type SlotVersion,
  slotVersions,
  versionAt,
  versionOfItem,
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
export { migrationFailure } from "./migration-failure.ts";
export { DEFAULT_SLOT_POLICY } from "./policy.ts";
export { lostAtSwitch, sourceDeletionLost } from "./source-deletion.ts";
