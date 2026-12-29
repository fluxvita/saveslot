// The days a row's requests still kept state themselves, and on which fields (03-data-model/
// 03-deletion «Version table»; decision record days-a-kept-request-states.md): on a row a pending
// deletion touches, `as_of`, `changes` and an item's details give a day only where one of these
// states it (ends.ts). Read from the heads of the requests, never from what a block names (`deps`),
// so a block an earlier release wrote naming too little gives no day of what is being deleted.

import type { CompiledBaseTable } from "@fluxvita/saveslot-contract-core";
import type { ReadTx } from "../store/ports.ts";
import { READABLE_CONTENT } from "../store/readable-content.ts";
import { givenEnds } from "../time/given-ends.ts";
import { type FromParam, nowOf, type ToParam } from "../time/index.ts";
import type { Stated } from "./ends.ts";

/** What one request states: its operation, its days (null: an open end), and on which fields. */
export interface StatedDay {
  readonly op: number;
  readonly days: readonly (string | null)[];
  /** The fields it wrote, each with those of its conflict unit then; undefined: a revoke, every field. */
  readonly fields: ReadonlySet<string> | undefined;
}

/**
 * What each request kept states on each of `rows`, state entities of `t` that a pending deletion
 * touches, up to operation `upTo`: the ends given in the interval parameter of a write or revoke
 * that recorded something on the row; for a start of `now`, the operation's own day (or instant), as
 * its head recorded it; an open end where it gave no end. A correction given neither end states
 * nothing: its interval is that of what was there. A parameter a pending deletion lists, or one
 * removed, states nothing. No deletion lists that of a write given neither end (09 §5.7; its
 * interval has no sources): such a write is kept while one of its values or their intervals can be
 * read. Every one of `rows` has an entry.
 */
export async function statedDays(
  tx: ReadTx,
  t: CompiledBaseTable,
  rows: readonly string[],
  upTo: number,
): Promise<Map<string, StatedDay[]>> {
  const out = new Map<string, StatedDay[]>(rows.map((row) => [row, []]));
  if (rows.length === 0) return out;
  const r = await tx.query<{
    row_id: string;
    op: unknown;
    slot: string;
    valid: string;
    ctx: string;
    intent: string;
    fields: string[] | null;
  }>(
    `SELECT e.target_row AS row_id, e.op, e.slot, v.body AS valid, x.body AS ctx,
       g.body::jsonb ->> 'intent' AS intent,
       (SELECT array_agg(split_part(p.path, '/', 4)) FROM ${READABLE_CONTENT} p
         WHERE p.seq = e.op AND p.path LIKE 'ops/' || (g.body::jsonb ->> 'op_index') || '/set/%') AS fields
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
  const slot = r.rows[0]?.slot;
  if (slot === undefined) return out;
  const groupsAt = await groupsByOp(tx, slot, t);
  for (const x of r.rows) {
    const valid = JSON.parse(x.valid) as {
      from: FromParam | { mode: "corrected_span" };
      to: ToParam;
    };
    if (valid.from.mode === "corrected_span") continue;
    const op = Number(x.op);
    const groups = groupsAt(op);
    out.get(x.row_id)?.push({
      op,
      days: [
        ...givenEnds(valid as { from: FromParam; to: ToParam }, nowOf(t, JSON.parse(x.ctx))),
        ...(valid.to.mode === "given" ? [] : [null]),
      ],
      fields:
        x.intent === "revoke"
          ? undefined
          : new Set((x.fields ?? []).flatMap((f) => groups.find((g) => g.includes(f)) ?? [f])),
    });
  }
  return out;
}

/** The conflict units of `t` with several fields as of an operation: those of the version then. */
async function groupsByOp(
  tx: ReadTx,
  slot: string,
  t: CompiledBaseTable,
): Promise<(op: number) => readonly (readonly string[])[]> {
  const versions = await tx.query<{ switched: unknown; together: string | null }>(
    `SELECT v.switched_seq AS switched, (SELECT (x -> 'together')::text
       FROM jsonb_array_elements(c.body::jsonb -> 'tables') AS x WHERE x ->> 'id' = $2) AS together
     FROM schema_versions v
     JOIN ${READABLE_CONTENT} c ON c.seq = v.compiled_seq AND c.path = 'compiled'
     WHERE v.slot_id = $1 AND v.switched_seq IS NOT NULL AND c.body IS NOT NULL
     ORDER BY v.switched_seq DESC`,
    [slot, t.id],
  );
  const at = versions.rows.map((v) => ({
    from: Number(v.switched),
    groups: v.together === null ? [] : (JSON.parse(v.together) as readonly (readonly string[])[]),
  }));
  return (op) => at.find((v) => v.from <= op)?.groups ?? t.together ?? [];
}

/** What `days` state up to operation `op`; undefined for a row no pending deletion touches. */
export function statedBy(days: readonly StatedDay[] | undefined, op: number): Stated {
  if (days === undefined) return undefined;
  const then = days.filter((x) => x.op <= op);
  return {
    on: (field, day) =>
      then.some((x) => (x.fields === undefined || x.fields.has(field)) && x.days.includes(day)),
    any: (day) => then.some((x) => x.days.includes(day)),
  };
}
