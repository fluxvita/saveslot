// Where a migration's constant `backfill` goes, worked out on the version switched from, for the
// `schema.switched` that rebuilds the tables (09-event-format §5.5 `backfill_rows/<t>/<f>/<n>`,
// `backfill/<t>/<f>/<n>`; 08-schema-migration «The physical approach»; 07-schema-evolution «How deterministic conversions are replayed»,
// «Tightening a constraint»). `apply` fills where these blocks record, never where it would work out itself, so
// they are written once, here, at the build.
//
// A field is filled where the row or entity exists and the field, as the new version defines it,
// has no value or breaks the new constraint once converted: a field the version adds with a
// constant, and a kept field it tightens with one. Existence is the earlier version's business
// table (rows not revoked; an entity's stretches): a switch does not recompute existence.
//
// - Event and timeless tables: the rows, by ID ascending, cut into blocks of at most 10,000.
// - State tables: the stretches, by entity then start, adjacent ones run together. Each block's
//   `deps` are the contributions giving its two ends (§5.5: 05-time «Contributions that give a stop point», both sides,
//   covered ones too, on this field and on existence; at a value ↔ no value boundary also on the
//   fields defining "has a value"), followed to the write that stated the day (`fillSources`).
//   A field made optional since the entity was settled last leaves its stretches as they were, by the
//   definition of then (05-time «Intervals without a value»): an end there is a value ↔ no value
//   boundary by that definition only, and its givers are found by it (../apply/loosened.ts).

import type {
  CompiledBaseField,
  CompiledBaseTable,
  EntityId,
  FieldId,
  FieldValue,
  JsonValue,
} from "@fluxvita/saveslot-contract-core";
import { convertFieldValue, type TableMap } from "../apply/convert.ts";
import { versionsOfTable } from "../apply/entity-keys.ts";
import { definitionsBefore } from "../apply/loosened.ts";
import { decodeStored } from "../apply/rebuild.ts";
import { storedValid } from "../apply/write-base.ts";
import { fillSources } from "../judge/across.ts";
import { endsOf } from "../judge/ends.ts";
import { type ItemRef, stateFromRecord } from "../judge/index.ts";
import { constantsNamedNow, EVERYTHING } from "../judge/state.ts";
import { pinPendingTargets } from "../pending/pending-targets.ts";
import { compareDecimal } from "../schema/index.ts";
import { physical, selectOf } from "../store/layout.ts";
import type { ReadTx } from "../store/ports.ts";
import { restoreHistory } from "../store/restore-point.ts";
import { WriteError } from "../write/errors.ts";
import { tableShape } from "../write/plan.ts";
import { rowEvents } from "../write/reads.ts";
import { readRowRecords } from "../write/row-as-given.ts";
import { recordsInShape } from "../write/switched.ts";

type State = ReturnType<typeof stateFromRecord>;

/** How many row IDs one `backfill_rows/<t>/<f>/<n>` block holds at most (09 §5.5). */
export const BACKFILL_ROWS_PER_BLOCK = 10_000;

/** A number field's value as compared with a bound: its decimal text. */
const numberText = (v: FieldValue): string | undefined =>
  typeof v === "string"
    ? v
    : typeof v === "object" && v !== null && "value" in v
      ? String((v as { value: unknown }).value)
      : undefined;

/**
 * Whether `value`, already in the new shape, leaves field `now` to fill: no value where the field is
 * required, or a value breaking its bounds or its values.
 */
export function needsFill(now: CompiledBaseField, value: FieldValue): boolean {
  if (value === null) return now.required === true;
  const g = now as CompiledBaseField & { min?: string; max?: string; values?: readonly string[] };
  const text = numberText(value);
  if (g.min !== undefined && text !== undefined && compareDecimal(text, g.min) < 0) return true;
  if (g.max !== undefined && text !== undefined && compareDecimal(text, g.max) > 0) return true;
  if (now.type === "enum" && g.values !== undefined && typeof value === "string")
    return !g.values.includes(value);
  return false;
}

