// Constraints a version tightens without a `backfill` (07-schema-evolution «收紧约束»), read off two
// compiled definitions, and whether a value breaks one: what a draft is checked by, what an online
// build counts per row, and what a write while a build runs is refused by (08 «迁移中的写入»).

import type {
  CompiledBaseField,
  CompiledSchema,
  CompiledUnit,
  FieldValue,
  TableId,
} from "@fluxvita/saveslot-contract-core";
import { convertValue, type NumberShape } from "../values/index.ts";
import type { TightenedCheck } from "./model.ts";
import { compareDecimal } from "./validate.ts";

type NumberField = {
  unit?: CompiledUnit;
  precision?: { scale: number; rounding: "half_up" | "half_even" };
};

/** A decimal or quantity field's values' shape: its unit and precision; none for other types. */
function shapeOf(f: CompiledBaseField): NumberShape | undefined {
  const n = f as unknown as NumberField;
  if (n.precision === undefined) return undefined;
  return { ...(n.unit !== undefined ? { unit: n.unit } : {}), ...n.precision };
}

/** An old bound as `now`'s unit and precision have it; none when no value could be past it. */
function asNew(bound: string, was: CompiledBaseField, now: CompiledBaseField): string | undefined {
  const a = shapeOf(was);
  const b = shapeOf(now);
  if (a === undefined || b === undefined) return bound;
  const r = convertValue(bound, a, b);
  return r.ok ? r.value : undefined;
}

/**
 * The fields version `next` tightens against `current` without a `backfill`, read off the two
 * definitions (a draft's checks are not in the log): a bound raised or lowered into the old range, or
 * an enum value taken away. Optional made required always has a constant `backfill`, so is not one.
 * `path` is the field's position in `next` (`tables/<i>/fields/<j>`).
 */
export function tightenedWithout(current: CompiledSchema, next: CompiledSchema): TightenedCheck[] {
  const out: TightenedCheck[] = [];
  next.tables.forEach((t, i) => {
    const was = current.tables.find((x) => x.id === t.id);
    if (t.kind !== "base" || was?.kind !== "base") return;
    t.fields.forEach((f, j) => {
      const g = was.fields.find((x) => x.id === f.id);
      if (g === undefined || f.backfill !== undefined) return;
      const a = g as { min?: string; max?: string; values?: readonly string[] };
      const b = f as { min?: string; max?: string; values?: readonly string[] };
      // The old bounds as the new unit and precision have them (07 «收紧约束»), as compiling does.
      const amin = a.min === undefined ? undefined : asNew(a.min, g, f);
      const amax = a.max === undefined ? undefined : asNew(a.max, g, f);
      const tighter =
        (b.min !== undefined && (amin === undefined || compareDecimal(b.min, amin) > 0)) ||
        (b.max !== undefined && (amax === undefined || compareDecimal(b.max, amax) < 0)) ||
        a.values?.some((v) => !(b.values ?? []).includes(v)) === true;
      if (tighter) out.push({ table: t.id as TableId, field: f, path: `tables/${i}/fields/${j}` });
    });
  });
  return out;
}

/**
 * Whether value `v`, in the shape of the version `f` belongs to, breaks `f`'s bounds or values: the
 * same criterion the build counts rows by in SQL (`../ops/schema-checks.ts` `breaks`). `null` breaks
 * nothing (a cleared field is no value).
 */
export function breaksField(f: CompiledBaseField, v: FieldValue): boolean {
  if (v === null) return false;
  const g = f as CompiledBaseField & { min?: string; max?: string; values?: readonly string[] };
  if (f.type === "enum")
    return typeof v === "string" && g.values !== undefined && !g.values.includes(v);
  // A number is its canonical text; a quantity `{value, unit}` in the field's unit.
  const text =
    typeof v === "string"
      ? v
      : typeof v === "number"
        ? String(v)
        : typeof v === "object" && "value" in v && typeof v.value === "string"
          ? v.value
          : undefined;
  if (text === undefined) return false;
  return (
    (g.min !== undefined && compareDecimal(text, g.min) < 0) ||
    (g.max !== undefined && compareDecimal(text, g.max) > 0)
  );
}
