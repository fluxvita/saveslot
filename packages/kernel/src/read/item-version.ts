// The schema version a closed item is read in (04-contract «pending»: 事项里的值、单位、字段名按
// 哪一版), apart from ./pending.ts so that ./deletion-item.ts reads it too.

import type { SlotVersion } from "../schema/index.ts";
import { ReadError } from "./types.ts";

/**
 * The version a closed item is in: the one in effect before `closedAt`, the operation that closed
 * it, and that version's definition. A slot with an item has a version in effect then; none, or a
 * version without its definition, is the store at odds with itself, not a reason to answer in
 * another version.
 */
export function closedItemVersion(
  versions: readonly SlotVersion[],
  closedAt: number,
): { readonly sv: number; readonly compiled: SlotVersion["compiled"] } {
  const before = versions.filter((v) => v.switchedSeq <= closedAt - 1);
  const v = before.at(-1);
  if (v === undefined)
    throw new ReadError("internal", "a closed item with no version in effect before it closed", {
      reason: "inconsistent",
    });
  return { sv: v.sv, compiled: v.compiled };
}
