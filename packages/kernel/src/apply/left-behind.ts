// In a replay, the derived tables a schema switch may have left behind (09-event-format §5.7
// `write.derived`, `apply`). A switch of a release before 0.7.3 that filled a constant into a field a
// stored derived table reads did not compute the table again. Its groups then held what they held
// before: one no row was in any more kept its row, one that rows came into had none. Nothing in the
// log says so, but the operation of such a switch has no derived write of the table at all.
//
// From that switch until the table is computed whole again (`values.resettled`, or a later switch,
// with a derived write of it), whether a group has a row in the store cannot be told from the log. In
// between, two things a replay holds a derived write to are let go, and no others:
//
// - at a deletion's confirmation, that the rule gives a group a row just where its last derived write
//   says so (./derived-ahead.ts `refreshAfter`): the group is taken to have none, and told of;
// - that a group a write empties had a row (./derived.ts).
//
// A switch of this version that filled a constant and changed no group reads the same, and is taken
// for one of those. What is noted is kept by the caller of the replay (`LeftBehind`), which may apply
// the log in parts, and one part again: each entry is under the operation that gave it.

import type { CompiledSchema, Seq } from "@fluxvita/saveslot-contract-core";
import { computedAtRead } from "../rules/index.ts";
import type { ReadTx } from "../store/ports.ts";

/** A group a replay went past: its last derived write and the rule differ on whether it has a row. */
export interface PassedGroup {
  /** The `seq` of the confirmation at which it was held against the rule. */
  readonly seq: Seq;
  /** The first switch that may have left its table behind since that was last computed whole. */
  readonly switch: Seq;
  /** The derived table's ID. */
  readonly table: string;
  readonly partition: string;
  readonly reason: "cannot_tell";
}

/** 04-contract-types §8 `ImportResult`, §8.4 `LogReconcileResult`: both absent when there are none. */
export interface PassedGroups {
  /** In the order of the log, each group once; at most 100. */
  readonly derived_groups_passed?: PassedGroup[];
  readonly derived_groups_passed_total?: number;
}

const SHOWN = 100;

export function passedGroups(all: readonly PassedGroup[]): PassedGroups {
  // A group is gone past again at a later confirmation while its table is behind.
  const once = new Map<string, PassedGroup>();
  for (const x of all) if (!once.has(x.partition)) once.set(x.partition, x);
  return once.size === 0
    ? {}
    : {
        derived_groups_passed: [...once.values()].slice(0, SHOWN),
        derived_groups_passed_total: once.size,
      };
}

/** Of one replay, by derived table: the switches that may have left it behind, and what ended that. */
export class LeftBehind {
  /** By table: the switch's `seq`, by its operation. */
  readonly #left = new Map<string, Map<Seq, Seq>>();
  readonly #computed = new Map<string, Set<Seq>>();

  left(table: string, op: Seq, seq: Seq): void {
    this.#left.set(table, (this.#left.get(table) ?? new Map()).set(op, seq));
  }

  computed(table: string, op: Seq): void {
    this.#computed.set(table, (this.#computed.get(table) ?? new Set()).add(op));
  }

  /**
   * The first switch before operation `op` that may have left `table` behind, not computed whole since;
   * undefined when there is none. The operation that computes it finds it behind still.
   */
  since(table: string, op: Seq): Seq | undefined {
    const from = Math.max(0, ...[...(this.#computed.get(table) ?? [])].filter((x) => x < op));
    const ops = [...(this.#left.get(table) ?? [])].filter(([x]) => x > from && x < op);
    return ops.length === 0 ? undefined : (Math.min(...ops.map(([, seq]) => seq)) as Seq);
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
 * The stored derived tables a `schema.switched` does not compute again though it fills a field they
 * read (`paths`, its blocks): called once it is applied, `was` the definition before it. One whose
 * rule the switch changes is computed by it, with no derived write where it has no group.
 */
export async function leftBySwitch(
  tx: ReadTx,
  op: Seq,
  slot: string,
  paths: Iterable<string>,
  was: CompiledSchema,
): Promise<string[]> {
  const filled = new Set<string>();
  for (const path of paths) {
    const m = /^backfill_rows\/([^/]+)\/([^/]+)\/[0-9]+$/.exec(path);
    if (m !== null) filled.add(`${m[1]}/${m[2]}`);
  }
  const is = await currentSchema(tx, slot);
  const written = await writtenIn(tx, op);
  return was.tables.flatMap((t) => {
    if (t.kind !== "derived" || computedAtRead(t) || written.has(t.id)) return [];
    const now = is?.tables.find((x) => x.id === t.id);
    if (now?.kind !== "derived" || now.rule.version !== t.rule.version) return [];
    return t.rule.depends_on.some((d) => filled.has(`${d.table}/${d.field}`)) ? [t.id] : [];
  });
}

/** Notes the derived tables an operation that computes one whole (a switch, a repair) has writes of. */
export async function noteComputed(tx: ReadTx, op: Seq, left: LeftBehind): Promise<void> {
  for (const t of await writtenIn(tx, op)) left.computed(t, op);
}
