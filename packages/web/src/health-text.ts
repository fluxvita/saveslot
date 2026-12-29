// What the health drawer says of a check (04-contract §18 «Health check»).

import type { ArtifactHealthResult } from "@fluxvita/saveslot-contract";
import type { ViewerStrings } from "./i18n.ts";

/** Nothing found but sources that cannot be reached for the moment: nothing to repair. */
export const onlyMomentary = (problems: ArtifactHealthResult["problems"]): boolean =>
  problems !== undefined &&
  problems.length > 0 &&
  problems.every((p) => p.retry_after !== undefined);

export function healthSummary(r: ArtifactHealthResult, s: ViewerStrings): string {
  // `broken` with only such problems is what was stored: the query that broke may be the one that
  // could not be run now, so it is not said that nothing needs repair.
  if (onlyMomentary(r.problems))
    return r.health === "broken" ? s.healthUnsettledSummary : s.healthMomentarySummary;
  if (r.health === "ok") return s.healthOkSummary;
  return r.health === "broken" ? s.healthBrokenSummary : s.healthSourceRemovedSummary;
}
