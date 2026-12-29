// The days a state entity's requests still kept state, and which ends of its stretches a read has to
// give by them (03-data-model/03-deletion «Version table»): the definition as the tests check the
// reads by it, written apart from the implementation (kernel read/stated-days.ts, read/ends.ts).
// What is kept is told by the sources the deletions name and the writes cite, not by the blocks a
// deletion lists, which the reads go by.

import type { ReadTx } from "@fluxvita/saveslot-kernel";
import type { PgliteTenantStore } from "../backend.ts";

/** What one request kept states: its operation, its days (null: an open end), on which fields. */
interface Kept {
  readonly op: number;
  readonly days: ReadonlySet<string | null>;
  /** Undefined: a revoke, which is of the whole row. */
  readonly fields: ReadonlySet<string> | undefined;
}

/** A field cell or a revoke's of the entity, in effect at the operation read. */
interface Cell {
  readonly field_id: string;
  readonly revoked: boolean | null;
  /** No value there: an undo that leaves none writes such cells. */
  readonly no_value: boolean | null;
  readonly vf: string | null;
  readonly vt: string | null;
}

/** Which stretches an end is of: a row's, over all its fields; existence's; or some fields'. */
export type Scope = "row" | "existence" | readonly string[];

/**
 * The days each request on `entity` still kept states: the `given` ends of its head's
 * `ops/<i>/valid`, the day of the operation for a start of `now`, and an open end where it gave no
 * end; nothing for a correction given neither. A write whose interval cites a source deleted states
 * nothing; one whose interval cites none (it gave no end) is kept while one of its values is. No
 * table checked here has a conflict unit of several fields.
 */
async function keptOf(tx: ReadTx, entity: string): Promise<Kept[]> {
  const gone = await tx.query<{ seq: unknown }>(
    `SELECT jsonb_array_elements_text(t.body::jsonb -> 'sources')::bigint AS seq
     FROM deletions d JOIN log_content t ON t.seq = d.confirmed_seq AND t.path = 'target'
     WHERE d.state <> 'cancelled'`,
  );
  const deleted = new Set(gone.rows.map((x) => Number(x.seq)));
  const r = await tx.query<{
    op: unknown;
    intent: string;
    valid: string;
    today: string;
    set: string[] | null;
    cited: string;
  }>(
    `SELECT e.op, g.body::jsonb ->> 'intent' AS intent, v.body AS valid,
       x.body::jsonb ->> 'today' AS today,
       (SELECT array_agg(split_part(s.path, '/', 4)) FROM log_content s
         WHERE s.seq = e.op AND s.path LIKE 'ops/' || (g.body::jsonb ->> 'op_index') || '/set/%') AS set,
       (SELECT COALESCE(jsonb_agg(jsonb_build_object('path', c.path, 'body', c.body::jsonb)), '[]')::text
          FROM log_content c WHERE c.seq = e.seq
            AND (c.path LIKE 'sources/%' OR c.path = 'valid_sources')) AS cited
     FROM log_events e
     JOIN log_content g ON g.seq = e.seq AND g.path = 'target'
     JOIN log_content v ON v.seq = e.op AND v.path = 'ops/' || (g.body::jsonb ->> 'op_index') || '/valid'
     JOIN log_content x ON x.seq = e.op AND x.path = 'ctx'
     WHERE e.type = 'write.base' AND e.target_row = $1 AND v.body IS NOT NULL`,
    [entity],
  );
  const out: Kept[] = [];
  for (const x of r.rows) {
    const cited = JSON.parse(x.cited) as {
      path: string;
      body: (number | { source?: number })[] | null;
    }[];
    const present = (c: { body: (number | { source?: number })[] | null }): boolean =>
      (c.body ?? [])
        .map((e) => (typeof e === "number" ? e : e.source))
        .every((s) => s === undefined || !deleted.has(s));
    const own = cited.find((c) => c.path === "valid_sources");
    if (own !== undefined ? !present(own) : !cited.some(present)) continue;
    const { from, to } = JSON.parse(x.valid) as Record<
      "from" | "to",
      { mode: string; value?: string }
    >;
    if (from.mode === "corrected_span") continue;
    out.push({
      op: Number(x.op),
      days: new Set([
        from.mode === "given" ? (from.value as string) : x.today,
        to.mode === "given" ? (to.value as string) : null,
      ]),
      fields: x.intent === "revoke" ? undefined : new Set(x.set ?? []),
    });
  }
  return out;
}

const cellsAt = async (
  tx: ReadTx,
  table: string,
  entity: string,
  at: number,
): Promise<readonly Cell[]> =>
  (
    await tx.query<Cell>(
      `SELECT field_id, revoked, no_value, NULLIF(valid_from::text, '-infinity') AS vf,
         NULLIF(valid_to::text, 'infinity') AS vt
       FROM "${table}" WHERE row_id = $1 AND rec_from <= $2 AND (rec_to IS NULL OR rec_to > $2)`,
      [entity, at],
    )
  ).rows;

