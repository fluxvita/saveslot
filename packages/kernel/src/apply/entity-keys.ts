// The entity key index `entity_keys` (02-architecture §8 «存储格式 v1»;
// docs/zh-CN/process/decisions/table-indexes-format-6.md §3 "内核自己的表"): one row an entity of a
// state table with `entity_key`, so that locating an entity by its key and listing the most
// recently written keys do not read every entity of the table.
//
// What a row holds is what the store holds: its key from the blocks of the entity's creating event
// (`row_origins`) as stored in `content` (a cleared block counts as absent), not as readable while a
// deletion is pending; that is judged when the row is read (../write/keys.ts). The one computation
// here serves `apply` (a row set with its `row_origins` row, recomputed after a tombstone and at a
// switch), the upgrade to format 6, and nothing else: an entity's row is a function of the log, so a
// replay from an empty store gives the same table (K12), and after a tombstone no key text it
// cleared is left in it (K11).
//
// It lives here, not in ../write: `apply` and the upgrade may not import the write path, and the
// write path may import `apply`.

import {
  type CompiledBaseField,
  type CompiledBaseTable,
  canonicalize,
  type FieldId,
  type FieldValue,
  type JcsValue,
  type Seq,
} from "@fluxvita/saveslot-contract-core";
import type { ReadTx } from "../store/ports.ts";
import { versionOps } from "../store/version-ops.ts";
import { keyFields, keyToken } from "./key-fields.ts";
import {
  contentThrough,
  mapsBetween,
  type SlotVersion,
  slotVersions,
  versionAt,
} from "./shapes.ts";

/** A stored key value that does not convert to the latest version's shape: the log at odds. */
export class KeyConversionError extends Error {
  override readonly name = "KeyConversionError";
}

/** An entity's row of `entity_keys` but its `last_rec_from`. */
export interface StoredKey {
  readonly originSeq: Seq;
  /** `keyToken` of the stored values; null when a key field has no stored block. */
  readonly token: string | null;
  /** The stored key fields' values, by field ID, as JCS (`{}` when none is stored). */
  readonly values: string;
}

/**
 * The stored keys of the table's entities (of `only`, when given) that `row_origins` names: from
 * the `fields/<f>/…` blocks of each one's creating event as `content` holds them, the first block of
 * a field giving its value (a key field has one value over the entity's time). A value written
 * before a schema switch is converted to the shape of the slot's latest version `versions` has
 * (07 «确定性转换怎么重放»), as every read of an item's value; one that does not convert throws.
 */
export async function storedKeys(
  tx: ReadTx,
  t: CompiledBaseTable,
  versions: readonly SlotVersion[],
  only?: readonly string[],
): Promise<Map<string, StoredKey>> {
  const fields = keyFields(t);
  const ids = new Set<string>(fields.map((f) => f.id));
  // A direct read of `content`: what the store holds, a block a pending deletion lists included
  // (content-readers.test.ts lists it).
  const r = await tx.query<{
    row_id: string;
    origin_seq: unknown;
    path: string | null;
    body: string | null;
  }>(
    `SELECT o.row_id, o.origin_seq, c.path, c.body FROM row_origins o
     LEFT JOIN content c ON c.seq = o.origin_seq AND c.path LIKE 'fields/%' AND c.body IS NOT NULL
     WHERE o.table_id = $1 ${only === undefined ? "" : "AND o.row_id = ANY($2)"}
     ORDER BY o.row_id, c.path`,
    only === undefined ? [t.id] : ([t.id, [...only]] as never),
  );
  const now = versions.at(-1)?.sv;
  const shaped = (seq: Seq, f: FieldId, v: FieldValue): FieldValue => {
    if (now === undefined || v === null) return v;
    const c = contentThrough(mapsBetween(versions, t.id, versionAt(versions, seq), now), f, {
      kind: "value",
      value: v,
    });
    if (!c.ok)
      throw new KeyConversionError(
        `a key of ${f} from event ${seq} does not convert to version ${now} (${c.why})`,
      );
    return c.content !== null && c.content.kind === "value" ? c.content.value : v;
  };
  const found = new Map<string, { seq: Seq; key: Record<FieldId, FieldValue> }>();
  for (const x of r.rows) {
    const seq = Number(x.origin_seq) as Seq;
    const had = found.get(x.row_id) ?? { seq, key: {} };
    found.set(x.row_id, had);
    if (x.path === null || x.body === null) continue;
    const [, f] = x.path.split("/");
    if (f === undefined || !ids.has(f) || Object.hasOwn(had.key, f)) continue;
    const block = JSON.parse(x.body) as { value?: FieldValue };
    had.key[f as FieldId] = shaped(seq, f as FieldId, block.value ?? null);
  }
  const out = new Map<string, StoredKey>();
  for (const [entity, { seq, key }] of found) {
    out.set(entity, {
      originSeq: seq,
      token: fields.every((f) => Object.hasOwn(key, f.id)) ? keyToken(t, key) : null,
      values: canonicalize(key as JcsValue),
    });
  }
  return out;
}

