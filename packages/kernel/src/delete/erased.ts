// The erased stretches live in the store layer (../store/erased.ts), so that apply, the reads and
// the write path, which may not depend on this layer, use them too; re-exported here.

export {
  type ErasedStretch,
  erasedStretches,
  inErasedStretch,
  type TouchedRow,
  touchedByDeletion,
} from "../store/erased.ts";
