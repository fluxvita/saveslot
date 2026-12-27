// The days a row's write requests still kept state themselves (03-data-model/03-deletion «Version
// table»): on a row a pending deletion touches, `as_of`, `changes` and an item's details give a day
// only where one of these states it, beside the judgement of who gave each end (ends.ts). That
// judgement rests on what each block names (`deps`); this does not, so a block an earlier release
// wrote naming too little gives no day of what is being deleted.

import type { CompiledBaseTable } from "@fluxvita/saveslot-contract-core";
import type { ReadTx } from "../store/ports.ts";
import { READABLE_CONTENT } from "../store/readable-content.ts";
import { givenEnds } from "../time/given-ends.ts";
import { type FromParam, nowOf, type ToParam } from "../time/index.ts";

/** A day a request states, and the operation of that request. */
export interface StatedDay {
  readonly op: number;
  readonly day: string;
}

/**
 * The days stated for each of `rows`, state entities of `t` that a pending deletion touches: the
 * ends given in the interval parameter of each write or revoke up to operation `upTo`, and the
 * operation's own day (or instant) for a start of `now`, as its head recorded it. A parameter a
 * pending deletion lists, or one removed, states nothing. No deletion lists that of a write given
 * neither end (09 §5.7; its interval has no sources): such a write is kept while one of its values
 * or their intervals can be read. Every one of `rows` has an entry.
 */
export async function statedDays(
  tx: ReadTx,
  t: CompiledBaseTable,
  rows: readonly string[],
  upTo: number,
): Promise<Map<string, StatedDay[]>> {
  const out = new Map<string, StatedDay[]>(rows.map((row) => [row, []]));
  if (rows.length === 0) return out;
  const r = await tx.query<{ row_id: string; op: unknown; valid: string; ctx: string }>(
    `SELECT e.target_row AS row_id, e.op, v.body AS valid, x.body AS ctx
     FROM log_events e
     JOIN ${READABLE_CONTENT} g ON g.seq = e.seq AND g.path = 'target'
     JOIN ${READABLE_CONTENT} v ON v.seq = e.op
       AND v.path = 'ops/' || (g.body::jsonb ->> 'op_index') || '/valid'
     JOIN ${READABLE_CONTENT} x ON x.seq = e.op AND x.path = 'ctx'
     WHERE e.type = 'write.base' AND e.target_table = $1 AND e.target_row = ANY($2) AND e.op <= $3
       AND v.body IS NOT NULL
       AND (EXISTS (SELECT 1 FROM ${READABLE_CONTENT} i WHERE i.seq = e.seq AND i.path = 'valid_sources')
         OR EXISTS (SELECT 1 FROM ${READABLE_CONTENT} c WHERE c.seq = e.seq AND c.body IS NOT NULL
           AND (c.path LIKE 'span/%' OR c.path LIKE 'fields/%')))`,
    [t.id, rows, upTo] as never,
  );
  for (const x of r.rows) {
    const valid = JSON.parse(x.valid) as {
      from: FromParam | { mode: "corrected_span" };
      to: ToParam;
    };
    // A correction given no interval states no day: its ends are others' (09 §5.7).
    if (valid.from.mode === "corrected_span") continue;
    for (const day of givenEnds(
      valid as { from: FromParam; to: ToParam },
      nowOf(t, JSON.parse(x.ctx)),
    ))
      out.get(x.row_id)?.push({ op: Number(x.op), day });
  }
  return out;
}

/** Those of `days` stated up to operation `op`; undefined for a row no pending deletion touches. */
export const statedBy = (
  days: readonly StatedDay[] | undefined,
  op: number,
): ReadonlySet<string> | undefined =>
  days === undefined ? undefined : new Set(days.filter((x) => x.op <= op).map((x) => x.day));
