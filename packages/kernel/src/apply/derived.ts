// apply of `write.derived` (docs/zh-CN/spec/09-event-format.md §5.7; 01-objects «Row identity»; 06-derived.md
// «Provenance tracking for derived data»), and the physical table of a derived table (02-architecture §8).
//
// A derived write is applied by recomputing its partition from the current base data with the rule
// of `rule_version`, never by copying values from the event. A live write has just recomputed the
// partition on this same state to write the event (derive's refresh); apply takes that result when
// it is of the event's table, rule version and key (applyEvents's `recomputed`), and recomputes
// otherwise, and always in a replay. Tests recompute it all the same and stop when the two differ
// (./recomputed.ts). Then:
//
// - the partition's key is the event's `key` block when the write registers the partition, else
//   the key the partition was registered with;
// - `emptied` must agree with the recomputation (no row; exactly one row otherwise), and a
//   `checksum` must equal the checksum of the recomputed row;
// - `read_pos` lies within the operation: not before its head, before this event;
// - a partition's first write registers it with a `key` block; a registered partition's writes
//   carry none, but for one registering it again under the same key once the block holding the
//   mapping is pending deletion, and one giving the key back once a tombstone cleared it;
// - with no group key (the event carries none, and its `key` block was removed or the mapping
//   cleared), the partition recomputes to no rows and `emptied` and `checksum` are not checked;
// - in a replay, where the write rests on content a deletion confirmed later took (`deferred`), the
//   partition is not recomputed here but at that confirmation (./derived-ahead.ts);
// - the derived row is set to the recomputed values with `ver` = the operation, or removed when
//   emptied; `partitions` and `derived_reads` are kept.
//
// Disagreement stops apply as inconsistent. When the recomputation itself fails on the data (a
// result out of range, a data error from the database), the base data is not what the write was
// computed on: that too is inconsistent, not the caller-facing `rule_eval_failed` a write reports.

import {
  type CompiledDerivedTable,
  type CompiledSchema,
  canonicalize,
  type FieldValue,
  isCanonicalDecimal,
  isDate,
  type JsonValue,
  type PartitionId,
  type Seq,
} from "@fluxvita/saveslot-contract-core";
import { type DerivedRow, derivedLayout, rowChecksum } from "../rules/index.ts";
import type { SqlValue } from "../store/ports.ts";
import { ApplyError, type Change } from "./model.ts";

type Obj = Readonly<Record<string, JsonValue>>;

/** What the plan of a `write.derived` reads, read by the caller. */
export interface DerivedInput {
  /** The slot's current compiled definition. */
  readonly schema: CompiledSchema;
  /** This partition's registration: its key as JCS, or null when a deletion cleared it. */
  readonly registered: { readonly groupKey: string | null } | undefined;
  /** The partition already registered with the event's `key`, if any. */
  readonly keyTakenBy: string | undefined;
  /** The derived table the event's partition ID is registered for already, if another. */
  readonly idTakenBy?: string;
  /** The partition recomputed: its rows, or the data error the recomputation met. */
  readonly recomputed:
    | { readonly rows: readonly DerivedRow[] }
    | { readonly error: string }
    | undefined;
  /** Whether the derived table has a row for the partition now. */
  readonly exists: boolean;
  /**
   * Whether the `key` block holding the partition's mapping is one a pending deletion lists: the
   * event may then carry the same key again, registering the mapping anew (09 §5.7).
   */
  readonly heldPending?: boolean;
  /**
   * In a replay: a deletion confirmed after this event took content it rests on, so the partition is
   * recomputed at that confirmation, not here (09 §5.7, `apply`; ./derived-ahead.ts).
   */
  readonly deferred?: boolean;
  /**
   * In a replay: the event is of the confirmation that ends such a stretch, before which the
   * partition's row is not the store's; whether it had a row to empty is not known.
   */
  readonly rowUnknown?: boolean;
  /**
   * The partition has no row, and the one the event empties may have been in the store alone: the
   * event is of a `values.resettled` operation, which empties what an older version left, or a switch
   * may have left the derived table behind (09 §5.7; ./left-behind.ts).
   */
  readonly inStoreAlone?: boolean;
}

const T = 'TEXT COLLATE "C"';

/** The DDL of a derived table's physical table, from its layout and the column types. */
export function derivedTableDdl(
  t: CompiledDerivedTable,
  columnType: (type: CompiledDerivedTable["fields"][number]["type"]) => string,
): string {
  const l = derivedLayout(t);
  const cols = l.fields.map(({ field, column }) => `"${column}" ${columnType(field.type)}`);
  return `CREATE TABLE "${l.table}" (\n  ${[`${l.partition} ${T} PRIMARY KEY`, ...cols, `${l.ver} BIGINT NOT NULL`].join(",\n  ")}\n);`;
}

