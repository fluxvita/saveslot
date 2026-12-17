// The entity key index `entity_keys` (02-architecture §8 «Storage format v1»;
// docs/zh-CN/process/decisions/table-indexes-format-6.md §3 "内核自己的表"): one row an entity of a
// state table with `entity_key`, so that locating an entity by its key and listing the most
// recently written keys do not read every entity of the table.
//
// What a row holds is what the store holds: its key from the blocks of the entity's creating event
// (`row_origins`) as stored in `log_content` (a cleared block counts as absent), not as readable while a
// deletion is pending; that is judged when the row is read (../write/keys.ts). The one computation
// here serves `apply` (a row set with its `row_origins` row, recomputed after a tombstone and at a
// switch), the upgrade to format 6, and nothing else: an entity's row is a function of the log, so a
// replay from an empty store gives the same table (K12), and after a tombstone no key text it
// cleared is left in it (K11).
//
// It lives here, not in ../write: `apply` and the upgrade may not import the write path, and the
// write path may import `apply`.

import {
  type CompiledBaseTable,
  canonicalize,
  type FieldId,
  type FieldValue,
  type JcsValue,
  type Seq,
} from "@fluxvita/saveslot-contract-core";
import type { ReadTx } from "../store/ports.ts";
import { rowVer, versionOps } from "../store/version-ops.ts";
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

/** An entity's row of `entity_keys` but its `last_ver`. */
export interface StoredKey {
  readonly originSeq: Seq;
  /** `keyToken` of the stored values; null when a key field has no stored block. */
  readonly token: string | null;
  /** The stored key fields' values, by field ID, as JCS (`{}` when none is stored). */
  readonly values: string;
}

/**
 * The versions a stored key may need converting through: those of the table's slot, read only when
 * a key was written before the latest switch (`latestSwitch`); a key written since is in the latest
 * version's shape already, as every creation in the current version is.
 */
export interface KeyVersions {
  readonly latestSwitch: Seq | undefined;
  readonly all: () => Promise<readonly SlotVersion[]>;
}

/** `KeyVersions` of versions already read. */
export const keyVersionsFrom = (versions: readonly SlotVersion[]): KeyVersions => ({
  latestSwitch: versions.at(-1)?.switchedSeq,
  all: async () => versions,
});

/** `KeyVersions` of the slot table `table` is in: one small read, the versions themselves later. */
export async function keyVersionsOf(tx: ReadTx, table: string): Promise<KeyVersions> {
  const r = await tx.query<{ slot_id: string; latest: unknown }>(
    `SELECT c.slot_id, (SELECT max(v.switched_seq) FROM schema_versions v
       WHERE v.slot_id = c.slot_id AND v.state IN ('current', 'retired')) AS latest
     FROM catalog c WHERE c.table_id = $1 LIMIT 1`,
    [table],
  );
  const row = r.rows[0];
  if (row === undefined) return keyVersionsFrom([]);
  let read: Promise<SlotVersion[]> | undefined;
  return {
    latestSwitch: row.latest === null ? undefined : (Number(row.latest) as Seq),
    all: () => {
      read ??= slotVersions(tx, row.slot_id);
      return read;
    },
  };
}

/**
 * The stored keys of the table's entities (of `only`, when given) that `row_origins` names: from
 * the key fields' `fields/<f>/…` blocks of each one's creating event as `log_content` holds them, the
 * first block of a field giving its value (a key field has one value over the entity's time). A
 * value written before a schema switch is converted to the shape of the slot's latest version
 * (07 «How deterministic conversions are replayed»), as every read of an item's value; one that does not convert throws
 * `KeyConversionError`.
 */
