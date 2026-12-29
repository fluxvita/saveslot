// Which ends of a state entity's stretches, read by record time, are given on a row a deletion still
// pending touches (03-data-model/03-deletion «Version table»; decision record
// days-a-kept-request-states.md). One rule: an end of a field's stretch is given only on a day a
// request kept states on that field (stated-days.ts). Nothing here asks which write put an end where
// it is: a block that names too little gives no day of what is being deleted.
//
// - A row's end is given where one of the fields read has an end there that is given.
// - Existence's end is given where a request kept states the day, on whatever field.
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

/** A cell as the ends are judged from: its field and its interval. */
export interface EndCell {
  readonly field_id: string;
  readonly vf: string | null;
  readonly vt: string | null;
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
 * Whether the end at `p` of an entry of `changes` on existence (`"*"`) is given: a request kept
 * states the day, on whatever field. The entry's stretches start and end only where existence, as
 * it is read, is another on one side or the other (./changes.ts), so that is not asked again here.
 */
export const existenceEndGiven = (p: string | null, stated: Stated): boolean =>
  stated === undefined || stated.any(p);
