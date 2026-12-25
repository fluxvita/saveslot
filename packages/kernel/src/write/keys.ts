// Entities of a state table by their natural key (03-data-model/05-time «Writing by entity_key»;
// 04-contract §5.1). An entity's key is what the `write.base` that created it gave its key fields:
// every entity of a table with `entity_key` is created by key (an insert is refused there), key
// fields cannot change, and `row_origins` names the creating event. The version table is not a
// source of keys (an entity created and revoked by one request lays no key cell, the cells being
// those of the operation's end).
//
// Keys compare by their values' tokens: the values are normalized (10 «Criteria for the same value»), so equal tokens
// are the same value (decimals rounded to the field's scale, quantities in the field's unit, text in
// NFC, a zoned date-time as its instant and zone).
//
// Keys are read from the entity key index `entity_keys` (02-architecture §8 «Storage format v1»), which
// `apply` keeps from the blocks of each creating event as the store holds them: locating by a key
// goes by the hash of its token, the latest written by `last_ver`, so neither grows with the
// table. A deletion still pending is judged here, as the blocks are read everywhere else
// (`READABLE_CONTENT`): a key field whose block a pending deletion lists has no value, so its
// entity holds no key a lookup gives, and one with no key field readable is left out of the keys
// listed, taking no place. A request reads each answer once when it passes a `KeyCache` (the store
// does not change while a request is judged).

import {
  type CompiledBaseTable,
  canonicalize,
  type EntityId,
  type FieldId,
  type FieldValue,
  type JcsValue,
  type TableId,
} from "@fluxvita/saveslot-contract-core";
import { foldKey, type Match, matchKey } from "@fluxvita/saveslot-schema-core/request";
import { keyFields, keyToken } from "../apply/key-fields.ts";
import {
  chooseHolder,
  type Located,
  type ValuedCache,
  valuedOf,
  type WrittenHere,
} from "../pending/key-holder.ts";
import type { NormalizedField } from "../request/index.ts";
import type { ReadTx } from "../store/ports.ts";
import { readableContentOf } from "../store/readable-content.ts";
import { zonedText } from "../time/index.ts";

export type { WrittenHere };
export { keyFields, keyToken };

export type EntityKey = Readonly<Record<FieldId, NormalizedField>>;
export type KeyValues = Readonly<Record<FieldId, FieldValue>>;

/** A key as shown to the caller (04-contract-types `EntityKeyText`): one field's text, or by name. */
export type EntityKeyText = string | Readonly<Record<string, string>>;

/** A row of `entity_keys` as read. */
interface IndexRow {
  readonly entity_id: string;
  readonly origin_seq: unknown;
  readonly key_values: string;
  readonly last_ver: unknown;
}

/**
 * The readable keys of index rows: each one's stored values but those of a key field no block of
 * its creating event is readable for (a pending deletion lists it). An entity with no key field
 * readable has none (absent from the map).
 */
async function readableKeys(
  tx: ReadTx,
  t: CompiledBaseTable,
  rows: readonly IndexRow[],
): Promise<Map<EntityId, KeyValues>> {
  const out = new Map<EntityId, KeyValues>();
  if (rows.length === 0) return out;
  const ids = new Set<string>(keyFields(t).map((f) => f.id));
  const bySeq = new Map(rows.map((x) => [Number(x.origin_seq), x]));
  const r = await tx.query<{ seq: unknown; path: string }>(
    `SELECT c.seq, c.path FROM ${readableContentOf("$1", "x.path LIKE 'fields/%'")} c
     WHERE c.body IS NOT NULL`,
    [[...bySeq.keys()]] as never,
  );
  const readable = new Map<string, Set<string>>();
  for (const x of r.rows) {
    const row = bySeq.get(Number(x.seq));
    const [, f] = x.path.split("/");
    if (row === undefined || f === undefined || !ids.has(f)) continue;
    const set = readable.get(row.entity_id) ?? new Set<string>();
    set.add(f);
    readable.set(row.entity_id, set);
  }
  for (const x of rows) {
    const fields = readable.get(x.entity_id);
    if (fields === undefined) continue;
    const stored = JSON.parse(x.key_values) as Record<FieldId, FieldValue>;
    const key = Object.fromEntries(
      Object.entries(stored).filter(([f]) => fields.has(f)),
    ) as KeyValues;
    if (Object.keys(key).length > 0) out.set(x.entity_id as EntityId, key);
  }
  return out;
}

