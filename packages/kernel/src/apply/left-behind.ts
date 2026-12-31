// In a replay, the groups a schema switch left behind (09-event-format §5.7 `write.derived`,
// `apply`). A switch of a release before 0.7.3 that filled a constant into a field a stored derived
// table reads did not compute the table again, so a group its rows left kept its row, and the last
// derived write of the partition says it has one. Where a deletion took content since, the replay
// holds that write against the rule at the deletion's confirmation (./derived-ahead.ts
// `refreshAfter`), and would stop there: the store was so, and the log says nothing of it.
//
// Nothing in the log marks such a switch, and nothing has to: its operation has no derived write of
// the table at all, where a switch that computes it records each partition whose result changed.
// Which groups it left is worked out as it is replayed, with the table's rows before it and after:
// - the group a row the switch filled was in, and is in no more, where no row whose content is all
//   there is in it: with one there the group stayed, and what emptied it later is in the log;
// - a group that had a row, and has none (a rule with `HAVING` or `WHERE`).
// A row that lost some of what the rule reads to a deletion since may be in another group in the
// replay than it was in the store: it may still count in one that had no row left there, or have
// kept one that has none here. With such a row in the table it cannot be told for sure that the
// switch left a group. The replay goes past it all the same, or the log of a sound store could not
// be replayed, and says that it cannot tell (`PassedGroup.reason`).
// A log whose switch computed the table, all of those writes then taken out, reads the same: the
// chain of the event headers tells, not this.
//
// What is noted is kept by the caller of the replay (`LeftBehind`), which may apply the log in parts,
// and one part again: each entry is under the event that gave it.

import {
  type CompiledDerivedTable,
  type CompiledSchema,
  canonicalize,
  type JsonValue,
  type Seq,
} from "@fluxvita/saveslot-contract-core";
import { computedAtRead, evaluateRule, evaluating, RuleEvaluationError } from "../rules/index.ts";
import { CONTRIBUTION } from "../store/erased.ts";
import type { ReadTx } from "../store/ports.ts";

/** A group a replay went past: what its last derived write says is not what the rule gives. */
export interface PassedGroup {
  /** The `seq` of the confirmation at which it was held against the rule. */
  readonly seq: Seq;
  /** The switch that left it. */
  readonly switch: Seq;
  /** The derived table's ID. */
  readonly table: string;
  readonly partition: string;
  /** `cannot_tell`: content deleted since leaves open whether the switch left it. */
  readonly reason: "left_behind" | "cannot_tell";
}

/** 04-contract-types §8 `ImportResult`, §8.4 `LogReconcileResult`: both absent when there are none. */
export interface PassedGroups {
  /** In the order of the log; at most 100. */
  readonly derived_groups_passed?: PassedGroup[];
  readonly derived_groups_passed_total?: number;
}

const SHOWN = 100;

export const passedGroups = (all: readonly PassedGroup[]): PassedGroups =>
  all.length === 0
    ? {}
    : {
        derived_groups_passed: all.slice(0, SHOWN),
        derived_groups_passed_total: all.length,
      };

/** The groups a switch left, by key (JCS); whether for sure. */
interface Left {
  readonly groups: ReadonlySet<string>;
  readonly sure: boolean;
}

/** What is known of a group at its last derived write. */
export type LeftAt = { readonly at: Seq; readonly how: PassedGroup["reason"] | "rule_fails" };

/** Of one replay, by derived table: what each switch left, and where it was computed again. */
export class LeftBehind {
  /** Undefined: the rule failed, and nothing could be worked out. */
  readonly #left = new Map<string, Map<Seq, Left | undefined>>();
  readonly #computed = new Map<string, Set<Seq>>();

  note(table: string, seq: Seq, left: Left | undefined): void {
    const m = this.#left.get(table) ?? new Map<Seq, Left | undefined>();
    this.#left.set(table, m.set(seq, left));
  }

  computed(table: string, seq: Seq): void {
    this.#computed.set(table, (this.#computed.get(table) ?? new Set()).add(seq));
  }

