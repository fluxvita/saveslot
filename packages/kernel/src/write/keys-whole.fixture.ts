// The key lookups as they were before the entity key index (./keys.ts; decisions/
// table-indexes-format-6.md §3 "内核自己的表"): each one reads the creating events of the whole
// table through `READABLE_CONTENT`, and the latest writes by aggregating the whole version table.
// Kept as the reference the index is compared with (store-pglite entity-keys.test.ts,
// write-entity-key.test.ts, format-6-upgrade.test.ts).

import {
  type CompiledBaseTable,
  canonicalize,
  type EntityId,
  type FieldId,
  type FieldValue,
  type JcsValue,
  type Seq,
} from "@fluxvita/saveslot-contract-core";
import { foldKey, type Match, matchKey } from "@fluxvita/saveslot-schema-core/request";
import { versionsOfTable } from "../apply/entity-keys.ts";
import { mapsBetween, versionAt } from "../apply/shapes.ts";
import type { ReadTx } from "../store/ports.ts";
import { READABLE_CONTENT } from "../store/readable-content.ts";
import { rowVer, versionOps } from "../store/version-ops.ts";
import {
  type EntityKeyText,
  type KeyValues,
  keyFields,
  keyText,
  keyToken,
  SIMILAR_MAX,
  SIMILAR_SCOPE,
  type SimilarKey,
} from "./keys.ts";
import { convertedOrInconsistent } from "./switched.ts";

/** The key of each entity of the table (or of `only`), from the event that created it. */
export async function tableKeys(
  tx: ReadTx,
  t: CompiledBaseTable,
  only?: EntityId,
): Promise<Map<EntityId, KeyValues>> {
  const ids = new Set<string>(keyFields(t).map((f) => f.id));
  const r = await tx.query<{ row_id: string; path: string; body: string; origin_seq: unknown }>(
    `SELECT o.row_id, c.path, c.body, o.origin_seq FROM row_origins o
     JOIN ${READABLE_CONTENT} c ON c.seq = o.origin_seq AND c.body IS NOT NULL AND c.path LIKE 'fields/%'
     WHERE o.table_id = $1 ${only === undefined ? "" : "AND o.row_id = $2"} ORDER BY o.row_id, c.path`,
    only === undefined ? [t.id] : [t.id, only],
  );
  // A key written before a schema switch is in the shape of its version: converted to the current
  // one (07 «How deterministic conversions are replayed»), as every read of an item's value.
  const versions = r.rows.length === 0 ? [] : await versionsOfTable(tx, t.id);
  const now = versions.at(-1)?.sv;
  const shaped = (seq: number, f: FieldId, v: FieldValue): FieldValue => {
    if (now === undefined || v === null) return v;
    const c = convertedOrInconsistent(
      mapsBetween(versions, t.id, versionAt(versions, seq as Seq), now),
      f,
      { kind: "value", value: v },
      `a key of ${f} from event ${seq} to version ${now}`,
    );
    return c !== null && c.kind === "value" ? c.value : v;
  };

  const out = new Map<EntityId, Record<FieldId, FieldValue>>();
  for (const x of r.rows) {
    const [, f] = x.path.split("/");
    if (f === undefined || !ids.has(f)) continue;
    const key = out.get(x.row_id as EntityId) ?? {};
    // A key field has one value over the entity's time: the first item gives it.
    if (!Object.hasOwn(key, f)) {
      const block = JSON.parse(x.body) as { value?: FieldValue };
      key[f as FieldId] = shaped(Number(x.origin_seq), f as FieldId, block.value ?? null);
    }
    out.set(x.row_id as EntityId, key);
  }
  return out;
}

export async function entitiesByKeyWhole(
  tx: ReadTx,
  t: CompiledBaseTable,
  key: KeyValues,
): Promise<EntityId[]> {
  const token = keyToken(t, key);
  return [...(await tableKeys(tx, t))].filter(([, k]) => keyToken(t, k) === token).map(([e]) => e);
}