/**
 * The entities holding this key: one at most, but after a cancelled deletion (`chooseHolder`). With a
 * cache, as the store was when the request first looked the key up: entities the request creates
 * are the caller's to look up.
 */
export async function entitiesByKey(
  tx: ReadTx,
  t: CompiledBaseTable,
  key: KeyValues,
  cache?: KeyCache,
): Promise<EntityId[]> {
  const token = keyToken(t, key);
  const had = cache?.holders.get(`${t.id} ${token}`);
  if (had !== undefined) return [...had];
  // The hash first, for the index; the token itself, so a collision misjudges nothing.
  const r = await tx.query<IndexRow>(
    `SELECT entity_id, origin_seq, key_values, last_ver FROM entity_keys
     WHERE table_id = $1 AND saveslot_text_sha256(key_token) = saveslot_text_sha256($2)
       AND key_token = $2
     ORDER BY entity_id`,
    [t.id, token],
  );
  // A holder has every key field readable: one a pending deletion lists holds no key.
  const keys = await readableKeys(tx, t, r.rows);
  const held = r.rows
    .map((x) => x.entity_id as EntityId)
    .filter((e) => {
      const k = keys.get(e);
      return k !== undefined && keyToken(t, k) === token;
    });
  cache?.holders.set(`${t.id} ${token}`, held);
  return [...held];
}

/** The entity `key` locates among those of the store (`entitiesByKey`, `chooseHolder`). */
export async function locateByKey(
  tx: ReadTx,
  t: CompiledBaseTable,
  key: KeyValues,
  cache?: KeyCache,
  here?: WrittenHere,
): Promise<Located> {
  return chooseHolder(tx, t, await entitiesByKey(tx, t, key, cache), cache, here);
}

/** Keys several entities with a value hold (04-contract-types `ResolveResult.cancelled.same_key`). */
export interface SameKey {
  readonly table: string;
  readonly key: EntityKeyText;
  readonly entities: readonly EntityId[];
}

/** Of the keys of `entities` of the table, those that locate none of their holders. */
export async function sameKeysOf(
  tx: ReadTx,
  t: CompiledBaseTable,
  entities: readonly string[],
): Promise<SameKey[]> {
  if (keyFields(t).length === 0) return [];
  const out = new Map<string, SameKey>();
  const cache = createKeyCache();
  for (const key of (await keysOf(tx, t, entities)).values()) {
    const at = await locateByKey(tx, t, key, cache);
    if (at.shared !== undefined)
      out.set(keyToken(t, key), { table: t.name, key: keyText(t, key), entities: at.shared });
  }
  return [...out.values()];
}

/** An entity's key, as readable (none when no key field is, or it is no entity of the table). */
export async function keyOf(
  tx: ReadTx,
  t: CompiledBaseTable,
  entity: EntityId,
): Promise<KeyValues | undefined> {
  return (await keysOf(tx, t, [entity])).get(entity);
}

/** The readable keys of `entities` of the table. */
async function keysOf(
  tx: ReadTx,
  t: CompiledBaseTable,
  entities: readonly string[],
): Promise<Map<EntityId, KeyValues>> {
  if (entities.length === 0) return new Map();
  const r = await tx.query<IndexRow>(
    `SELECT entity_id, origin_seq, key_values, last_ver FROM entity_keys
     WHERE table_id = $1 AND entity_id = ANY($2)`,
    [t.id, [...entities]] as never,
  );
  return readableKeys(tx, t, r.rows);
}

