// A reported value as a linked table's read gives it: in the contract's encoding (04-contract-types
// §1.4), the same as a read of any other table gives it. A connector may report an integer or a
// decimal as a JSON number, a decimal with an exponent, a date-time without its offset; the read
// gives an integer or a decimal as decimal text, a decimal within its field's scale (rounded half
// up), a quantity in its field's unit, a date-time with its offset. A value that does not fit its
// field (it was reported for a type this build does not check, or in a unit that does not convert to
// the field's) is given as null.
//
// Units, their conversion and rounding, and date-time text are the kernel's own (03-data-model/10
// «Precision and rounding», «Unit vocabulary»): the workspace's shared source, built into this package as ./shared/
// (scripts/shared-sources.ts), the same files schema-core and contract-core build in.

import { convertValue } from "./shared/convert-value.ts";
import { instantText, parseDateTime } from "./shared/times.ts";
import { unitOf } from "./shared/units.ts";
import { zonedText } from "./shared/zone.ts";

/** What a value's encoding depends on: its field's type, scale, unit and values. */
export interface ValueField {
  readonly type: string;
  readonly scale?: number;
  readonly unit?: string;
  readonly values?: readonly string[];
}

const DECIMAL = /^(-?)(0|[1-9][0-9]*)(?:\.([0-9]+))?(?:[eE]([+-]?[0-9]+))?$/;
const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/** `v` in the contract's encoding for `field`, or null. `timezone`: the layout's, for a date-time without an offset or a zone. */
export function contractValue(field: ValueField, v: unknown, timezone: string): unknown {
  if (v === null || v === undefined) return null;
  switch (field.type) {
    case "text":
      return typeof v === "string" ? v : null;
    case "enum":
      return typeof v === "string" && (field.values ?? []).includes(v) ? v : null;
    case "boolean":
      return typeof v === "boolean" ? v : null;
    case "date":
      return typeof v === "string" && DATE.test(v) ? v : null;
    case "zoned_datetime":
      return typeof v === "string" ? zoned(v, timezone) : null;
    case "integer":
      return decimalText(v, 0, true);
    case "decimal":
      return scaled(decimalText(v, undefined, false), field.scale, undefined, undefined);
    case "quantity": {
      if (typeof v !== "object" || Array.isArray(v) || field.unit === undefined) return null;
      const o = v as Record<string, unknown>;
      if (typeof o["unit"] !== "string") return null;
      const value = scaled(
        decimalText(o["value"], undefined, false),
        field.scale,
        o["unit"],
        field.unit,
      );
      return value === null ? null : { value, unit: field.unit };
    }
    default:
      return null;
  }
}

/**
 * A `zoned_datetime` as the kernel gives one out (04-contract-types §1.3): the wall-clock time in its
 * zone, to the millisecond when that is not zero, the offset `±HH:MM`, the zone in brackets. A value
 * that names no zone is in the layout's, as a write without one is in the slot's; one without an
 * offset is read in that zone, a local time it skips later by the gap, one it repeats the earlier.
 * The kernel's reading and writing, so that it is what a read of any other table gives. Null when
 * it is not one, or out of the years 0001–9999.
 */
function zoned(v: string, timezone: string): string | null {
  const p = parseDateTime(v, timezone, true);
  if (!p.ok) return null;
  try {
    return zonedText(instantText(p.epochMs), p.zone ?? timezone);
  } catch {
    return null;
  }
}

/**
 * Decimal text converted from the unit `from` to the unit `to` (the same, or of one dimension in the
 * unit vocabulary) and rounded half up to `scale`; null when it does not convert, or its integer
 * part passes 18 digits. A unit the vocabulary does not have converts only to itself.
 */
function scaled(
  text: string | null,
  scale: number | undefined,
  from: string | undefined,
  to: string | undefined,
): string | null {
  if (text === null) return null;
  const a = from === undefined ? undefined : unitOf(from);
  const b = to === undefined ? undefined : unitOf(to);
  if (from !== to && (a === undefined || b === undefined)) return null;
  const r = convertValue(
    text,
    { ...(a === undefined ? {} : { unit: a }), scale: 0, rounding: "half_up" },
    {
      ...(b === undefined ? {} : { unit: b }),
      scale: scale ?? DEFAULT_SCALE,
      rounding: "half_up",
    },
  );
  return r.ok ? r.value : null;
}

/** A decimal's scale when none is given, as saveslot's default for what is not a currency. */
const DEFAULT_SCALE = 6;

/**
 * A decimal original (a JSON number or text, an exponent allowed) as plain decimal text with at
 * most `scale` digits after the point, rounded half up. `integer`: only a whole number, else null.
 */
export function decimalText(
  v: unknown,
  scale: number | undefined,
  integer: boolean,
): string | null {
  const text = typeof v === "number" ? (Number.isFinite(v) ? String(v) : "") : v;
  if (typeof text !== "string") return null;
  const m = DECIMAL.exec(text);
  if (!m) return null;
  const negative = m[1] === "-";
  const fraction = m[3] ?? "";
  let digits = BigInt(`${m[2]}${fraction}`);
  let exp = Number(m[4] ?? "0") - fraction.length;
  if (!Number.isSafeInteger(exp) || Math.abs(exp) > 400) return null;
  if (exp >= 0) {
    digits *= 10n ** BigInt(exp);
    exp = 0;
  }
  let places = -exp;
  if (integer && places > 0) {
    const unit = 10n ** BigInt(places);
    if (digits % unit !== 0n) return null;
    digits /= unit;
    places = 0;
  }
  if (scale !== undefined && places > scale) {
    const unit = 10n ** BigInt(places - scale);
    const rest = digits % unit;
    digits /= unit;
    if (rest * 2n >= unit) digits += 1n;
    places = scale;
  }
  // Zeros after the point that say nothing.
  while (places > 0 && digits % 10n === 0n) {
    digits /= 10n;
    places--;
  }
  const s = digits.toString().padStart(places + 1, "0");
  const whole = places === 0 ? s : `${s.slice(0, -places)}.${s.slice(-places)}`;
  return negative && digits !== 0n ? `-${whole}` : whole;
}
