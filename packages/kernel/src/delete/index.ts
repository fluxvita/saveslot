// The deletion module (docs/zh-CN/spec/02-architecture.md §4, L5 `delete`): what a privacy deletion
// takes away and lists, and its events' blocks. The `delete` operation itself comes later (D3).

export { type BaseCitations, cites, takenAway } from "../judge/taken.ts";
export {
  type CancellationContent,
  type DeletionContent,
  encodeCancellation,
  encodeDeletion,
  restatementOut,
} from "./encode.ts";
export {
  type ErasedStretch,
  erasedStretches,
  inErasedStretch,
  type TouchedRow,
  touchedByDeletion,
} from "./erased.ts";
export { blocksLeftBehind, type LeftBlock } from "./left-blocks.ts";
export { entriesLeftBehind, type LeftEntry, type LeftInEntries } from "./left-in-entries.ts";
export { type LeftValues, valuesLeftBehind } from "./left-values.ts";
export {
  type DepHit,
  type HeadBlocks,
  type PositionIndex,
  type PositionsInput,
  positionsOf,
  readDeletionPositions,
  readOperationsCiting,
  readPositionIndex,
} from "./positions.ts";