/** A field value as the column holds it. */
function cell(v: FieldValue): SqlValue {
  if (v === null || typeof v === "string" || typeof v === "boolean") return v;
  if ("value" in v) return v.value;
  throw new Error("a derived value of no column type");
}

/** The table IDs a rule reads, once each, in ascending string order (09 §5.7 `reads`). */
export function readsOf(t: CompiledDerivedTable): string[] {
  return [...new Set(t.rule.depends_on.map((d) => d.table))].sort();
}

/** The derived row of `partition` set to `row`, with version `ver`. */
export function derivedSet(
  t: CompiledDerivedTable,
  partition: PartitionId,
  row: DerivedRow,
  ver: Seq,
): Change {
  const l = derivedLayout(t);
  return {
    kind: "derived_set",
    table: l.table,
    partition,
    columns: l.fields.map((f) => f.column),
    values: l.fields.map((f) => cell(row.values[f.field.id] ?? null)),
    ver,
  };
}

/** The changes of one `write.derived`. Pure; throws {@link ApplyError}. */
export function planDerived(
  seq: Seq,
  op: Seq,
  present: Obj,
  removed: ReadonlySet<string>,
  input: DerivedInput | undefined,
): Change[] {
  const inconsistent = (what: string) => new ApplyError("inconsistent", seq, what);
  const target = present["target"] as Obj;
  const tableId = target["table"] as string;
  const partition = target["partition"] as string;
  const readPos = target["read_pos"] as number;
  const emptied = target["emptied"] as boolean;
  if (input === undefined) throw inconsistent(`no derived table ${tableId} in the slot`);
  const t = input.schema.tables.find((x) => x.id === tableId);
  if (t === undefined || t.kind !== "derived") throw inconsistent(`no derived table ${tableId}`);
  if (target["rule"] !== t.rule.id || target["rule_version"] !== t.rule.version) {
    throw inconsistent(
      `rule ${String(target["rule"])} v${String(target["rule_version"])} is not ${t.rule.id} v${t.rule.version}`,
    );
  }
  const reads = (target["reads"] as readonly Obj[]).map((r) => r["table"] as string);
  if (JSON.stringify(reads) !== JSON.stringify(readsOf(t))) {
    throw inconsistent(`reads ${reads.join(",")} are not the tables rule ${t.rule.id} reads`);
  }
  if (!(readPos >= op && readPos < seq)) {
    throw inconsistent(`read_pos ${readPos} is not within operation ${op} before ${seq}`);
  }
  // A `key` block a tombstone removed (09 §3.2: read as not there): the partition is registered
  // with no key value, as the tombstone leaves it (09 §5.9 `deletion.executed`: the mapping its
  // holding key gave is cleared); a later write registering it again gives the value back.
  const keyRemoved = removed.has("key");

  // The partition's registration and key.
  const keyBlock = present["key"] as Obj | undefined;
  const changes: Change[] = [];
  if (input.registered === undefined && keyRemoved) {
    if (input.idTakenBy !== undefined) {
      throw inconsistent(`partition ${partition} is registered for table ${input.idTakenBy}`);
    }
    changes.push({ kind: "partition_insert", table_id: tableId, partition, group_key: null });
  } else if (input.registered === undefined) {
    if (keyBlock === undefined) throw inconsistent(`partition ${partition} is not registered`);
    if (input.keyTakenBy !== undefined) {
      throw inconsistent(`its key is registered for partition ${input.keyTakenBy}`);
    }
    if (input.idTakenBy !== undefined) {
      throw inconsistent(`partition ${partition} is registered for table ${input.idTakenBy}`);
    }
    changes.push({
      kind: "partition_insert",
      table_id: tableId,
      partition,
      group_key: canonicalize(keyBlock["values"] as JsonValue),
    });
  } else {
    // A key cleared by a tombstone, registered again by a later write with a key: the value back.
    if (input.registered.groupKey === null) {
      if (keyBlock !== undefined) {
        changes.push({
          kind: "partition_rekey",
          table_id: tableId,
          partition,
          group_key: canonicalize(keyBlock["values"] as JsonValue),
        });
      }
    } else if (keyRemoved) {
      // Registered already: a removed key of a write that did not hold the mapping changes nothing.
    }
    // Registered again, under the same key, once the block holding the mapping is pending
    // deletion (09 §5.7 "key 只在三种情况下有"): the mapping is the same; the new block holds it.
    else if (
      keyBlock !== undefined &&
      !(
        input.heldPending === true &&
        input.registered.groupKey === canonicalize(keyBlock["values"] as JsonValue)
      )
    ) {
      throw inconsistent(`partition ${partition} is registered already`);
    }
  }

  // No group key to recompute with (09 §5.7, apply): the event carries none, and the block that
  // would give it was removed, or the mapping was cleared. Its group then has no content left in
  // the state the log gives (the block that holds the mapping of a stored derived table is listed
  // only where a deletion leaves the group without rows; one of a table dropped since is listed
  // without asking, and no current version has its rows), so
  // the partition recomputes to no rows (readDerived), and what the event's content says of its
  // rows (`emptied`, the row it gave, `checksum`) rests on removed content and is not checked. The
  // deletion's own derived writes bring the partition to the result online (09 §4.5).
  const noGroupKey =
    keyBlock === undefined &&
    (input.registered === undefined ? keyRemoved : input.registered.groupKey === null);

  const readsChange: Change = {
    kind: "derived_reads",
    rows: reads.map((base) => ({
      derived_seq: seq,
      base_table_id: base,
      partition_id: partition,
      rule_version: t.rule.version,
      read_pos: readPos,
    })),
  };
  // A key at fault stops apply all the same.
  if (!noGroupKey && input.deferred === true && input.recomputed === undefined)
    return [...changes, readsChange];

  // The partition recomputed.
  const r = input.recomputed;
  if (r === undefined) throw inconsistent(`partition ${partition} was not recomputed`);
  if ("error" in r) throw inconsistent(`recomputing partition ${partition}: ${r.error}`);
  if (noGroupKey) {
    if (r.rows.length !== 0) throw inconsistent(`partition ${partition} has no group key but rows`);
  } else if (emptied) {
    if (r.rows.length !== 0) throw inconsistent(`partition ${partition} is not empty`);
    if (!input.exists && input.rowUnknown !== true && input.inStoreAlone !== true)
      throw inconsistent(`partition ${partition} has no row to empty`);
  } else if (r.rows.length !== 1) {
    throw inconsistent(`partition ${partition} gives ${r.rows.length} rows, not one`);
  }
  const row = r.rows[0];
  // The row recomputed is the group the key block names, written the same way.
  if (
    keyBlock !== undefined &&
    row !== undefined &&
    canonicalize(row.key as unknown as JsonValue) !== canonicalize(keyBlock["values"] as JsonValue)
  ) {
    throw inconsistent(`partition ${partition}: its key is not the recomputed row's`);
  }
  const checksum = present["checksum"] as Obj | undefined;
  if (
    !noGroupKey &&
    checksum !== undefined &&
    row !== undefined &&
    checksum["checksum"] !== rowChecksum(row.values)
  ) {
    throw inconsistent(`partition ${partition}: the checksum is not the recomputed row's`);
  }

  const l = derivedLayout(t);
  if (row === undefined) {
    if (!(noGroupKey || input.rowUnknown === true || input.inStoreAlone === true) || input.exists)
      changes.push({ kind: "derived_delete", table: l.table, partition });
  } else {
    changes.push(derivedSet(t, partition as PartitionId, row, op));
  }
  changes.push(readsChange);
  return changes;
}

