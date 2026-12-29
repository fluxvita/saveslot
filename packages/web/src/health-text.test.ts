import type { ArtifactProblem } from "@fluxvita/saveslot-contract";
import { expect, it } from "vitest";
import { healthSummary } from "./health-text.ts";
import { getStrings } from "./i18n.ts";

const away: ArtifactProblem = {
  path: "/queries/steps",
  code: "unavailable",
  reason: "linked_unreachable",
  retry_after: 30,
  blocks: ["l"],
};
const gone: ArtifactProblem = { path: "/queries/x", code: "unknown_table", blocks: [] };
const unsupported: ArtifactProblem = {
  path: "/queries/steps",
  code: "unavailable",
  reason: "linked_unsupported",
  blocks: ["l"],
};

it("sends nobody to an agent for a source that cannot be reached for the moment", () => {
  for (const locale of ["en", "zh-CN"] as const) {
    const s = getStrings(locale);
    for (const health of ["ok", "broken"] as const) {
      const said = healthSummary({ health, problems: [away] }, s);
      expect(said).toBe(s.healthMomentarySummary);
      expect(said).not.toMatch(/agent/i);
    }
    for (const problems of [[away, gone], [gone], [unsupported]])
      expect(healthSummary({ health: "broken", problems }, s)).toBe(s.healthBrokenSummary);
    expect(healthSummary({ health: "ok" }, s)).toBe(s.healthOkSummary);
  }
});