/** A key value as text a caller can write back. */
function valueText(v: FieldValue): string {
  if (v === null) return "";
  if (typeof v === "boolean") return String(v);
  // As every value goes out (../time `zonedText`): written back, it names the same instant.
  if (typeof v === "object" && "instant" in v) return zonedText(v.instant, v.zone);
  if (typeof v === "object" && "unit" in v) return `${v.value} ${v.unit}`;
  return String(v);
}

/** A key as shown to the caller: one field's text, or each field's by name. */
export function keyText(t: CompiledBaseTable, key: KeyValues): EntityKeyText {
  const fields = keyFields(t);
  const [one] = fields;
  if (fields.length === 1 && one !== undefined) return valueText(key[one.id] ?? null);
  return Object.fromEntries(fields.map((f) => [f.name, valueText(key[f.id] ?? null)]));
}

/**
 * The table's entity keys, at most `limit`, the latest written first (by the latest operation that
 * gave the entity a version, 0 for one with no cell), then by entity ID; entities revoked as a
 * whole included (05-time: the entity and its key stay).
 */
export async function existingKeys(
  tx: ReadTx,
  t: CompiledBaseTable,
  limit: number,
  cache: KeyCache = createKeyCache(),
): Promise<EntityKeyText[]> {
  return (await recent(tx, t, limit, cache)).map((x) => keyText(t, x.key));
}

/**
 * Entities compared for `similar_keys`, the most recently written first (10 «Comparison range», initial
 * value).
 */
export const SIMILAR_SCOPE = 5000;
/** `similar_keys` given at most. */
export const SIMILAR_MAX = 5;

/** A key written alike (04-contract-types `OpResult.similar_keys`). */
export interface SimilarKey {
  readonly key: EntityKeyText;
  readonly match: Match;
  readonly revoked?: true;
}

/** A stored entity with its readable key, and its latest write. */
interface Recent {
  readonly entity: EntityId;
  readonly key: KeyValues;
  readonly at: number;
}

/** What a request has read of a table's latest written keys. */
interface RecentRead {
  /** The first of them in order, every one with a key field readable. */
  readonly list: readonly Recent[];
  /** There are no more. */
  readonly all: boolean;
}

/**
 * What a request reads of the store's keys once and keeps (the store does not change while a
 * request is judged: its own writes come in apart, as `here` or the caller's own map): the holders
 * of each key looked up (`holders`), each table's latest written keys as far as read (`recent`),
 * whether an entity has a value (`valued`), and each text folded (`foldKey`).
 */
export interface KeyCache extends ValuedCache {
  readonly holders: Map<string, readonly EntityId[]>;
  readonly recent: Map<TableId, RecentRead>;
  readonly folded: Map<string, readonly number[]>;
}

export const createKeyCache = (): KeyCache => ({
  holders: new Map(),
  recent: new Map(),
  valued: new Map(),
  folded: new Map(),
});

/**
 * The table's first `n` stored entities by their latest write (`last_ver DESC`, then entity
 * ID), each with its readable key; one with no key field readable (a pending deletion lists them
 * all, or a tombstone cleared them all) is passed over and the next one taken in its place. Read
 * by pages of the index `(table_id, last_ver DESC, entity_id)`.
 */
