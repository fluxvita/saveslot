// The ends a write's business time parameters give (docs/zh-CN/spec/03-data-model/05-time.md
// «Writing state: parameters and defaults»). Shared by judge that resolves them and apply that records a corroboration's
// ends; the parameters' types are schema-core's, with the request that takes them.

import type { BizPoint } from "@fluxvita/saveslot-contract-core";
import type { ValidParam } from "@fluxvita/saveslot-schema-core/time";

export type { FromParam, ToParam, ValidParam } from "@fluxvita/saveslot-schema-core/time";

/** The start and the explicit end of raw parameters, as resolved with "now". */
export function givenEnds(valid: ValidParam | undefined, now: BizPoint): BizPoint[] {
  if (valid === undefined) return [now];
  if (valid === "corrected_span") return [];
  const from = valid.from.mode === "given" ? valid.from.value : now;
  return valid.to.mode === "given" ? [from, valid.to.value] : [from];
}
