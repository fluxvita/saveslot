export { targetDelta } from "./delta.ts";
export { type PremiseDiff, type PremiseScope, premiseDelta } from "./premise.ts";
export {
  anyPremise,
  type DeclaredPremise,
  declKey,
  type PremiseCover,
  type PremisesOn,
  premisesOn,
} from "./premise-marks.ts";
export { sameValue, valueText } from "./same-value.ts";
export { cellsAt, sourceItemsAt } from "./sources.ts";
export {
  besideChanged,
  type Decode,
  type StateCell,
  type StateOptions,
  segmentsOf,
  stateAt,
  stateFromCells,
} from "./state.ts";
export type * from "./types.ts";
