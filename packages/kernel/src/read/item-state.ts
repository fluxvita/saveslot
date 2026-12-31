// The row behind a pending item as of an operation (04-contract-types §4.8 `ConflictDetail.effective`
// and `.previous`, `AwaitingDetail.current`): the version table's cells at the item's version, that
// operation included (the side in effect), or at the merge base (`previous`), limited to the item's
// spans and its unit's fields ("existence": the whole row). Which cells there are and what gave a
// stretch its state come from ../pending/cells.ts, which the write receipt's candidates use too;
// here the values are decoded.
// - State tables: the item's spans cut where the cells change, each piece with its values and the
//   write that gave its state; a hole a revoke left gives that revoke, `values: null`.
// - Event and timeless tables: the row then, `exists` false when revoked (with the revoke).

import type {
  CompiledBaseField,
  CompiledBaseTable,
  FieldValue,
} from "@fluxvita/saveslot-contract-core";
import { cellOf } from "../delta/sources.ts";
import {
  opOfCell,
  type RowCell,
  rowCellsAt,
  rowOf as rowStateOf,
  type Span,
  piecesOver as stretchesOver,
} from "../pending/index.ts";
import type { ReadTx } from "../store/ports.ts";
import { type EndCell, rowEndGiven, type Stated } from "./ends.ts";
import { rightValue } from "./put-right.ts";
import { decode, selectOf } from "./select.ts";

/**
 * The cells of one row or entity in effect after operation `s` (that operation included).
 * `withheld`: read whether each cell's value a deletion removed, for a past operation (the merge
 * base): such a cell's field is then left out of the values (03-data-model/03-deletion «Version table»).
 */
export function rowCellsAsOf(
  tx: ReadTx,
  t: CompiledBaseTable,
  id: string,
  s: number,
  o: { readonly withheld?: boolean } = {},
): Promise<RowCell[]> {
  return rowCellsAt(tx, t, id, s, o);
}

/** A field's value as its cell gives it. */
export const cellValue = (f: CompiledBaseField, c: RowCell): FieldValue =>
  rightValue(c) ??
  decode(
    f,
    selectOf(f).map((_, i) => c[`c_${f.id}_${i}`]),
  );

/** A piece of the row: its interval, its values (null: none), and the write that gave its state. */
export interface Piece {
  readonly from: string | null;
  readonly to: string | null;
  readonly values: Readonly<Record<string, FieldValue>> | null;
  readonly op?: number;
  /** A field's value here a deletion removed: left out of `values`. */
  readonly withheld?: true;
}

/** The fields a unit reads: its own, or every field for "existence". */
export function fieldsOf(t: CompiledBaseTable, unit: readonly string[]): CompiledBaseField[] {
  return unit.includes("existence") ? [...t.fields] : t.fields.filter((f) => unit.includes(f.id));
}

/**
 * The values of `fields` from `cells` (by name), or null when none of them has a cell. A field
 * whose cell is withheld is left out (not null, which reads as empty).
 */
function valuesFrom(
  fields: readonly CompiledBaseField[],
  cells: readonly RowCell[],
): Record<string, FieldValue> | null {
  const mine = cells.filter((c) => fields.some((f) => f.id === c.field_id));
  if (mine.length === 0) return null;
  const values: Record<string, FieldValue> = Object.create(null);
  for (const f of fields) {
    const c = cellOf(mine, f.id);
    if (c?.withheld === true) continue;
    values[f.name] = c === undefined ? null : cellValue(f, c);
  }
  return values;
}

/** Whether any of `fields` has a withheld cell among `cells`. */
const withheldIn = (fields: readonly CompiledBaseField[], cells: readonly RowCell[]): boolean =>
  cells.some((c) => c.withheld === true && fields.some((f) => f.id === c.field_id));

/** A state entity's pieces over `spans`: pieces with the same values and write run together. */
export function piecesOver(
  t: CompiledBaseTable,
  cells: readonly RowCell[],
  spans: readonly Span[],
  unit: readonly string[],
): Piece[] {
  const fields = fieldsOf(t, unit);
  const out: Piece[] = [];
  for (const s of stretchesOver(t, cells, spans, unit)) {
    const op = s.giver === undefined ? undefined : opOfCell(s.giver);
    const valued = !(s.revoked || s.noValue);
    const piece: Piece = {
      from: s.from,
      to: s.to,
      values: valued ? valuesFrom(fields, s.cells) : null,
      ...(op !== undefined ? { op } : {}),
      ...(valued && withheldIn(fields, s.cells) ? { withheld: true as const } : {}),
    };
    const last = out.at(-1);
    if (
      last !== undefined &&
      last.to === piece.from &&
      last.op === piece.op &&
      last.withheld === piece.withheld &&
      JSON.stringify(last.values) === JSON.stringify(piece.values)
    )
      out[out.length - 1] = { ...last, to: piece.to };
    else out.push(piece);
  }
  return out;
}

/**
 * `pieces` with those run together that meet at a day no request kept states
 * (03-data-model/03-deletion «Version table»; ends.ts `rowEndGiven`, on the item's own fields): an item's interval has both
 * its ends, so a day not given takes its cut along. Of the two, what they have in common is kept: a
 * field with the same value in both, the write that gave both; the rest is left out and the piece
 * counts as withheld. The outer ends are the item's own spans, not the cells'.
 */
export function joinWithheld(
  fields: readonly string[],
  cells: readonly EndCell[],
  pieces: readonly Piece[],
  stated: Stated,
): Piece[] {
  const out: Piece[] = [];
  for (const p of pieces) {
    const last = out.at(-1);
    if (last === undefined || last.to === null || last.to !== p.from) out.push(p);
    else if (rowEndGiven(fields, cells, last.to, stated)) out.push(p);
    else out[out.length - 1] = joined(last, p);
  }
  return out;
}

function joined(a: Piece, b: Piece): Piece {
  let values: Record<string, FieldValue> | null = null;
  if (a.values !== null || b.values !== null) {
    values = Object.create(null) as Record<string, FieldValue>;
    for (const [k, v] of Object.entries(a.values ?? {}))
      if (
        b.values !== null &&
        Object.hasOwn(b.values, k) &&
        JSON.stringify(b.values[k]) === JSON.stringify(v)
      )
        values[k] = v;
  }
  return {
    from: a.from,
    to: b.to,
    values,
    ...(a.op !== undefined && a.op === b.op ? { op: a.op } : {}),
    withheld: true,
  };
}

/** An event or timeless row as of the cells given: revoked or not, its values, what gave them. */
export function rowOf(
  t: CompiledBaseTable,
  cells: readonly RowCell[],
  unit: readonly string[],
): { exists: boolean; values?: Record<string, FieldValue>; op?: number; withheld?: true } {
  const row = rowStateOf(cells, unit);
  const op = row.giver === undefined ? undefined : opOfCell(row.giver);
  if (row.revoked) return { exists: false, ...(op !== undefined ? { op } : {}) };
  if (cells.length === 0) return { exists: false };
  const fields = fieldsOf(t, unit);
  const values = valuesFrom(fields, cells);
  return {
    exists: true,
    ...(values !== null ? { values } : {}),
    ...(op !== undefined ? { op } : {}),
    ...(withheldIn(fields, cells) ? { withheld: true as const } : {}),
  };
}
