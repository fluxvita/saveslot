// In a replay, the groups a schema switch left behind (09-event-format §5.7 `write.derived`,
// `apply`). A switch of a release before 0.7.3 that filled a constant into a field a stored derived
// table reads did not compute the table again, so a group its rows left kept its row, and the last
// derived write of the partition says it has one. Where a deletion took content since, the replay
// holds that write against the rule at the deletion's confirmation (./derived-ahead.ts
// `refreshAfter`), and would stop there: the store was so, and the log says nothing of it.
//
// Nothing in the log marks such a switch, and nothing has to: its operation has no derived write of
// the table at all, where a switch that computes it records each partition whose result changed.
// Which groups it left is worked out as it is replayed: of those a row the switch filled was in before
// it or is in after it (no other changed), the ones the rule gives no row for after it.
//
// A row that lost something to a deletion confirmed after the switch, of what decides its group, may
// be in another group in the replay than it was in the store. It is left out of what the rule is asked of:
// had it been in the group in the store, its next change, that deletion at the latest, would have
// computed the group again, and the group's last derived write would come after the switch. That a
// log without this write reads the same cannot be told here, so a group is said to be left behind
// for sure only where there is no such row (`PassedGroup.reason`).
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

/** What a switch did to the groups, by key (JCS): it left those of `touched` but those of `given`. */
interface Left {
  /**
   * Those a row filled was in, before or after; undefined: not known for the rule, any may be. What
   * says which it was in is there: the releases that left tables behind delete nothing of a row
   * filled, and a deletion that does computes the table whole.
   */
  readonly touched: ReadonlySet<string> | undefined;
  /** Those the rule gives a row after it. */
  readonly given: ReadonlySet<string>;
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
    const known = since.flatMap(([at, x]) => (x === undefined ? [] : [{ at, ...x }]));
    // The last to touch it left it, unless one after gave it a row again: that row's leaving is a
    // write of its own.
    const at = known.findLast((x) => x.touched?.has(key) !== false)?.at;
    if (at !== undefined && known.at(-1)?.given.has(key) === false) {
      const sure = known.length === since.length && known.every((x) => x.sure);
      return { at, how: sure ? "left_behind" : "cannot_tell" };
    }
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

interface Before {
  readonly table: CompiledDerivedTable;
  readonly filled: readonly string[];
  /** The groups they are in; undefined: not known for the rule. */
  readonly groups: ReadonlySet<string> | undefined | "rule_fails";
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
      out.push({ table: t, filled: rows, groups: await groupsOf(tx, schema, t, rows) });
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
    const now = then === "rule_fails" ? then : await groupsOf(tx, schema, t, filled);
    const cleared = await clearedRows(tx, seq, schema, t);
    const given = now === "rule_fails" ? now : await givenOn(tx, schema, t, cleared);
    if (then === "rule_fails" || now === "rule_fails" || given === "rule_fails") {
      left.note(t.id, seq, undefined);
      continue;
    }
    left.note(t.id, seq, {
      touched: then === undefined || now === undefined ? undefined : new Set([...then, ...now]),
      given,
      sure: cleared.length === 0,
    });
  }
}

/**
 * The rows of `t`'s base table with a contribution before the switch at `seq`, on the row's existence
 * or a field that decides which groups have a row (`placing`), that a deletion confirmed after it
 * took: what one confirmed before took was not there in the store either (0.6.0 let a switch go ahead
 * of a deletion still pending). By addresses only.
 */
async function clearedRows(
  tx: ReadTx,
  seq: Seq,
  schema: CompiledSchema,
  t: CompiledDerivedTable,
): Promise<readonly string[]> {
  const { base, placing } = evaluateRule(schema, t.id);
  const read = placing ?? t.rule.depends_on.filter((d) => d.table === base).map((d) => d.field);
  const r = await tx.query<{ row: string }>(
    `SELECT DISTINCT e.target_row AS row FROM log_content c JOIN log_events e ON e.seq = c.seq
     WHERE (c.placeholder_of > $2 OR c.removed_by > $2) AND e.type = 'write.base'
       AND e.target_table = $1 AND e.seq < $2 AND c.path ~ $3
       AND split_part(c.path, '/', 2) = ANY($4)
       AND NOT EXISTS (SELECT 1 FROM pending_blocks p WHERE p.seq = c.seq AND p.path = c.path)`,
    [base, seq, CONTRIBUTION.source, ["existence", ...read]] as never,
  );
  return r.rows.map((x) => x.row);
}

/** Notes the derived tables an operation that computes one whole (a switch, a repair) has writes of. */
export async function noteComputed(tx: ReadTx, op: Seq, seq: Seq, left: LeftBehind): Promise<void> {
  for (const t of await writtenIn(tx, op)) left.computed(t, seq);
}

const text = (key: unknown) => canonicalize(key as JsonValue);

/** The groups `rows` are in, by key; undefined where a row's groups are not known for the rule. */
async function groupsOf(
  tx: ReadTx,
  schema: CompiledSchema,
  t: CompiledDerivedTable,
  rows: readonly string[],
): Promise<ReadonlySet<string> | undefined | "rule_fails"> {
  const e = evaluateRule(schema, t.id);
  if (!e.narrowable) return undefined;
  const found = await orFails(tx, e.membersAmong(rows));
  return found === "rule_fails" ? found : new Set(found.map((r) => text(e.decodeMember(r).key)));
}

/** The groups the rule gives a row on the rows of the base table but `cleared`, by key. */
async function givenOn(
  tx: ReadTx,
  schema: CompiledSchema,
  t: CompiledDerivedTable,
  cleared: readonly string[],
): Promise<ReadonlySet<string> | "rule_fails"> {
  const e = evaluateRule(schema, t.id);
  const found = await orFails(tx, cleared.length === 0 ? e.all : e.without(cleared));
  if (found === "rule_fails") return found;
  return new Set(
    found.flatMap((r) => {
      const d = e.decode(r);
      return d === undefined ? [] : [text(d.key)];
    }),
  );
}

/** The rows of `q`; where the rule fails on the data, the statement undone. */
async function orFails(
  tx: ReadTx,
  q: { readonly sql: string; readonly params: readonly unknown[] },
): Promise<readonly Record<string, unknown>[] | "rule_fails"> {
  await tx.query("SAVEPOINT groups_left");
  try {
    return await evaluating(
      async () => (await tx.query<Record<string, unknown>>(q.sql, q.params as never)).rows,
    );
  } catch (x) {
    await tx.query("ROLLBACK TO SAVEPOINT groups_left");
    if (x instanceof RuleEvaluationError) return "rule_fails";
    throw x;
  } finally {
    await tx.query("RELEASE SAVEPOINT groups_left");
  }
}
