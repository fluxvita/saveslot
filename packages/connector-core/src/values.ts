// A reported value checked against the type its field declares, as the service checks a value
// written to a slot (04-contract §1 «The encoding of values», 04-contract-types §1.4): a record
// the service would refuse is refused when the connector reports it, with the same detail codes,
// and never held in a subscription's way.
//
// What needs the service's own tables is left to it: units of a quantity (the unit vocabulary),
// a field's min / max, an offset that disagrees with its zone. A record the service still refuses
// is set aside by the sync (sync.ts), so it does not hold back the others.

import { type FieldDocument, isObject } from "./model.ts";
import { DECIMAL, DECIMAL_CHARS, NumberText } from "./number-text.ts";

/** One entry of a `validation_failed` error's `details[]` (04-contract-types §9). */
export interface ValidationDetail {
  readonly op: number;
  readonly table: string;
  readonly field: string;
  readonly code: ValueCode;
}

export type ValueCode =
  | "type_mismatch"
  | "malformed"
  | "out_of_range"
  | "enum_value"
  | "unit_missing"
  | "ref_not_found"
  | "required_missing";

/** A decimal's integer part. */
const DECIMAL_INTEGER_DIGITS = 18;
const INT64_MIN = -(2n ** 63n);
const INT64_MAX = 2n ** 63n - 1n;
/** Text at most 8 KB in UTF-8, as written and in NFC. */
const TEXT_BYTES = 8 * 1024;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_TIME =
  /^(\d{4})-(\d{2})-(\d{2})[Tt ](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|z|[+-]\d{2}:\d{2})?(?:\[([^\]!=\s]+)\])?$/;
const ID = /^[re]_[0-9A-Za-z]{26}$/;

/**
 * Why `v` (not `null`) does not fit `field`, or undefined when it does. A number in it is one a
 * double holds, or a `NumberText` (./number-text.ts `parseWrite`).
 */
export function checkValue(field: FieldDocument, v: unknown): ValueCode | undefined {
  switch (field.type) {
    case "text": {
      if (typeof v !== "string" || !v.isWellFormed() || v.includes("\u0000"))
        return "type_mismatch";
      return bytes(v) > TEXT_BYTES || bytes(v.normalize("NFC")) > TEXT_BYTES
        ? "out_of_range"
        : undefined;
    }
    case "enum": {
      if (typeof v !== "string") return "type_mismatch";
      const values = Array.isArray(field["values"]) ? (field["values"] as unknown[]) : [];
      return values.includes(v) ? undefined : "enum_value";
    }
    case "boolean":
      return typeof v === "boolean" ? undefined : "type_mismatch";
    case "date":
      return typeof v === "string" ? date(v) : "type_mismatch";
    case "zoned_datetime":
      return typeof v === "string" ? dateTime(v) : "type_mismatch";
    case "ref":
      // A connector's record has no row of the slot to name, and no earlier op's temporary name.
      if (typeof v !== "string") return "type_mismatch";
      if (v.startsWith("@")) return "ref_not_found";
      return ID.test(v) ? undefined : "type_mismatch";
    case "integer": {
      if (typeof v === "number" && Number.isFinite(v) && !Number.isInteger(v))
        return "type_mismatch";
      const parsed = decimal(v);
      if (typeof parsed === "string") return parsed;
      if (parsed.exp < 0) {
        // An integer only when the digits dropped by the exponent are zeros; when all are dropped,
        // only 0 is, and the power, which may be of any size, is not worked out.
        if (parsed.digits === 0n) return undefined;
        if (-parsed.exp >= String(parsed.digits).length) return "type_mismatch";
        const unit = 10n ** BigInt(-parsed.exp);
        if (parsed.digits % unit !== 0n) return "type_mismatch";
        return within(parsed.sign * (parsed.digits / unit));
      }
      // 19 digits at most before the exponent is applied, as the service judges them.
      if (parsed.exp > 19) return parsed.digits === 0n ? undefined : "out_of_range";
      return within(parsed.sign * parsed.digits * 10n ** BigInt(parsed.exp));
    }
    case "decimal":
      return decimalValue(v);
    case "quantity": {
      if (!isObject(v)) return "type_mismatch";
      const o = v;
      if (Object.keys(o).some((k) => k !== "value" && k !== "unit") || !("value" in o))
        return "type_mismatch";
      if (o["unit"] === undefined || o["unit"] === null) return "unit_missing";
      if (typeof o["unit"] !== "string") return "type_mismatch";
      // Only that it is a decimal: the service judges a quantity's range after converting it to
      // the field's unit (1e19 g into a kg field is taken), as it judges the unit.
      const parsed = decimal(o["value"]);
      return typeof parsed === "string" ? parsed : undefined;
    }
    default:
      // A type this version does not know: the service answers for it.
      return undefined;
  }
}

