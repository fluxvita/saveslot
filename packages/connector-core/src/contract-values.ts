// A reported value as a linked table's read gives it: in the contract's encoding (04-contract-types
// §1.4), the same as a read of any other table gives it. A connector may report an integer or a
// decimal as a JSON number, a decimal with an exponent, a date-time without its offset; the read
// gives an integer or a decimal as decimal text, a decimal within its field's scale (rounded half
// up), a date-time with its offset. A value that does not fit its field (it was reported for a type
// this build does not check) is given as null.

import { zonedWithOffset } from "./event-time.ts";

/** What a value's encoding depends on: its field's type, scale and values. */
export interface ValueField {
  readonly type: string;
  readonly scale?: number;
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
      return typeof v === "string" ? zonedWithOffset(v, timezone) : null;
    case "integer":
      return decimalText(v, 0, true);
    case "decimal":
      return decimalText(v, field.scale, false);
    case "quantity": {
      if (typeof v !== "object" || Array.isArray(v)) return null;
      const o = v as Record<string, unknown>;
      const value = decimalText(o["value"], field.scale, false);
      return value === null || typeof o["unit"] !== "string" ? null : { value, unit: o["unit"] };
    }
    default:
      return null;
  }
}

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