const meets = (c: Cell, day: string | null): boolean =>
  day === null ? c.vt === null : c.vf === day || c.vt === day;

/** Whether there is a value before `day` and none after it, or the reverse. */
const appears = (cells: readonly Cell[], day: string | null): boolean => {
  const values = cells.filter((c) => c.field_id !== "existence" && c.no_value !== true);
  if (day === null)
    return [...values, ...cells.filter((c) => c.revoked === true)].some((c) => c.vt === null);
  const before = values.some(
    (c) => (c.vf === null || c.vf < day) && (c.vt === null || c.vt >= day),
  );
  const after = values.some((c) => (c.vf === null || c.vf <= day) && (c.vt === null || c.vt > day));
  return before !== after;
};

export interface EndsOf {
  /** Whether a deletion still pending touches the entity: on any other every end is given. */
  readonly touched: boolean;
  /** Whether a request still kept states `day` at all. */
  stated(day: string): boolean;
  /**
   * Whether the end `day` of a stretch of `scope` may be given, read at `ats` (an `as_of`'s
   * operation; an entry's, then the one before it): the definition. On existence only that a request
   * kept states it and something starts or ends there: which of the four states it reads as is the
   * fixed cases' to check.
   */
  given(ats: readonly number[], scope: Scope, day: string | null): Promise<boolean>;
  /**
   * The ends past `from` (or, `side` `from`, before `to`) that a stretch of `scope` with that end
   * left out may have, when every one of them would have to be given: then leaving it out hides too
   * much. Undefined when one of them is rightly left out.
   */
  hidden(
    ats: readonly number[],
    scope: Scope,
    side: "from" | "to",
    other: string | null | undefined,
  ): Promise<(string | null)[] | undefined>;
}

/** The ends of `entity`, a row of the state table whose version table is `table`. */
export async function endsOf(
  store: PgliteTenantStore,
  table: string,
  entity: string,
): Promise<EndsOf> {
  const { kept, touched } = await store.read(async (tx) => ({
    kept: await keptOf(tx, entity),
    touched:
      (
        await tx.query(
          `SELECT 1 FROM log_events e JOIN pending_blocks p ON p.seq = e.seq
           WHERE e.target_row = $1 LIMIT 1`,
          [entity],
        )
      ).rows.length > 0,
  }));
  const read = new Map<number, Promise<readonly Cell[]>>();
  const cells = (at: number): Promise<readonly Cell[]> => {
    const had = read.get(at) ?? store.read((tx) => cellsAt(tx, table, entity, at));
    read.set(at, had);
    return had;
  };
  const sides = (ats: readonly number[]) => Promise.all(ats.map(cells));
  const states = (at: number, field: string | undefined, day: string | null): boolean =>
    kept.some(
      (k) =>
        k.op <= at &&
        k.days.has(day) &&
        (field === undefined || k.fields === undefined || k.fields.has(field)),
    );
  const given = async (ats: readonly number[], scope: Scope, day: string | null) => {
    if (!touched) return true;
    const at = Math.max(...ats);
    const all = (await sides(ats)).flat();
    if (scope === "existence") return states(at, undefined, day) && all.some((c) => meets(c, day));
    return all.some(
      (c) =>
        c.field_id !== "existence" &&
        (scope === "row" || scope.includes(c.field_id)) &&
        meets(c, day) &&
        states(at, c.field_id, day),
    );
  };
  return {
    touched,
    stated: (day) => states(Number.POSITIVE_INFINITY, undefined, day),
    given,
    hidden: async (ats, scope, side, other) => {
      const all = await sides(ats);
      const mine = all
        .flat()
        .filter((c) => scope === "row" || scope === "existence" || scope.includes(c.field_id));
      // A stretch may start where another cell ends, and end where another starts.
      const ends = [...new Set(mine.flatMap((c) => [c.vf, c.vt]))].filter((d) => {
        // Existence stops or starts where a value does or a revoke; a field's own cuts say nothing.
        if (
          scope === "existence" &&
          !all.some((x) => appears(x, d) || x.some((c) => c.revoked === true && meets(c, d)))
        )
          return false;
        if (d === null) return side === "to" && mine.some((c) => c.vt === null);
        if (other === undefined || other === null) return true;
        return side === "to" ? d > other : d < other;
      });
      if (ends.length === 0) return undefined;
      for (const d of ends) {
        if (!(await given(ats, scope, d))) return undefined;
        // Existence is given only where it changes: here, only where a value appears or stops.
        if (scope === "existence" && !all.some((x) => appears(x, d))) return undefined;
      }
      return ends;
    },
  };
}