  /**
   * The switch that left group `key` of `table`, whose last derived write is `last`, or may have
   * (`how`). Not one before that write, nor before the table was computed again.
   */
  by(table: string, key: string, last: Seq): LeftAt | undefined {
    const from = Math.max(last, ...(this.#computed.get(table) ?? []));
    const since = [...(this.#left.get(table) ?? [])].filter(([seq]) => seq > from);
    const known = since.filter(([, x]) => x?.groups.has(key) === true);
    const [at, x] = known.find(([, x]) => x?.sure === true) ?? known[0] ?? [];
    if (at !== undefined) return { at, how: x?.sure === true ? "left_behind" : "cannot_tell" };
    const failed = since.find(([, x]) => x === undefined);
    return failed === undefined ? undefined : { at: failed[0], how: "rule_fails" };
  }
}

/** The current definition of `slot`, as the replay has it. */
export async function currentSchema(tx: ReadTx, slot: string): Promise<CompiledSchema | undefined> {
  const r = await tx.query<{ body: string | null }>(
    `SELECT c.body FROM schema_versions s JOIN log_content c ON c.seq = s.compiled_seq AND c.path = 'compiled'
     WHERE s.slot_id = $1 AND s.state = 'current'`,
    [slot],
  );
  const body = r.rows[0]?.body;
  return body == null ? undefined : (JSON.parse(body) as CompiledSchema);
}

interface Groups {
  /** Those with a row. */
  readonly rows: ReadonlySet<string>;
  /** By row of the base table, the group it is in, if any; empty where the rule is not narrowable. */
  readonly of: ReadonlyMap<string, string>;
}

interface Before {
  readonly table: CompiledDerivedTable;
  readonly filled: readonly string[];
  /** Undefined: the rule fails on the rows as the replay has them. */
  readonly groups: Groups | undefined;
}

/** The derived tables an operation has a derived write of. */
async function writtenIn(tx: ReadTx, op: Seq): Promise<Set<string>> {
  const r = await tx.query<{ body: string }>(
    `SELECT c.body FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path = 'target'
     WHERE e.op = $1 AND e.type = 'write.derived'`,
    [op],
  );
  return new Set(r.rows.map((x) => (JSON.parse(x.body) as { table: string }).table));
}

/**
 * Called before a `schema.switched` is applied: for each stored derived table reading a field it
 * filled (`present`, its blocks), whose operation has no derived write of it, its groups as they are.
 * `reaches`: whether what is noted of a base table can be asked for at all.
 */
export async function beforeSwitch(
  tx: ReadTx,
  op: Seq,
  slot: string,
  present: Readonly<Record<string, unknown>>,
  reaches: (base: string) => boolean,
): Promise<readonly Before[]> {
  const filled = new Map<string, Map<string, string[]>>();
  for (const [path, body] of Object.entries(present)) {
    const m = /^backfill_rows\/([^/]+)\/([^/]+)\/[0-9]+$/.exec(path);
    if (m === null || !reaches(m[1] as string)) continue;
    const fields = filled.get(m[1] as string) ?? new Map<string, string[]>();
    filled.set(m[1] as string, fields);
    fields.set(m[2] as string, [...(fields.get(m[2] as string) ?? []), ...(body as string[])]);
  }
  if (filled.size === 0) return [];
  const schema = await currentSchema(tx, slot);
  if (schema === undefined) return [];
  const written = await writtenIn(tx, op);
  const out: Before[] = [];
  for (const t of schema.tables) {
    if (t.kind !== "derived" || computedAtRead(t) || written.has(t.id)) continue;
    const rows = [
      ...new Set(t.rule.depends_on.flatMap((d) => filled.get(d.table)?.get(d.field) ?? [])),
    ];
    if (rows.length > 0)
      out.push({ table: t, filled: rows, groups: await groupsOf(tx, schema, t) });
  }
  return out;
}

/** Called once it is applied: notes the groups it left. */
export async function afterSwitch(
  tx: ReadTx,
  seq: Seq,
  slot: string,
  before: readonly Before[],
  left: LeftBehind,
): Promise<void> {
  if (before.length === 0) return;
  const schema = await currentSchema(tx, slot);
  if (schema === undefined) return;
  for (const { table: was, filled, groups: then } of before) {
    const t = schema.tables.find((x) => x.id === was.id);
    // Dropped, or another rule: what it held went with the switch.
    if (t?.kind !== "derived" || t.rule.version !== was.rule.version) continue;
    const now = then === undefined ? undefined : await groupsOf(tx, schema, t);
    if (then === undefined || now === undefined) {
      left.note(t.id, seq, undefined);
      continue;
    }
    left.note(t.id, seq, leftOf(filled, then, now, await clearedRows(tx, seq, schema, t)));
  }
}

/** The groups left by a switch that filled the rows `filled`; `cleared`: see `clearedRows`. */
function leftOf(
  filled: readonly string[],
  then: Groups,
  now: Groups,
  cleared: ReadonlySet<string>,
): Left {
  const kept = new Set([...now.of].flatMap(([row, key]) => (cleared.has(row) ? [] : [key])));
  const moved = filled.flatMap((row) => {
    const key = then.of.get(row);
    return key === undefined || now.of.get(row) === key || kept.has(key) ? [] : [key];
  });
  return {
    groups: new Set([...moved, ...[...then.rows].filter((key) => !now.rows.has(key))]),
    sure: cleared.size === 0,
  };
}

/**
 * The rows of `t`'s base table with a contribution before `seq`, on a field the rule reads or on
 * the row's existence, that was deleted since: in the replay they may be in another group than they
 * were in the store. By addresses only.
 */
async function clearedRows(
  tx: ReadTx,
  seq: Seq,
  schema: CompiledSchema,
  t: CompiledDerivedTable,
): Promise<ReadonlySet<string>> {
  const { base } = evaluateRule(schema, t.id);
  const read = t.rule.depends_on.filter((d) => d.table === base).map((d) => d.field);
  const r = await tx.query<{ row: string }>(
    `SELECT DISTINCT e.target_row AS row FROM log_content c JOIN log_events e ON e.seq = c.seq
     WHERE (c.removed_by IS NOT NULL OR c.placeholder_of IS NOT NULL) AND e.type = 'write.base'
       AND e.target_table = $1 AND e.seq < $2 AND c.path ~ $3
       AND split_part(c.path, '/', 2) = ANY($4)`,
    [base, seq, CONTRIBUTION.source, ["existence", ...read]] as never,
  );
  return new Set(r.rows.map((x) => x.row));
}

/** Notes the derived tables an operation that computes one whole (a switch, a repair) has writes of. */
export async function noteComputed(tx: ReadTx, op: Seq, seq: Seq, left: LeftBehind): Promise<void> {
  for (const t of await writtenIn(tx, op)) left.computed(t, seq);
}

async function groupsOf(
  tx: ReadTx,
  schema: CompiledSchema,
  t: CompiledDerivedTable,
): Promise<Groups | undefined> {
  const e = evaluateRule(schema, t.id);
  const text = (key: unknown) => canonicalize(key as JsonValue);
  await tx.query("SAVEPOINT groups_left");
  try {
    return await evaluating(async () => {
      const rows = new Set<string>();
      for (const r of (await tx.query<Record<string, unknown>>(e.all.sql, e.all.params as never))
        .rows) {
        const d = e.decode(r);
        if (d !== undefined) rows.add(text(d.key));
      }
      const of = new Map<string, string>();
      if (e.narrowable) {
        const q = e.members;
        for (const r of (await tx.query<Record<string, unknown>>(q.sql, q.params as never)).rows) {
          const m = e.decodeMember(r);
          of.set(m.row, text(m.key));
        }
      }
      return { rows, of };
    });
  } catch (x) {
    await tx.query("ROLLBACK TO SAVEPOINT groups_left");
    if (x instanceof RuleEvaluationError) return undefined;
    throw x;
  } finally {
    await tx.query("RELEASE SAVEPOINT groups_left");
  }
}
