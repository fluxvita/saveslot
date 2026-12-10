// Run by builtin.test.ts in a Node process of its own: compiles every built-in template's tables with
// the published kernel, in both languages, and prints what the kernel refused as JSON.
//
// A process of its own because this repository's tests resolve packages to their `source` entry, and
// the published kernel names one (TypeScript files it does not ship) alongside its build.
import { compileNewSlot } from "@fluxvita/saveslot-kernel";
import { BUILTIN_TEMPLATES, tablesOf } from "./index.ts";

const refused: { template: string; locale: string; error: unknown }[] = [];
for (const template of BUILTIN_TEMPLATES) {
  for (const locale of ["en", "zh"] as const) {
    const result = compileNewSlot({
      document: {
        slot: "checked",
        base_version: null,
        timezone: "Asia/Shanghai",
        tables: tablesOf(template, locale),
      },
      slotId: `sl_${"4".repeat(16)}`,
      nextTableNumber: 1,
      nextRuleNumber: 1,
      existingSlotNames: [],
    });
    if (!result.ok) refused.push({ template: template.id, locale, error: result.error });
  }
}
process.stdout.write(JSON.stringify(refused));
