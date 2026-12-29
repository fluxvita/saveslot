// Which ends of a state entity's stretches, read by record time, are given on a row a deletion still
// pending touches (03-data-model/03-deletion «Version table»; decision record
// days-a-kept-request-states.md). One rule: an end of a field's stretch is given only on a day a
// request kept states on that field (stated-days.ts). Nothing here asks which write put an end where
// it is: a block that names too little gives no day of what is being deleted.
//
// - A row's end is given where one of the fields read has an end there that is given.
// - Existence starts or ends only where the state it reads as changes there, and a request kept
//   states the day, on whatever field.
// - A row no pending deletion touches is read as with no deletion pending: every end is given.

/** The days the requests kept state on one row, up to the point read; null: an open end. */
export interface StatedDays {
  /** Whether one states `day` on field `field`: a write of it, or a revoke, which is of the whole row. */
  on(field: string, day: string | null): boolean;
  /** Whether one states `day` at all. */
  any(day: string | null): boolean;
}

/** Undefined for a row no pending deletion touches. */
export type Stated = StatedDays | undefined;

/** A cell as the ends are judged from: its field, or existence for a revoke's, and its interval. */
export interface EndCell {
  readonly field_id: string;
  readonly vf: string | null;
  readonly vt: string | null;
  readonly revoked: boolean | null;
  /** Of a revoke's cell: whether a pending deletion took the revoke away. */
  readonly removed?: boolean | null;
}

/** Whether a cell starts or ends at `p` (null: runs on). */
const meets = (c: EndCell, p: string | null): boolean =>
  p === null ? c.vt === null : c.vf === p || c.vt === p;

/** Whether the end at `p` of a row's stretch is given, `fields` being those read. */
export const rowEndGiven = (
  fields: readonly string[],
  cells: readonly EndCell[],
  p: string | null,
  stated: Stated,
): boolean =>
  stated === undefined ||
  fields.some((f) => stated.on(f, p) && cells.some((c) => c.field_id === f && meets(c, p)));

/** Whether the end at `p` of an entry of `changes` on field `field` is given. */
export const fieldEndGiven = (field: string, p: string | null, stated: Stated): boolean =>
  stated === undefined || stated.on(field, p);

/**
 * Whether the end at `p` of an entry of `changes` on existence (`"*"`) is given. `sides`: the cells
 * after the operation and before it; existence changing at `p` in either is enough.
 */
export const existenceEndGiven = (
  sides: readonly (readonly EndCell[])[],
  p: string | null,
  stated: Stated,
): boolean =>
  stated === undefined || (stated.any(p) && sides.some((cells) => existenceTurns(cells, p)));

/**
 * Whether existence, as it is read, is another before `p` than after it: there, revoked, never
 * there, or not given (revoked only by revokes a pending deletion took away). Four states and not
 * two: a stretch a kept revoke took away next to one that never was ends on the revoke's own day.
 * For an open end, whether anything runs on: a value or a revoke.
 */
function existenceTurns(cells: readonly EndCell[], p: string | null): boolean {
  if (p === null) return cells.some((c) => c.vt === null);
  const read = (over: (c: EndCell) => boolean): "there" | "revoked" | "never" | "not given" => {
    const here = cells.filter(over);
    const revokes = here.filter((c) => c.field_id === "existence" && c.revoked === true);
    if (revokes.length > 0)
      return revokes.every((c) => c.removed === true) ? "not given" : "revoked";
    return here.some((c) => c.field_id !== "existence") ? "there" : "never";
  };
  return (
    read((c) => (c.vf === null || c.vf < p) && (c.vt === null || c.vt >= p)) !==
    read((c) => (c.vf === null || c.vf <= p) && (c.vt === null || c.vt > p))
  );
}
