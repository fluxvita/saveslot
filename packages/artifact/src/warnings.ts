// The save-time warnings that need no query result (01-spec-format «Warnings»): a query no block
// refers to, and a number written into an insight's body. The others (`query_empty`,
// `scalar_missing`, `derived_candidate`) need the trial run or the slot, and are the service's.

import { pointer, type SpecWarning } from "./details.ts";
import type { ArtifactSpec } from "./schema.ts";
import { literalText, templateRefs } from "./template.ts";

/** The queries some block refers to: `query`, `based_on`, or a `{{query.column}}` in a body. */
export const usedQueries = (spec: ArtifactSpec): Set<string> => {
  const used = new Set<string>();
  for (const b of spec.blocks) {
    if ("query" in b && b.query !== undefined) used.add(b.query);
    if (b.type === "insight") for (const q of b.based_on) used.add(q);
    if (b.type === "text" || b.type === "callout" || b.type === "insight")
      for (const r of templateRefs(b.body) ?? []) used.add(r.query);
  }
  return used;
};

/** The warnings of a Spec that passed steps 1 and 2, in the order of the Spec. */
export const specWarnings = (spec: ArtifactSpec): SpecWarning[] => {
  const out: SpecWarning[] = [];
  const used = usedQueries(spec);
  for (const q of Object.keys(spec.queries))
    if (!used.has(q)) out.push({ code: "query_unused", path: pointer(["queries", q]) });
  spec.blocks.forEach((b, k) => {
    if (b.type === "insight" && /[0-9]/.test(literalText(b.body)))
      out.push({ code: "insight_literal_number", path: pointer(["blocks", k, "body"]) });
  });
  return out;
};
