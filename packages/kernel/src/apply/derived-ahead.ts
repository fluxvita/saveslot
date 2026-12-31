// Derived tables in a replay of a log whose content a tombstone cleared (09-event-format §5.7
// `write.derived`, `apply`; 03-data-model/03-deletion «How the result lands in the log»). From a
// write a deletion took content of to that deletion's confirmation, the base rows of a replay are
// not those the log's derived writes were made on: a group may have rows it had not, or none, or
// ones the rule fails on. After the confirmation they are again those of the store the log is of.
//
// So over that stretch (`clearedStretches`) a derived write that rests on what is gone is not
// recomputed: its partition is registered and its reads recorded, and no more. When the stretch
// ends, each partition with a derived write in it is brought to what the rule gives then
// (`refreshAfter`): the store had that row, or none, since the partition's last derived write, whose
// operation is the row's `ver`. What that write says, whether the partition has a row, is held
// against the rule's result there, and apply stops where they differ, but at a group a switch of a
// release before 0.7.3 left with a row it no longer had (./left-behind.ts). A partition with no derived
// write in the stretch had the same result all along, and has it here.
//
// The derived rows are not right within a stretch, and nothing reads them there: a rule reads base
// tables only, and a storage that is replayed is not served before the end of its log, whose last
// stretch ends with a confirmation in it.

import {
  type CompiledDerivedTable,
  type CompiledSchema,
  canonicalize,
  type FieldValue,
  type JsonValue,
  type PartitionId,
  type Seq,
} from "@fluxvita/saveslot-contract-core";
import {
  computedAtRead,
  type DerivedRow,
  evaluateRule,
  evaluating,
  RuleEvaluationError,
} from "../rules/index.ts";
import { CONTRIBUTION } from "../store/erased.ts";
import type { ReadTx, Tx } from "../store/ports.ts";
import { derivedSet } from "./derived.ts";
import { currentSchema, type LeftBehind, type PassedGroup } from "./left-behind.ts";
import { ApplyError, type Change } from "./model.ts";

/** By base table: stretches of the log, first to last event, in order and apart. */
export type ClearedStretches = ReadonlyMap<string, readonly (readonly [number, number])[]>;

/**
 * For each base table, the stretches from a `write.base` with a contribution block that is not
 * there (removed, or an import's placeholder) to the confirmation of the deletion that took it.
 * Read once for a replay, from the log it replays: addresses, `removed_by` and the deletion
 * events' `target` only. A block taken by no deletion confirmed in the log stops it: where the
 * stretch ends would not be known, and nothing after it could be checked.
 */
export async function clearedStretches(tx: ReadTx): Promise<ClearedStretches> {
  const r = await tx.query<{ t: string; tombstone: unknown; confirmed: unknown; first: unknown }>(
    `SELECT e.target_table AS t, c.removed_by AS tombstone, c.placeholder_of AS confirmed, min(e.seq) AS first
     FROM log_content c JOIN log_events e ON e.seq = c.seq
     WHERE (c.removed_by IS NOT NULL OR c.placeholder_of IS NOT NULL) AND e.type = 'write.base' AND c.path ~ $1
     GROUP BY e.target_table, c.removed_by, c.placeholder_of`,
    [CONTRIBUTION.source],
  );
  if (r.rows.length === 0) return new Map();
  const events = await tx.query<{ seq: unknown; type: string; body: string }>(
    `SELECT e.seq, e.type, c.body FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path = 'target'
     WHERE e.type IN ('deletion.confirmed', 'deletion.executed') AND c.body IS NOT NULL`,
  );
  const confirmed = new Map<string, number>();
  const carriedOut = new Map<number, string>();
  for (const x of events.rows) {
    const id = (JSON.parse(x.body) as { deletion: string }).deletion;
    if (x.type === "deletion.confirmed") confirmed.set(id, Number(x.seq));
    else carriedOut.set(Number(x.seq), id);
  }
  const confirmations = new Set(confirmed.values());
  const all = new Map<string, [number, number][]>();
  for (const x of r.rows) {
    const to =
      x.confirmed !== null
        ? confirmations.has(Number(x.confirmed))
          ? Number(x.confirmed)
          : undefined
        : confirmed.get(carriedOut.get(Number(x.tombstone)) ?? "");
    if (to === undefined)
      throw new ApplyError(
        "inconsistent",
        Number(x.first) as Seq,
        `content is gone by ${x.confirmed !== null ? `a deletion confirmed at ${x.confirmed}` : `the tombstone at ${x.tombstone}`}, and the log has no such confirmed deletion`,
      );
    const list = all.get(x.t) ?? [];
    all.set(x.t, list);
    list.push([Number(x.first), to]);
  }
  const out = new Map<string, [number, number][]>();
  for (const [t, list] of all) {
    const apart: [number, number][] = [];
    for (const [from, to] of list.sort((a, b) => a[0] - b[0])) {
      const last = apart.at(-1);
      if (last !== undefined && from <= last[1]) last[1] = Math.max(last[1], to);
      else apart.push([from, to]);
    }
    out.set(t, apart);
  }
  return out;
}