/** The fields of `to` a constant fills at this switch. */
function filledFields(to: CompiledBaseTable, map: TableMap): CompiledBaseField[] {
  const ids = new Set(
    [...map.added, ...map.tightened].filter((x) => x.backfill !== undefined).map((x) => x.field),
  );
  return to.fields.filter((f) => ids.has(f.id));
}

/** A dep as a block writes it (09 §3.5). */
const depOut = (d: ItemRef): JsonValue =>
  d.target === "existence"
    ? { event: d.event, existence: d.k }
    : { event: d.event, field: d.target, k: d.k };

/**
 * The `backfill_rows/*` or `backfill/*` blocks of rebuilding table `from` (the version switched
 * from, `fromSv`) as `to` (the one switched to), by path. Empty when nothing is filled.
 */
export async function backfillBlocks(
  tx: ReadTx,
  from: CompiledBaseTable,
  to: CompiledBaseTable,
  map: TableMap,
  fromSv: number,
): Promise<Record<string, JsonValue>> {
  const fields = filledFields(to, map);
  if (fields.length === 0) return {};
  const state = from.time.type === "state";
  // The pending deletions read once, not per entity: the build holds the tenant's write lock, which
  // every confirmation, cancellation and execution of a deletion takes, and writes no deletion event
  // itself, so they do not change while it runs (`pinPendingTargets`).
  pinPendingTargets(tx);
  /** The restore history, read once and only when a stretch needs its givers. */
  let restores: Awaited<ReturnType<typeof restoreHistory>> | undefined;
  /** The definitions the entities' stretches may still be settled by, read once, when needed. */
  let earlier: readonly CompiledBaseTable[] | undefined;
  const { business } = physical(from);
  const kept = from.fields.filter((f) => map.fields.get(f.id)?.op !== "drop");
  const selects = kept.flatMap((f) => selectOf(f).map((s, i) => `${s} AS "v_${f.id}_${i}"`));
  const r = await tx.query<Record<string, unknown>>(
    `SELECT ${state ? "entity_id AS id, valid_from::text AS vf, valid_to::text AS vt" : "row_id AS id"}
       ${selects.length > 0 ? `, ${selects.join(", ")}` : ""}
     FROM ${business}${state ? "" : " WHERE NOT revoked"}
     ORDER BY ${state ? "entity_id, valid_from" : "row_id"}`,
  );
  /** A field's value in a stored row, converted to the new shape (null: none, or a new field). */
  const newValue = (row: Record<string, unknown>, f: CompiledBaseField): FieldValue => {
    const was = from.fields.find((x) => x.id === f.id);
    if (was === undefined) return null;
    const stored = decodeStored(
      was,
      selectOf(was).map((_, i) => row[`v_${was.id}_${i}`]),
    );
    const c = convertFieldValue(map.fields.get(f.id) ?? { op: "keep" }, stored);
    // A value that does not convert fails the build when `apply` converts it; leave it to that.
    return c.ok ? c.value : stored;
  };
  const out: Record<string, JsonValue> = {};
  for (const f of fields) {
    if (!state) {
      const ids = r.rows.filter((x) => needsFill(f, newValue(x, f))).map((x) => x["id"] as string);
      for (let n = 0; n * BACKFILL_ROWS_PER_BLOCK < ids.length; n++)
        out[`backfill_rows/${to.id}/${f.id}/${n}`] = ids.slice(
          n * BACKFILL_ROWS_PER_BLOCK,
          (n + 1) * BACKFILL_ROWS_PER_BLOCK,
        );
      continue;
    }
    // State: the stretches to fill, by entity, adjacent segments run together.
    const stretches: { entity: string; from: string; to: string | null }[] = [];
    for (const x of r.rows) {
      if (!needsFill(f, newValue(x, f))) continue;
      const entity = x["id"] as string;
      const vf = x["vf"] as string;
      const vt = (x["vt"] as string | null) ?? null;
      const last = stretches.at(-1);
      if (last !== undefined && last.entity === entity && last.to === vf) last.to = vt;
      else stretches.push({ entity, from: vf, to: vt });
    }
    let n = 0;
    let loaded: { entity: string; state: State; earlier?: State[] } | undefined;
    for (const s of stretches) {
      if (loaded?.entity !== s.entity) {
        restores ??= await restoreHistory(tx);
        loaded = { entity: s.entity, state: await entityState(tx, from, s.entity, restores) };
      }
      // From the state as read before the switch, in the version switched from: a field this switch
      // drops may define "has a value" there.
      const before = loaded.state;
      const mine = loaded;
      /** The state by the definition the end `p` is a value ↔ no value boundary by; `before` if none. */
      const settledBy = async (p: Parameters<State["hasValueBoundary"]>[0]): Promise<State> => {
        if (before.hasValueBoundary(p, EVERYTHING)) return before;
        restores ??= await restoreHistory(tx);
        earlier ??= definitionsBefore(
          await versionsOfTable(tx, from.id),
          from.id,
          from.physical.table,
          fromSv,
        );
        if (mine.earlier === undefined) {
          mine.earlier = [];
          for (const t of earlier) mine.earlier.push(await entityState(tx, t, s.entity, restores));
        }
        return mine.earlier.find((x) => x.hasValueBoundary(p, EVERYTHING)) ?? before;
      };
      const statedBy = async () => {
        let deps: ItemRef[] = [];
        for (const p of endsOf(storedValid(s.from, s.to)))
          if (p !== null)
            deps = fillSources(await settledBy(p), f.id as FieldId, [{ from: p, to: null }], deps);
        return deps;
      };
      const deps = constantsNamedNow()
        ? endsOf(storedValid(s.from, s.to)).flatMap((p) =>
            p === null ? [] : before.givers(p, f.id as FieldId, EVERYTHING),
          )
        : await statedBy();
      out[`backfill/${to.id}/${f.id}/${n++}`] = {
        entity: s.entity,
        valid: s.to === null ? { from: s.from } : { from: s.from, to: s.to },
        deps: deps.map(depOut),
      };
    }
  }
  return out;
}