const bytes = (s: string) => Buffer.byteLength(s, "utf8");

function within(n: bigint): ValueCode | undefined {
  return n < INT64_MIN || n > INT64_MAX ? "out_of_range" : undefined;
}

/** A decimal original as sign, digits and a power of ten, or why it is not one. */
function decimal(
  v: unknown,
): { sign: bigint; digits: bigint; exp: number; intDigits: number } | ValueCode {
  let text: string;
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return "malformed";
    text = String(v);
  } else if (typeof v === "string") text = v;
  else if (v instanceof NumberText) text = v.text;
  else return "type_mismatch";
  if (text.length > DECIMAL_CHARS || !DECIMAL.test(text)) return "malformed";
  const m = DECIMAL.exec(text) as RegExpExecArray;
  const whole = m[1] as string;
  const fraction = (m[2] ?? "").slice(1);
  const exp = Number((m[3] ?? "e0").slice(1)) - fraction.length;
  const digits = BigInt(whole + fraction);
  // Digits of the integer part once the exponent is applied (0 for a value below 1).
  const intDigits = digits === 0n ? 0 : Math.max(0, String(digits).length + exp);
  return { sign: text.startsWith("-") ? -1n : 1n, digits, exp, intDigits };
}

function decimalValue(v: unknown): ValueCode | undefined {
  const parsed = decimal(v);
  if (typeof parsed === "string") return parsed;
  return parsed.intDigits > DECIMAL_INTEGER_DIGITS ? "out_of_range" : undefined;
}

function calendarDate(y: string, m: string, d: string): boolean {
  const t = new Date(0);
  t.setUTCFullYear(Number(y), Number(m) - 1, Number(d));
  return (
    t.getUTCFullYear() === Number(y) &&
    t.getUTCMonth() === Number(m) - 1 &&
    t.getUTCDate() === Number(d)
  );
}

function date(v: string): ValueCode | undefined {
  const m = DATE.exec(v);
  if (!m || !calendarDate(m[1] as string, m[2] as string, m[3] as string)) return "type_mismatch";
  return m[1] === "0000" ? "out_of_range" : undefined;
}

function dateTime(v: string): ValueCode | undefined {
  const m = DATE_TIME.exec(v);
  if (!m) return "type_mismatch";
  const [, y, mo, d, h, mi, se, frac = "", off, zone] = m as unknown as string[];
  if (!calendarDate(y as string, mo as string, d as string)) return "type_mismatch";
  if (Number(h) > 23 || Number(mi) > 59 || Number(se) > 59) return "type_mismatch";
  // Milliseconds at most: finer digits must be zeros.
  if (!/^0*$/.test(frac.slice(3))) return "type_mismatch";
  if (off !== undefined && off !== "Z" && off !== "z") {
    if (Number(off.slice(1, 3)) > 23 || Number(off.slice(4, 6)) > 59) return "type_mismatch";
  }
  if (zone !== undefined && !knownZone(zone)) return "type_mismatch";
  if (y === "0000") return "out_of_range";
  return undefined;
}

/** `UTC` or a region/place name the runtime knows; not `PRC`, `EST` or `+08:00`. */
function knownZone(zone: string): boolean {
  if (zone.toUpperCase() !== "UTC" && !/^[A-Za-z]+(?:\/[A-Za-z0-9_+-]+)+$/.test(zone)) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}
