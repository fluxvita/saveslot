// The rows deletion events list, read as the log last gave them (kernel `checkRowsAsGiven`), must
// agree with what is stored, after every execution and every write the properties make.
// `AS_GIVEN_MODE=written` reads them as written instead, the control: the check then fails.

import type { TenantStore } from "@fluxvita/saveslot-kernel";
import {
  asGivenDiffers,
  checkRowsAsGiven,
  ROW_AS_READ_DIFFERS,
  ROW_WAITS_FOR_DELETION,
} from "@fluxvita/saveslot-kernel/testing";

/** Rows compared and rows found differing so far, by property, for their coverage. */
export const asGivenSeen = { checks: 0, rows: 0, refused: 0, replayed: 0 };

/** Fails with the first rows that differ; else counts what was compared. */
export async function expectAsGiven(store: TenantStore, where: string): Promise<void> {
  const mode = process.env["AS_GIVEN_MODE"] === "written" ? "written" : "given";
  const checked = await store.read((tx) => checkRowsAsGiven(tx as never, mode));
  asGivenSeen.checks++;
  asGivenSeen.rows += checked.length;
  asGivenSeen.refused += checked.filter((c) => c.refused !== undefined).length;
  // Rows pending deletions touch whose replay answers, held to the reading as given.
  asGivenSeen.replayed += checked.filter((c) => c.replay !== undefined).length;
  if (process.env["AS_GIVEN_STATS"])
    (await import("node:fs")).appendFileSync(
      process.env["AS_GIVEN_STATS"],
      `${JSON.stringify({ where, rows: checked.length, replayed: checked.filter((c) => c.replay !== undefined).length, refused: checked.filter((c) => c.refused !== undefined).map((c) => c.refused) })}\n`,
    );
  const bad = checked.filter(asGivenDiffers);
  if (bad.length > 0)
    throw new Error(
      `the rows as the log last gave them differ from storage (${where}, ${mode}): ${JSON.stringify(bad.slice(0, 3))}`,
    );
}

/**
 * The kernel's guard on a row a deletion touched (its items in effect against the source table,
 * before a request's operations): by construction it never refuses; a refusal of it fails here.
 */
export function expectNoGuard(e: unknown): void {
  const message = (e as { message?: unknown })?.message;
  if (message === ROW_AS_READ_DIFFERS || message === ROW_WAITS_FOR_DELETION)
    throw new Error(
      `the guard on a row a deletion touched refused a request: ${String((e as Error).message)}`,
    );
}