/**
 * An entity's state as judge reads it, in the version switched from: its records as the write path
 * reads them (`readRowRecords`), where a deletion touched it the row as the log last gave it
 * (09-event-format §5.7, the latest `restated/<k>`) or the pending deletions' replay, so that the
 * contributions resolving a fill's ends are the ones in effect, as `apply` stored them, not those
 * the records as written name.
 */
async function entityState(
  tx: ReadTx,
  t: CompiledBaseTable,
  entity: string,
  restores: Awaited<ReturnType<typeof restoreHistory>>,
) {
  const shape = tableShape(t);
  const ctx = {
    table: t.id,
    target: { entity: entity as EntityId },
    shape,
    granularity: t.time.type === "state" ? t.time.granularity : "date",
    restores,
  } as const;
  let records: Awaited<ReturnType<typeof readRowRecords>>["records"];
  try {
    ({ records } = await readRowRecords(tx, ctx, entity, await rowEvents(tx, t.id, entity)));
  } catch (e) {
    // An entity this version does not read after a deletion (it left an interval neither readable
    // nor given again): the build fails
    // (`build_failed`, the earlier version current), and the operator's log says where, why and
    // what can be done instead. Recorded nowhere else: the failure event holds the reason only.
    if (e instanceof WriteError && e.detail["reason"] === "not_implemented")
      throw new Error(
        `table ${t.name}, entity ${entity}: a deletion left this entity in a state this version cannot read (${e.message}), so the stretches a constant fills cannot be worked out; the earlier schema version stays current. Switch without the constant backfill (leave the field optional, or its constraint as it was), or after upgrading to a version that reads it.`,
        { cause: e },
      );
    throw e;
  }
  return stateFromRecord(shape, await recordsInShape(tx, t.id, entity, records));
}