/**
 * Why a key block's values are not the canonical form of the table's key fields (09 §1.2–1.3), or
 * undefined when they are: one value per key field, a date `YYYY-MM-DD`, a canonical decimal within
 * the field's scale, a quantity in the field's unit, a boolean, text, or null.
 */
export function canonicalKeyFault(t: CompiledDerivedTable, values: JsonValue): string | undefined {
  const ids = t.rule.scope.kind === "tenant" ? [] : t.rule.scope.key;
  if (!Array.isArray(values) || values.length !== ids.length)
    return `a key of ${Array.isArray(values) ? values.length : "no"} values for ${ids.length} key fields`;
  for (const [i, id] of ids.entries()) {
    const f = t.fields.find((x) => x.id === id);
    const v = values[i];
    if (f === undefined) return `no key field ${id}`;
    if (v === null) continue;
    const decimal = (x: unknown, scale: number) =>
      typeof x === "string" && isCanonicalDecimal(x) && (x.split(".")[1] ?? "").length <= scale;
    let ok: boolean;
    switch (f.type) {
      case "date":
        ok = typeof v === "string" && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(v) && isDate(v);
        break;
      case "integer":
        ok = typeof v === "string" && /^-?(0|[1-9][0-9]*)$/.test(v) && v !== "-0";
        break;
      case "decimal":
        ok = decimal(v, f.precision.scale);
        break;
      case "quantity":
        ok =
          typeof v === "object" &&
          !Array.isArray(v) &&
          Object.keys(v).sort().join(",") === "unit,value" &&
          (v as Record<string, unknown>)["unit"] === f.unit.code &&
          decimal((v as Record<string, unknown>)["value"], f.precision.scale);
        break;
      case "boolean":
        ok = typeof v === "boolean";
        break;
      case "text":
      case "enum":
      case "ref":
        ok = typeof v === "string";
        break;
      default:
        ok = false;
    }
    if (!ok) return `key value ${i} is not a canonical ${f.type}`;
  }
  return undefined;
}
