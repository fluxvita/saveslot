// Built from shared/contract-values/units.ts by scripts/shared-sources.ts: edit that file, not this copy.
// The unit vocabulary `units@1` (docs/zh-CN/spec/03-data-model/10-types-and-units.md «Unit vocabulary»):
// a fixed list of codes, each with its dimension and its factor to the dimension's base unit.
// Currencies and temperatures are each a dimension of their own and have no factor.

import type { Unit } from "./unit.ts";
import { CURRENCY_MINOR_UNITS } from "./units-currency.ts";

/** Codes with a factor, by dimension: code → factor to the base unit (an exact decimal). */
const CONVERTIBLE: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  length: {
    mm: "0.001",
    cm: "0.01",
    m: "1",
    km: "1000",
    in: "0.0254",
    ft: "0.3048",
    yd: "0.9144",
    mi: "1609.344",
  },
  mass: {
    ug: "0.000001",
    mg: "0.001",
    g: "1",
    kg: "1000",
    oz: "28.349523125",
    lb: "453.59237",
  },
  duration: { ms: "0.001", s: "1", min: "60", h: "3600", d: "86400", wk: "604800" },
  volume: { mL: "0.001", L: "1", floz: "0.0295735295625" },
  energy: { J: "1", kJ: "1000", cal: "4.184", kcal: "4184" },
  frequency: { "/d": "1", "/h": "24", "/min": "1440", "/s": "86400" },
  speed: { "km/h": "1", "m/s": "3.6", "mi/h": "1.609344" },
  dimensionless: { "1": "1", "%": "0.01" },
};

/** Temperature codes: each its own dimension `temperature:<code>`, not converted in v1. */
const TEMPERATURES = ["Cel", "degF", "K"] as const;

const UNITS: ReadonlyMap<string, Unit> = new Map([
  ...Object.entries(CONVERTIBLE).flatMap(([dimension, codes]) =>
    Object.entries(codes).map(([code, to_base]): [string, Unit] => [
      code,
      { code, dimension, to_base: to_base as Unit["to_base"] & string },
    ]),
  ),
  ...TEMPERATURES.map((code): [string, Unit] => [code, { code, dimension: `temperature:${code}` }]),
  ...Object.keys(CURRENCY_MINOR_UNITS).map((code): [string, Unit] => [
    code,
    { code, dimension: `currency:${code}` },
  ]),
]);

/** The unit of a code (case-sensitive), or undefined when the code is not in `units@1`. */
export function unitOf(code: string): Unit | undefined {
  return UNITS.get(code);
}

/** Every code of `units@1`. */
export function unitCodes(): readonly string[] {
  return [...UNITS.keys()];
}

/** The default scale of a quantity field in `unit` (10 «Precision and rounding»): a currency's minor unit, else 6. */
export function defaultScale(unit: Unit): number {
  return unit.dimension.startsWith("currency:") ? (CURRENCY_MINOR_UNITS[unit.code] ?? 6) : 6;
}