/**
 * Where a derived write (`seq`, of operation `op`) on base table `table` is: `within` a stretch, or
 * one the confirmation that ends it appends (`ending`), made on the base rows that are there.
 */
export function stretchAt(
  s: ClearedStretches,
  table: string,
  seq: Seq,
  op: Seq,
): "within" | "ending" | undefined {
  const at = s.get(table)?.find(([from, to]) => from <= seq && op <= to);
  return at === undefined ? undefined : op === at[1] ? "ending" : "within";
}

/**
 * How many partitions are recomputed one by one, each narrowed to its group; more, and the rule is
 * evaluated once for the whole table.
 */
const ONE_BY_ONE = 20;

/**
 * The changes, once a `deletion.confirmed` at `seq` is applied, that bring the partitions written in
 * the stretch it ends to what their rules give now; none where it ends none. Those its own derived
 * writes are for are left to them: they are recomputed and checked as any.
 */
export async function refreshAfter(
  tx: Tx,
  seq: Seq,
  slot: string,
  stretches: ClearedStretches,
  left: LeftBehind,
  onPassed?: (group: PassedGroup) => void,
): Promise<Change[]> {
  const ended = new Map<string, number>();
  for (const [table, list] of stretches)
    for (const [from, to] of list) if (to === seq) ended.set(table, from);
  if (ended.size === 0) return [];
  const schema = await currentSchema(tx, slot);
  if (schema === undefined) return [];
  const out: Change[] = [];
  for (const t of schema.tables) {
    if (t.kind !== "derived" || computedAtRead(t)) continue;
    const from = ended.get(evaluateRule(schema, t.id).base);
    if (from !== undefined)
      out.push(...(await refreshTable(tx, seq, from, schema, t, left, onPassed)));
  }
  return out;
}

