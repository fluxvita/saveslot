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
// - the group a row the switch filled was in, and is in no more. Asked of the rows filled, not of the
//   groups: one whose content was cleared since may still count in the group in the replay, which
//   had no row left in the store;
// - a group that had a row, and has none (a rule with `HAVING` or `WHERE`).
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
}

interface Left {
  /** The group keys left (JCS); undefined: they could not be worked out. */
  readonly groups: ReadonlySet<string> | undefined;
}

/** Of one replay, by derived table: what each switch left, and where it was computed again. */
export class LeftBehind {
  readonly #left = new Map<string, Map<Seq, Left>>();
  readonly #computed = new Map<string, Set<Seq>>();

  note(table: string, seq: Seq, groups: ReadonlySet<string> | undefined): void {
    const m = this.#left.get(table) ?? new Map<Seq, Left>();
    this.#left.set(table, m.set(seq, { groups }));
  }

  computed(table: string, seq: Seq): void {
    this.#computed.set(table, (this.#computed.get(table) ?? new Set()).add(seq));
  }

  /**
   * The switch that left group `key` of `table`, whose last derived write is `last`; `unknown`: one
   * that may have. Not one before that write, nor before the table was computed again.
   */
  by(
    table: string,
    key: string,
    last: Seq,
  ): { readonly at: Seq; readonly unknown: boolean } | undefined {
    const from = Math.max(last, ...(this.#computed.get(table) ?? []));
    const since = [...(this.#left.get(table) ?? [])].filter(([seq]) => seq > from);
    const known = since.find(([, x]) => x.groups?.has(key) === true);
    if (known !== undefined) return { at: known[0], unknown: false };
    const other = since.find(([, x]) => x.groups === undefined);
    return other === undefined ? undefined : { at: other[0], unknown: true };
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
  /** By row filled: the group it is in, if any. */
  readonly filled: ReadonlyMap<string, string>;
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
    const now = then === undefined ? undefined : await groupsOf(tx, schema, t, filled);
    if (then === undefined || now === undefined) {
      left.note(t.id, seq, undefined);
      continue;
    }
    left.note(
      t.id,
      seq,
      new Set([
        ...[...then.filled].flatMap(([row, key]) => (now.filled.get(row) === key ? [] : [key])),
        ...[...then.rows].filter((key) => !now.rows.has(key)),
      ]),
    );
  }
}

/** Notes the derived tables an operation that computes one whole (a switch, a repair) has writes of. */
export async function noteComputed(tx: ReadTx, op: Seq, seq: Seq, left: LeftBehind): Promise<void> {
  for (const t of await writtenIn(tx, op)) left.computed(t, seq);
}

async function groupsOf(
  tx: ReadTx,
  schema: CompiledSchema,
  t: CompiledDerivedTable,
  filled: readonly string[],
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
        const q = e.membersAmong(filled);
        for (const r of (await tx.query<Record<string, unknown>>(q.sql, q.params as never)).rows) {
          const m = e.decodeMember(r);
          of.set(m.row, text(m.key));
        }
      }
      return { rows, filled: of };
    });
  } catch (x) {
    await tx.query("ROLLBACK TO SAVEPOINT groups_left");
    if (x instanceof RuleEvaluationError) return undefined;
    throw x;
  } finally {
    await tx.query("RELEASE SAVEPOINT groups_left");
  }
}
