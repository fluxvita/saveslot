// What `openTenant` puts right of what earlier releases left in a store (02-architecture §4), one
// after the other: one that fails does not keep the others from being done, and is reported.

import type { TenantStore } from "../store/ports.ts";
import { repairEmptyCells } from "./repair-empty-cells.ts";
import { repairLastRead } from "./repair-last-read.ts";
import { repairRetired } from "./repair-retired.ts";
import { repairSources, type SourcesRepaired } from "./repair-sources.ts";
import { repairUnheldRows } from "./repair-unheld-rows.ts";

/**
 * After the deletion registry is reconciled and before the deletions that fell due are carried out.
 * Not for a frozen tenant. A failed one without an ID: the looking itself failed.
 */
export async function repairLeftovers(store: TenantStore): Promise<SourcesRepaired> {
  const repaired: string[] = [];
  const failed: SourcesRepaired["failed"][number][] = [];
  for (const repair of [
    repairSources,
    repairRetired,
    repairEmptyCells,
    repairUnheldRows,
    repairLastRead,
  ]) {
    const r = await repair(store).catch(
      (error: unknown): SourcesRepaired => ({ repaired: [], failed: [{ id: "", error }] }),
    );
    repaired.push(...r.repaired);
    failed.push(...r.failed);
  }
  return { repaired, failed };
}