/** The versions that took effect of the slot table `table` is in (none when it is in none). */
export async function versionsOfTable(tx: ReadTx, table: string): Promise<SlotVersion[]> {
  const r = await tx.query<{ slot_id: string }>(
    "SELECT slot_id FROM catalog WHERE table_id = $1 LIMIT 1",
    [table],
  );
  const slot = r.rows[0]?.slot_id;
  return slot === undefined ? [] : slotVersions(tx, slot);
}

/**
 * SQL for an entity's `last_rec_from` (`entity` an SQL expression of its ID) from version table
 * `<physical>__ver`: the operation of its `ver` (../store/version-ops.ts, the definition reads and
 * `existing_keys` have always used), 0 when no cell gives one, so that an entity with no cell comes
 * last in `last_rec_from DESC`.
 */
export function lastRecFromSql(physical: string, entity: string): string {
  const { where, op } = versionOps("v");
  return `COALESCE((SELECT max(${op}) FROM "${physical}__ver" v
     WHERE v.row_id = ${entity} AND ${where}), 0)`;
}

/**
 * Sets the rows of `entities` (all the table's, when absent) from the table's stored keys, their
 * `last_rec_from` from `physical`'s version table: what `apply` does with a `row_origins` row and at
 * a switch that rebuilds the table, and what the upgrade to format 6 does for every keyed table. An
 * entity `row_origins` does not name gets no row.
 */
export async function setEntityKeys(
  tx: ReadTx,
  t: CompiledBaseTable,
  physical: string,
  versions: readonly SlotVersion[],
  entities?: readonly string[],
): Promise<void> {
  for (const [entity, k] of await storedKeys(tx, t, versions, entities)) {
    await tx.query(
      `INSERT INTO entity_keys (entity_id, table_id, key_token, key_values, origin_seq, last_rec_from)
       VALUES ($1, $2, $3, $4, $5, ${lastRecFromSql(physical, "$1")})
       ON CONFLICT (entity_id) DO UPDATE SET table_id = EXCLUDED.table_id,
         key_token = EXCLUDED.key_token, key_values = EXCLUDED.key_values,
         origin_seq = EXCLUDED.origin_seq, last_rec_from = EXCLUDED.last_rec_from`,
      [entity, t.id, k.token, k.values, k.originSeq],
    );
  }
}

/** Sets `last_rec_from` of `entity` (all the table's entities, when absent) again. */
export async function setLastRecFrom(
  tx: ReadTx,
  table: string,
  physical: string,
  entity?: string,
): Promise<void> {
  await tx.query(
    `UPDATE entity_keys e SET last_rec_from = ${lastRecFromSql(physical, "e.entity_id")}
     WHERE e.table_id = $1${entity === undefined ? "" : " AND e.entity_id = $2"}`,
    entity === undefined ? [table] : [table, entity],
  );
}

/**
 * After a tombstone cleared `positions` (../log `clearBlocks`), in the same transaction: the key
 * of every entity whose creating event had a key field's block cleared is computed again from what
 * is stored, so the table holds no text the tombstone cleared, as a replay from an empty store
 * gives it (02-architecture §8 «存储格式 v1», the `entity_keys` row). The applying of
 * `deletion.executed` must call it with the blocks it clears.
 */
export async function entityKeysAfterClear(
  tx: ReadTx,
  positions: readonly { readonly seq: Seq; readonly path: string }[],
): Promise<void> {
  const seqs = [
    ...new Set(positions.filter((p) => p.path.startsWith("fields/")).map((p) => p.seq)),
  ];
  if (seqs.length === 0) return;
  // The creating events cleared, by their target (`events.target_row`), each entity by its key.
  const hit = await tx.query<{ entity_id: string; table_id: string }>(
    `SELECT k.entity_id, k.table_id FROM events ev
     JOIN entity_keys k ON k.entity_id = ev.target_row AND k.origin_seq = ev.seq
     WHERE ev.seq = ANY($1) ORDER BY k.entity_id`,
    [seqs] as never,
  );
  const byTable = new Map<string, string[]>();
  for (const x of hit.rows)
    byTable.set(x.table_id, [...(byTable.get(x.table_id) ?? []), x.entity_id]);
  for (const [table, entities] of byTable) {
    const versions = await versionsOfTable(tx, table);
    // The table as the latest version that has it defines it: the current one, or the version it
    // was retired at.
    const t = versions
      .map((v) => v.compiled.tables.find((x) => x.id === table))
      .filter((x): x is CompiledBaseTable => x?.kind === "base")
      .at(-1);
    if (t === undefined) throw new Error(`no definition of table ${table} with entity keys`);
    for (const [entity, k] of await storedKeys(tx, t, versions, entities)) {
      await tx.query(
        "UPDATE entity_keys SET key_token = $2, key_values = $3 WHERE entity_id = $1",
        [entity, k.token, k.values],
      );
    }
  }
}