export async function keyOfWhole(
  tx: ReadTx,
  t: CompiledBaseTable,
  entity: EntityId,
): Promise<KeyValues | undefined> {
  return (await tableKeys(tx, t)).get(entity);
}

/** The table's stored entities by their latest write, and those with a value, read whole. */
async function snapshotWhole(tx: ReadTx, t: CompiledBaseTable) {
  const name = t.physical.table;
  const stored = await tableKeys(tx, t);
  // Each entity's ver as reads define it (01-objects «The version mark ver»: its cells' versions and the
  // deletions that changed it, cell or not), one entity at a time; 0 when nothing gives one.
  const { where } = versionOps("v", name);
  const at = new Map<string, number>();
  for (const entity of stored.keys()) {
    const r = await tx.query<{ at: unknown }>(
      `SELECT ${rowVer("v", name, "$1")} AS at FROM "${name}__ver" v WHERE v.row_id = $1 AND ${where}`,
      [entity],
    );
    at.set(entity, Number(r.rows[0]?.at ?? 0));
  }
  const valued = new Set(
    (await tx.query<{ id: string }>(`SELECT DISTINCT entity_id AS id FROM "${name}"`)).rows.map(
      (x) => x.id,
    ),
  );
  const byRecency = [...stored]
    .map(([entity, key]) => ({ entity, key, at: at.get(entity) ?? 0 }))
    .sort((a, b) => b.at - a.at || (a.entity < b.entity ? -1 : a.entity > b.entity ? 1 : 0));
  return { byRecency, keyOf: stored, valued };
}

export async function existingKeysWhole(
  tx: ReadTx,
  t: CompiledBaseTable,
  limit: number,
): Promise<EntityKeyText[]> {
  return (await snapshotWhole(tx, t)).byRecency.slice(0, limit).map((x) => keyText(t, x.key));
}

export async function similarKeysWhole(
  tx: ReadTx,
  t: CompiledBaseTable,
  key: KeyValues,
  here: readonly {
    readonly entity: EntityId;
    readonly key?: KeyValues;
    readonly revoked: boolean;
  }[] = [],
): Promise<SimilarKey[]> {
  const fields = keyFields(t);
  if (!fields.some((f) => f.type === "text")) return [];
  const snap = await snapshotWhole(tx, t);
  const mine = new Set(here.map((x) => x.entity as string));
  const all: { entity: EntityId; key: KeyValues; at: number; revoked: boolean }[] = [];
  here.forEach((x, i) => {
    const k = x.key ?? snap.keyOf.get(x.entity);
    if (k !== undefined)
      all.push({ entity: x.entity, key: k, at: Number.MAX_SAFE_INTEGER - i, revoked: x.revoked });
  });
  for (const x of snap.byRecency) {
    if (all.length >= SIMILAR_SCOPE) break;
    if (mine.has(x.entity)) continue;
    all.push({ ...x, revoked: !snap.valued.has(x.entity) });
  }
  all.splice(SIMILAR_SCOPE);
  const LEVEL: Record<Match, number> = { fold: 0, affix: 1, edit: 2 };
  const found = all.flatMap((x) => {
    const m = matchKey(
      fields.map((f) => {
        const a = key[f.id] ?? null;
        const b = x.key[f.id] ?? null;
        return f.type === "text" && typeof a === "string" && typeof b === "string"
          ? { text: true as const, a, b, folded: { a: foldKey(a), b: foldKey(b) } }
          : {
              text: false as const,
              equal: canonicalize(a as JcsValue) === canonicalize(b as JcsValue),
            };
      }),
    );
    return m === undefined ? [] : [{ ...x, ...m }];
  });
  return found
    .sort(
      (a, b) =>
        LEVEL[a.match] - LEVEL[b.match] ||
        a.distance - b.distance ||
        b.at - a.at ||
        (a.entity < b.entity ? -1 : a.entity > b.entity ? 1 : 0),
    )
    .slice(0, SIMILAR_MAX)
    .map((x) => ({
      key: keyText(t, x.key),
      match: x.match,
      ...(x.revoked ? { revoked: true as const } : {}),
    }));
}
