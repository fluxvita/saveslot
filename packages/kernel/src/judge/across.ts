// A row's records with the schema switches they cross, as a deletion's replay goes through them
// (03-data-model/03-deletion.md «Replay rules», "Across a schema switch").

import type { OpRecord, RowCrossing } from "./model.ts";
import { RowState } from "./state.ts";

/**
 * `records` with the switches of `crossings` among them: each record's items in the current
 * version, and as written where a switch came after (`RecordBase.asWritten`), and with each switch
 * what it superseded on the row as written.
 */
export function acrossSwitches(
  crossings: readonly RowCrossing[],
  records: readonly OpRecord[],
): OpRecord[] {
  let done: OpRecord[] = [];
  let rest = [...records];
  for (const x of crossings) {
    done.push(...rest.filter((r) => r.op < x.op));
    rest = rest.filter((r) => r.op > x.op);
    if (done.length === 0) continue;
    const row = new RowState(x.from, done);
    const open = x.superseded ? row.supersededBy(x.superseded) : row.openOn(x.closes, x.units);
    done = done.map((r) =>
      "items" in r
        ? ({
            ...r,
            items: r.items.map((y) => ({ ...y, content: x.convert(y.target, y.content) })),
            asWritten: r.asWritten ?? r.items,
          } as OpRecord)
        : r,
    );
    done.push({
      kind: "schema_switch",
      op: x.op,
      index: 0,
      event: x.event,
      ruleset: 1,
      items: [],
      across: x,
      ...open,
    });
  }
  return [...done, ...rest];
}
