// Values (02-architecture §4, L1 `values`): exact decimal arithmetic, conversion between units of a
// dimension, rounding to a precision. Pure functions; no module below. They are schema-core's,
// which the request's checks share with callers outside the kernel.

export {
  type Converted,
  canonical,
  compare,
  convertValue,
  DECIMAL_INTEGER_DIGITS,
  divide,
  exceedsScale,
  integerDigits,
  isInteger,
  multiply,
  type NumberShape,
  type ParsedDecimal,
  parseDecimal,
  type Rational,
  rationalOf,
  round,
} from "@fluxvita/saveslot-schema-core/values";
