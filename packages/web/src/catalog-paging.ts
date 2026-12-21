// Helpers for `catalog` (`list`) pagination, which is counted in tables rather than slots.
// A single slot whose tables cross a page boundary appears on multiple pages and must be merged
// by `slot_id` rather than duplicated.

import type { BrowsingCatalogSlot } from "./browsing-contract.ts";
import { type WebClient, WebError } from "./client.ts";

/**
 * Merges incoming `catalog` (`list`) slots into an existing list by `slot_id`, concatenating
 * tables for slots that straddle a page boundary without duplicating `slot_id` or `table_id`.
 */
export function mergeCatalogSlots(
  existing: readonly BrowsingCatalogSlot[],
  incoming: readonly BrowsingCatalogSlot[],
): BrowsingCatalogSlot[] {
  const out = existing.map((slot) => ({ ...slot, tables: [...slot.tables] }));
  const byId = new Map<string, BrowsingCatalogSlot>();
  for (const slot of out) {
    byId.set(slot.slot_id, slot);
  }

  for (const next of incoming) {
    const current = byId.get(next.slot_id);
    if (current === undefined) {
      const copy: BrowsingCatalogSlot = { ...next, tables: [...next.tables] };
      out.push(copy);
      byId.set(copy.slot_id, copy);
      continue;
    }
    const seenTableIds = new Set(current.tables.map((t) => t.table_id));
    for (const table of next.tables) {
      if (!seenTableIds.has(table.table_id)) {
        current.tables.push(table);
        seenTableIds.add(table.table_id);
      }
    }
    if (current.counts === undefined && next.counts !== undefined) {
      current.counts = next.counts;
    }
    if (current.hints === undefined && next.hints !== undefined) {
      current.hints = next.hints;
    }
  }

  return out;
}

/**
 * Loads every `catalog` (`list`) page for one slot (with `counts` and `include_profiles`) and
 * merges its tables so slots with more than 50 tables are never truncated.
 */
export async function fetchFullSlot(
  client: WebClient,
  slotId: string,
  signal?: AbortSignal,
): Promise<BrowsingCatalogSlot | undefined> {
  let merged: BrowsingCatalogSlot[] = [];
  let cursor: string | undefined;

  for (let page = 0; page < 50; page++) {
    let res: Awaited<ReturnType<WebClient["listSlots"]>>;
    try {
      res = await client.listSlots({
        slot: slotId,
        counts: true,
        include_profiles: true,
        limit: 200,
        ...(cursor !== undefined ? { cursor } : {}),
        ...(signal !== undefined ? { signal } : {}),
      });
    } catch (err) {
      if (err instanceof WebError && (err.status === 404 || err.status === 403)) {
        return undefined;
      }
      throw err;
    }
    const matching = res.slots.filter((item) => item.slot_id === slotId);
    if (matching.length === 0 && merged.length === 0) return undefined;
    merged = mergeCatalogSlots(merged, matching);
    if (res.next_cursor === undefined) break;
    cursor = res.next_cursor;
  }

  return merged.find((item) => item.slot_id === slotId);
}