export async function storedKeys(
  tx: ReadTx,
  t: CompiledBaseTable,
  versions: KeyVersions,
  only?: readonly string[],
): Promise<Map<string, StoredKey>> {
  const fields = keyFields(t);
  const ids = new Set<string>(fields.map((f) => f.id));
  // A direct read of `log_content`: what the store holds, a block a pending deletion lists included
  // (content-readers.test.ts lists it). The key fields' blocks only: other fields may hold long
  // texts.
  const r = await tx.query<{
    row_id: string;
    origin_seq: unknown;
    path: string | null;
    body: string | null;
  }>(
    `SELECT o.row_id, o.origin_seq, c.path, c.body FROM row_origins o
     LEFT JOIN log_content c ON c.seq = o.origin_seq AND c.path LIKE ANY($2) AND c.body IS NOT NULL
     WHERE o.table_id = $1 ${only === undefined ? "" : "AND o.row_id = ANY($3)"}
     ORDER BY o.row_id, c.path`,
    [
      t.id,
      fields.map((f) => `fields/${f.id}/%`),
      ...(only === undefined ? [] : [[...only]]),
    ] as never,
  );
  const latest = versions.latestSwitch;
  const older = r.rows.some(
    (x) => x.body !== null && latest !== undefined && Number(x.origin_seq) < latest,
  );
  const all = older ? await versions.all() : [];
  const now = all.at(-1)?.sv;
  const shaped = (seq: Seq, f: FieldId, v: FieldValue): FieldValue => {
    if (now === undefined || v === null || latest === undefined || seq >= latest) return v;
    const c = contentThrough(mapsBetween(all, t.id, versionAt(all, seq), now), f, {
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
 * SQL for an entity's `last_ver` (`entity` an SQL expression of its ID) from version table
 * `<physical>__ver` and `deletion_versions`: the operation of its `ver`, as a timeless table's
 * `last_ver` is (../store/version-ops.ts `rowVer`, `lastVerSql`: a deletion that changed it is one
 * of its versions, cell or not); 0 when neither gives one, so that it comes last in `last_ver DESC`.
 */
export function entityLastVerSql(physical: string, entity: string): string {
  const { where } = versionOps("v", physical);
  return `COALESCE((SELECT ${rowVer("v", physical, entity)} FROM "${physical}__ver" v
     WHERE v.row_id = ${entity} AND ${where}), 0)`;
}

/**
 * Sets the rows of `entities` (all the table's, when absent) from the table's stored keys, their
 * `last_ver` from `physical`'s version table: what `apply` does with a `row_origins` row and at
 * a switch that rebuilds the table, and what the upgrade to format 6 does for every keyed table. An
 * entity `row_origins` does not name gets no row.
 */
export async function setEntityKeys(
  tx: ReadTx,
  t: CompiledBaseTable,
  physical: string,
  versions: KeyVersions,
  entities?: readonly string[],
): Promise<void> {
  const rows = [...(await storedKeys(tx, t, versions, entities))].map(([e, k]) => ({
    e,
    t: k.token,
    v: k.values,
    o: k.originSeq,
  }));
  // In chunks, one statement each: an upgrade or a rebuild sets every entity of a table.
  for (let i = 0; i < rows.length; i += SET_CHUNK) {
    await tx.query(
      `INSERT INTO entity_keys (entity_id, table_id, key_token, key_values, origin_seq, last_ver)
       SELECT r.e, $1, r.t, r.v, r.o, ${entityLastVerSql(physical, 'r.e COLLATE "C"')}
       FROM jsonb_to_recordset($2::jsonb) AS r(e TEXT, t TEXT, v TEXT, o BIGINT)
       ON CONFLICT (entity_id) DO UPDATE SET table_id = EXCLUDED.table_id,
         key_token = EXCLUDED.key_token, key_values = EXCLUDED.key_values,
         origin_seq = EXCLUDED.origin_seq, last_ver = EXCLUDED.last_ver`,
      [t.id, JSON.stringify(rows.slice(i, i + SET_CHUNK))],
    );
  }
}

/** Entities `setEntityKeys` sets a statement. */
const SET_CHUNK = 500;

/** Sets `last_ver` of `entity` (all the table's entities, when absent) again. */
export async function setEntityLastVer(
  tx: ReadTx,
  table: string,
  physical: string,
  entity?: string,
): Promise<void> {
  await tx.query(
    `UPDATE entity_keys e SET last_ver = ${entityLastVerSql(physical, "e.entity_id")}
     WHERE e.table_id = $1${entity === undefined ? "" : " AND e.entity_id = $2"}`,
    entity === undefined ? [table] : [table, entity],
  );
}

/**
 * After a tombstone cleared `positions` (../log `clearBlocks`), in the same transaction: the key
 * of every entity whose creating event had a key field's block cleared is computed again from what
 * is stored, so the table holds no text the tombstone cleared, as a replay from an empty store
 * gives it (02-architecture §8 «Storage format v1», the `entity_keys` row). The applying of
 * `deletion.executed` must call it with the blocks it clears, and take a `KeyConversionError` it
 * throws (a stored key that does not convert) as the log at odds, `inconsistent`, as `keyed` in
 * ./apply.ts does; a table with no definition is a fault of the store, thrown as it is.
 */
export async function entityKeysAfterClear(
  tx: ReadTx,
  positions: readonly { readonly seq: Seq; readonly path: string }[],
): Promise<void> {
  const seqs = [
    ...new Set(positions.filter((p) => p.path.startsWith("fields/")).map((p) => p.seq)),
  ];
  if (seqs.length === 0) return;
  // The creating events cleared, by their target (`log_events.target_row`), each entity by its key.
  const hit = await tx.query<{ entity_id: string; table_id: string }>(
    `SELECT k.entity_id, k.table_id FROM log_events ev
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
    for (const [entity, k] of await storedKeys(tx, t, keyVersionsFrom(versions), entities)) {
      await tx.query(
        "UPDATE entity_keys SET key_token = $2, key_values = $3 WHERE entity_id = $1",
        [entity, k.token, k.values],
      );
    }
  }
}
