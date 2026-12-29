// What the health drawer says of a check (04-contract §18 «Health check»).

import type { ArtifactHealthResult } from "@fluxvita/saveslot-contract";
import type { ViewerStrings } from "./i18n.ts";

/** Nothing found but sources that cannot be reached for the moment: nothing to repair. */
export const onlyMomentary = (problems: ArtifactHealthResult["problems"]): boolean =>
  problems !== undefined &&
  problems.length > 0 &&
  problems.every((p) => p.retry_after !== undefined);

/** Whatever the state is, as it is the one stored when only such problems were found. */
export function healthSummary(r: ArtifactHealthResult, s: ViewerStrings): string {
  if (onlyMomentary(r.problems)) return s.healthMomentarySummary;
  if (r.health === "ok") return s.healthOkSummary;
  return r.health === "broken" ? s.healthBrokenSummary : s.healthSourceRemovedSummary;
}