async function recent(
  tx: ReadTx,
  t: CompiledBaseTable,
  n: number,
  cache: KeyCache,
): Promise<readonly Recent[]> {
  const had = cache.recent.get(t.id);
  if (had !== undefined && (had.all || had.list.length >= n)) return had.list.slice(0, n);
  const list: Recent[] = [];
  let after: { at: number; entity: string } | undefined;
  let all = false;
  while (list.length < n) {
    const page = n - list.length + 16;
    const r = await tx.query<IndexRow>(
      `SELECT entity_id, origin_seq, key_values, last_ver FROM entity_keys
       WHERE table_id = $1 AND key_values <> '{}'
         ${after === undefined ? "" : "AND (last_ver < $3 OR (last_ver = $3 AND entity_id > $4))"}
       ORDER BY last_ver DESC, entity_id LIMIT $2`,
      after === undefined ? [t.id, page] : [t.id, page, after.at, after.entity],
    );
    const keys = await readableKeys(tx, t, r.rows);
    for (const x of r.rows) {
      const key = keys.get(x.entity_id as EntityId);
      if (key !== undefined)
        list.push({ entity: x.entity_id as EntityId, key, at: Number(x.last_ver) });
    }
    const last = r.rows.at(-1);
    if (r.rows.length < page || last === undefined) {
      all = true;
      break;
    }
    after = { at: Number(last.last_ver), entity: last.entity_id };
  }
  const read = { list, all };
  cache.recent.set(t.id, read);
  return list.slice(0, n);
}

function foldedOf(s: string, cache: KeyCache): readonly number[] {
  let f = cache.folded.get(s);
  if (f === undefined) {
    f = foldKey(s);
    cache.folded.set(s, f);
  }
  return f;
}

/**
 * The table's keys written like `key` (10-types-and-units «Similar keys», `keymatch@1`): of its entities,
 * the most recently written `SIMILAR_SCOPE`, revoked ones included and marked; at most
 * `SIMILAR_MAX`, by level, distance, latest write, entity ID. None for a key without a `text` field.
 *
 * As at the write (04-contract-types: worked out from the state at that moment): `here` are the
 * entities this request's earlier ops gave a new version, the latest first; they are the most
 * recent of all.
 * `revoked` is the entity having a value at no point at that moment (a revoke of the whole, or
 * revokes over every stretch it had a value), the same as a stored entity with no row in the
 * business table; the caller reads it off the entity's state in the request. `key`: one this
 * request created, not stored yet.
 */
export async function similarKeys(
  tx: ReadTx,
  t: CompiledBaseTable,
  key: KeyValues,
  here: readonly {
    readonly entity: EntityId;
    readonly key?: KeyValues;
    readonly revoked: boolean;
  }[],
  cache: KeyCache,
): Promise<SimilarKey[]> {
  const fields = keyFields(t);
  if (!fields.some((f) => f.type === "text")) return [];
  const mine = new Set(here.map((x) => x.entity as string));
  const stored = await keysOf(
    tx,
    t,
    here.filter((x) => x.key === undefined).map((x) => x.entity),
  );
  const all: { entity: EntityId; key: KeyValues; at: number; revoked: boolean }[] = [];
  here.forEach((x, i) => {
    const k = x.key ?? stored.get(x.entity);
    if (k !== undefined)
      all.push({ entity: x.entity, key: k, at: Number.MAX_SAFE_INTEGER - i, revoked: x.revoked });
  });
  // The stored entities after them, but this request's own, up to the scope.
  const room = SIMILAR_SCOPE - all.length;
  if (room > 0) {
    const others = (await recent(tx, t, room + mine.size, cache))
      .filter((x) => !mine.has(x.entity))
      .slice(0, room);
    const valued = await valuedOf(
      tx,
      t,
      others.map((x) => x.entity),
      cache,
    );
    for (const x of others) all.push({ ...x, revoked: !valued.has(x.entity) });
  }
  all.splice(SIMILAR_SCOPE);
  const LEVEL: Record<Match, number> = { fold: 0, affix: 1, edit: 2 };
  const found = all.flatMap((x) => {
    const m = matchKey(
      fields.map((f) => {
        const a = key[f.id] ?? null;
        const b = x.key[f.id] ?? null;
        return f.type === "text" && typeof a === "string" && typeof b === "string"
          ? { text: true as const, a, b, folded: { a: foldedOf(a, cache), b: foldedOf(b, cache) } }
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
