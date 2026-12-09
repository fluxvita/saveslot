// Time zone arithmetic for business time (docs/zh-CN/spec/03-data-model/05-time.md): the workspace's
// shared source (`shared/contract-values/zone.ts`, built into this package as ../shared/zone.ts), so
// that connector-core writes zoned date-times exactly as the kernel does. A field value out to the
// caller is here.

import type { FieldValue, ZonedDateTimeValue } from "@fluxvita/saveslot-contract-core";
import { zonedText } from "../shared/zone.ts";

export * from "../shared/zone.ts";

/** A field value as the contract gives it: a zoned date-time as its text, anything else as is. */
export type ValueOut = Exclude<FieldValue, ZonedDateTimeValue>;

/** A field value out to the caller (04-contract-types §1.4): `zonedText` for a zoned date-time. */
export function valueOut(v: FieldValue): ValueOut {
  return v !== null && typeof v === "object" && "instant" in v && "zone" in v
    ? zonedText(v.instant, v.zone)
    : v;
}

/** `valueOut` for each value of a record, the keys kept (a record made without a prototype). */
export function valuesOut(vs: Readonly<Record<string, FieldValue>>): Record<string, ValueOut> {
  const out: Record<string, ValueOut> = Object.create(null);
  for (const [k, v] of Object.entries(vs)) out[k] = valueOut(v);
  return out;
}
