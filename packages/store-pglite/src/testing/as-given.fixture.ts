// The rows deletion events list, read as the log last gave them (kernel `checkRowsAsGiven`), must
// agree with what is stored, after every execution and every write the properties make.
// `AS_GIVEN_MODE=written` reads them as written instead, the control: the check then fails.

import type { TenantStore } from "@fluxvita/saveslot-kernel";
import { asGivenDiffers, checkRowsAsGiven } from "@fluxvita/saveslot-kernel/testing";

/** Rows compared and rows found differing so far, by property, for their coverage. */
export const asGivenSeen = { checks: 0, rows: 0, refused: 0 };

/** Fails with the first rows that differ; else counts what was compared. */
export async function expectAsGiven(store: TenantStore, where: string): Promise<void> {
  const mode = process.env["AS_GIVEN_MODE"] === "written" ? "written" : "given";
  const checked = await store.read((tx) => checkRowsAsGiven(tx as never, mode));
  asGivenSeen.checks++;
  asGivenSeen.rows += checked.length;
  asGivenSeen.refused += checked.filter((c) => c.refused !== undefined).length;
  if (process.env["AS_GIVEN_STATS"])
    (await import("node:fs")).appendFileSync(
      process.env["AS_GIVEN_STATS"],
      `${JSON.stringify({ where, rows: checked.length, refused: checked.filter((c) => c.refused !== undefined).map((c) => c.refused) })}\n`,
    );
  const bad = checked.filter(asGivenDiffers);
  if (bad.length > 0)
    throw new Error(
      `the rows as the log last gave them differ from storage (${where}, ${mode}): ${JSON.stringify(bad.slice(0, 3))}`,
    );
}