async function refreshTable(
  tx: Tx,
  seq: Seq,
  from: number,
  schema: CompiledSchema,
  t: CompiledDerivedTable,
  left: LeftBehind,
  onPassed: ((group: PassedGroup) => void) | undefined,
): Promise<Change[]> {
  // The partitions with a mapping written in the stretch, each with its last derived write.
  const written = await tx.query<{
    partition_id: string;
    group_key: string;
    op: unknown;
    last: unknown;
    target: string;
    there: boolean;
  }>(
    `SELECT p.partition_id, p.group_key, e.op, d.last, c.body AS target,
            EXISTS (SELECT 1 FROM "${t.physical.table}" x WHERE x.partition_id = p.partition_id) AS there
     FROM (SELECT partition_id, max(derived_seq) AS last FROM derived_reads
           WHERE derived_seq >= $2 GROUP BY partition_id) d
     JOIN partitions p ON p.partition_id = d.partition_id
     JOIN log_events e ON e.seq = d.last
     JOIN log_content c ON c.seq = d.last AND c.path = 'target'
     WHERE p.derived_table_id = $1 AND p.group_key IS NOT NULL
     ORDER BY p.partition_id`,
    [t.id, from],
  );
  if (written.rows.length === 0) return [];
  const own = await tx.query<{ body: string }>(
    `SELECT c.body FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path = 'target'
     WHERE e.op = $1 AND e.type = 'write.derived'`,
    [seq],
  );
  const later = new Set(
    own.rows.map((x) => (JSON.parse(x.body) as { partition: string }).partition),
  );
  const parts = written.rows.filter((p) => !later.has(p.partition_id));
  const emptiedOf = (p: { target: string }) =>
    (JSON.parse(p.target) as { emptied: boolean }).emptied;
  const now = await recomputed(
    tx,
    seq,
    schema,
    t,
    parts.map((p) => ({ group_key: p.group_key, emptied: emptiedOf(p) })),
  );
  return parts.flatMap((p): Change[] => {
    const partition = p.partition_id as PartitionId;
    const row = now.get(p.group_key);
    const emptied = emptiedOf(p);
    if (emptied !== (row === undefined)) {
      // A group a switch left behind had no row left in the store's base data either; one of which it
      // cannot be told is gone past too, and reported so (./left-behind.ts).
      const by = emptied ? undefined : left.by(t.id, p.group_key, Number(p.last) as Seq);
      if (by === undefined || by.how === "rule_fails")
        throw new ApplyError(
          "inconsistent",
          seq,
          `partition ${partition} gives ${row === undefined ? "no row" : "a row"}, its last derived write ${emptied ? "none" : "one"}${
            by === undefined
              ? ""
              : `; the schema change at ${by.at} filled a constant into a field its rule reads and did not compute the table again, and whether it left this group cannot be worked out, as the rule fails on what the log still holds. The store itself is not concerned; if the deletion confirmed here is still pending, cancelling it lets the log be replayed again`
          }`,
        );
      onPassed?.({ seq, switch: by.at, table: t.id, partition, reason: by.how });
    }
    if (row !== undefined) return [derivedSet(t, partition, row, Number(p.op) as Seq)];
    return p.there ? [{ kind: "derived_delete", table: t.physical.table, partition }] : [];
  });
}

/**
 * The rule's rows for these partitions now, by group key (JCS). Where the rule fails on the data,
 * each by itself: one it fails on that its last derived write emptied has no row, as a deletion or
 * a cancellation leaves it (09-event-format §5.7); any other stops the replay.
 */
async function recomputed(
  tx: Tx,
  seq: Seq,
  schema: CompiledSchema,
  t: CompiledDerivedTable,
  parts: readonly { readonly group_key: string; readonly emptied: boolean }[],
): Promise<Map<string, DerivedRow>> {
  const e = evaluateRule(schema, t.id);
  const out = new Map<string, DerivedRow>();
  /** Reads `q`'s rows into `out`; the rule's failure, if it fails, the statement undone. */
  const read = async (q: ReturnType<typeof e.partition>) => {
    await tx.query("SAVEPOINT rule_alone");
    try {
      await evaluating(async () => {
        for (const r of (await tx.query<Record<string, unknown>>(q.sql, q.params as never)).rows) {
          const d = e.decode(r);
          if (d !== undefined) out.set(canonicalize(d.key as unknown as JsonValue), d);
        }
      });
      await tx.query("RELEASE SAVEPOINT rule_alone");
      return undefined;
    } catch (x) {
      if (!(x instanceof RuleEvaluationError)) throw x;
      await tx.query("ROLLBACK TO SAVEPOINT rule_alone");
      await tx.query("RELEASE SAVEPOINT rule_alone");
      return x;
    }
  };
  if (parts.length > ONE_BY_ONE && (await read(e.all)) === undefined) return out;
  out.clear();
  for (const p of parts) {
    const failed = await read(e.partition(JSON.parse(p.group_key) as readonly FieldValue[]));
    if (failed !== undefined && !p.emptied)
      throw new ApplyError("inconsistent", seq, `recomputing table ${t.id}: ${failed.message}`);
  }
  return out;
}
