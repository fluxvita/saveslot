// The shape of the record of a read that covered several slots and has none as its own
// (`read_log.shape`, JCS): a `catalog`'s `{level?, slots, tables}`, a list of items' and a list or
// search of sources' with `slots`. Less what is of wholly deleted slots, for the two places that
// take a slot out of a record: the tombstone, over the records written (../apply), and the writing
// of a record made before it (../audit).

import { canonicalize, type JsonValue } from "@fluxvita/saveslot-contract-core";

/**
 * `shape` less the slots `slotGone` tells and the tables `tableGone` tells; `whole` when no other
 * slot is left in it; undefined when it names none of them, or is not such a shape. A `draft` (an
 * opaque draft ID) comes with a schema read of one slot only, which records its slot, so it is never
 * here; one that were would be a draft of a slot that is gone, and goes.
 */
export function severalShapeWithout(
  shape: string,
  slotGone: (slot: string) => boolean,
  tableGone: (table: string) => boolean,
): "whole" | { readonly shape: string } | undefined {
  const named = severalShapeSlots(shape);
  if (named === undefined || !named.slots.some(slotGone)) return undefined;
  const others = named.slots.filter((s) => !slotGone(s));
  if (others.length === 0) return "whole";
  return {
    shape: canonicalize({
      ...named.rest,
      slots: others,
      ...(named.tables === undefined ? {} : { tables: named.tables.filter((t) => !tableGone(t)) }),
    } as JsonValue),
  };
}

/** The operations whose records may be of several slots by their shape. */
export const SEVERAL_SHAPE_OPERATIONS: readonly string[] = ["catalog", "pending", "sources"];

/** The slots such a shape names, and the tables of a `catalog`'s; undefined when it is not one. */
export function severalShapeSlots(
  shape: string,
):
  | { readonly slots: string[]; readonly tables?: string[]; readonly rest: Record<string, unknown> }
  | undefined {
  let v: unknown;
  try {
    v = JSON.parse(shape);
  } catch {
    return undefined;
  }
  if (v === null || typeof v !== "object" || Array.isArray(v)) return undefined;
  const { slots, tables, draft: _draft, ...rest } = v as Record<string, unknown>;
  if (!Array.isArray(slots)) return undefined;
  return {
    slots: slots as string[],
    ...(Array.isArray(tables) ? { tables: tables as string[] } : {}),
    rest,
  };
}
