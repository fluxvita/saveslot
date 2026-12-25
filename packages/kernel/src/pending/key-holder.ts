// The entity a key locates when several hold it (05-time «Writing by `entity_key`»), one rule for the
// writes, revokes and premises (write/) and for `history` (read/).

import type { CompiledBaseTable, EntityId } from "@fluxvita/saveslot-contract-core";
import type { ReadTx } from "../store/ports.ts";

/** Whether an entity has a value in the store, by table and entity, as a request read it. */
export interface ValuedCache {
  readonly valued: Map<string, boolean>;
}

/**
 * Whether each of `entities` (of the table) has a value over some stretch: a row in the business
 * table. One that has none is revoked as a whole, or over every stretch it had a value.
 */
export async function valuedOf(
  tx: ReadTx,
  t: CompiledBaseTable,
  entities: readonly string[],
  cache: ValuedCache,
): Promise<ReadonlySet<string>> {
  const name = t.physical.table;
  if (!/^t[1-9][0-9]{0,8}$/.test(t.id) || !new RegExp(`^t_${t.id}_v[1-9][0-9]{0,8}$`).test(name)) {
    throw new Error(`not a physical table name: ${JSON.stringify(name)}`);
  }
  const unknown = entities.filter((e) => !cache.valued.has(`${t.id} ${e}`));
  if (unknown.length > 0) {
    const r = await tx.query<{ id: string }>(
      `SELECT DISTINCT entity_id AS id FROM "${name}" WHERE entity_id = ANY($1)`,
      [unknown] as never,
    );
    const yes = new Set(r.rows.map((x) => x.id));
    for (const e of unknown) cache.valued.set(`${t.id} ${e}`, yes.has(e));
  }
  return new Set(entities.filter((e) => cache.valued.get(`${t.id} ${e}`) === true));
}

/** What a request's earlier ops left of an entity they gave a new version; the latest written last. */
export type WrittenHere = ReadonlyMap<EntityId, { readonly revoked: boolean }>;

/** The entity a key locates, none, or several between which the caller has to choose. */
export type Located =
  | { readonly entity?: EntityId; readonly shared?: undefined }
  | { readonly shared: readonly EntityId[] };

/**
 * Of the entities holding one key, the one it locates (05-time «Writing by `entity_key`»). Two hold
 * one only after a deletion was cancelled whose key was written again meanwhile: the only one with
 * a value; none with one, the one with the latest version (a cancellation gives the entities it
 * brings back one too: not always the last written); several with one, none is chosen. `here`: as the
 * request's earlier ops left them.
 */
export async function chooseHolder(
  tx: ReadTx,
  t: CompiledBaseTable,
  held: readonly EntityId[],
  cache: ValuedCache = { valued: new Map() },
  here: WrittenHere = new Map(),
): Promise<Located> {
  const [one] = held;
  if (one === undefined) return {};
  if (held.length === 1) return { entity: one };
  const stored = await valuedOf(tx, t, held, cache);
  const valued = held.filter((e) => {
    const w = here.get(e);
    return w === undefined ? stored.has(e) : !w.revoked;
  });
  const [only] = valued;
  if (only !== undefined) return valued.length === 1 ? { entity: only } : { shared: valued };
  const last = [...here.keys()].filter((e) => held.includes(e)).at(-1);
  if (last !== undefined) return { entity: last };
  const r = await tx.query<{ entity_id: string }>(
    "SELECT entity_id FROM entity_keys WHERE entity_id = ANY($1) ORDER BY last_ver DESC, entity_id LIMIT 1",
    [[...held]] as never,
  );
  return { entity: (r.rows[0]?.entity_id ?? one) as EntityId };
}
