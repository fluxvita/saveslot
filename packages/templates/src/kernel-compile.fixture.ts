// Run by skills.test.ts in a Node process of its own (see `schemas/kernel-compile.fixture.ts` for
// why): compiles every Skill's base table references with the published kernel, a template's together
// (they refer to each other), each alternative design of a table (two files naming one table) in turn,
// and prints what the kernel refused as JSON, then the derived ones it skipped. A
// derived table's rule needs the kernel's restricted SQL loaded, which the published kernel (0.1.0)
// does not export; those are checked for form only.
import { compileNewSlot } from "@fluxvita/saveslot-kernel";
import { skillFiles, skillIds } from "./skills-folder.ts";

const refused: { template: string; file: string; error: unknown }[] = [];
const skipped: string[] = [];
for (const id of skillIds()) {
  const references = skillFiles(id)
    .filter((file) => /^references\/table-schemas\/[^/]+\.json$/.test(file.path))
    .map((file) => ({
      file: file.path,
      table: JSON.parse(file.content) as Record<string, unknown>,
    }));
  const bases = references.filter((r) => r.table["kind"] !== "derived");
  for (const r of references) if (r.table["kind"] === "derived") skipped.push(`${id}/${r.file}`);
  // The first file naming each table, then each other file naming one in its place.
  const first = new Map<string, (typeof bases)[number]>();
  for (const r of bases)
    if (!first.has(String(r.table["name"]))) first.set(String(r.table["name"]), r);
  const drafts = [
    [...first.values()],
    ...bases
      .filter((r) => first.get(String(r.table["name"])) !== r)
      .map((alt) =>
        [...first.values()].map((r) => (r.table["name"] === alt.table["name"] ? alt : r)),
      ),
  ];
  for (const draft of drafts) {
    const result = compileNewSlot({
      document: {
        slot: "checked",
        base_version: null,
        timezone: "Asia/Shanghai",
        tables: draft.map((r) => r.table),
      },
      slotId: `sl_${"4".repeat(16)}`,
      nextTableNumber: 1,
      nextRuleNumber: 1,
      existingSlotNames: [],
    } as never);
    if (!result.ok)
      refused.push({
        template: id,
        file: draft.map((r) => r.file).join(", "),
        error: result.error,
      });
  }
}
process.stdout.write(JSON.stringify({ refused, skipped }));
