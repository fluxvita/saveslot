// When apply of a `write.derived` takes the partition the live write's derived step recomputed
// (09-event-format.md §5.7 `write.derived`; ./derived.ts), and the switches tests use to check that
// choice. Not exported from the kernel's entry: the switches reach tests through the `testing`
// entry only.

import type {
  CompiledDerivedTable,
  CompiledSchema,
  JsonValue,
} from "@fluxvita/saveslot-contract-core";
import { canonicalize } from "@fluxvita/saveslot-contract-core";
import type { RecomputedPartition } from "../rules/index.ts";

/**
 * The partition given for the event's partition when it may be taken in place of recomputing: of
 * the event's derived table, rule, rule version and group key (JCS), for a rule that reads no
 * derived table. A rule may read a derived table of its slot (11-restricted-sql «Derivation rule»,
 * refreshed in topological order): it would read one the derived writes before this one changed,
 * after refresh computed it. This version's refresh refuses such a rule; this does not count on it.
 */
export function takeRecomputed(
  schema: CompiledSchema,
  table: CompiledDerivedTable,
  given: RecomputedPartition | undefined,
  key: JsonValue,
): RecomputedPartition | undefined {
  if (given === undefined) return undefined;
  if (given.table !== table.id) return undefined;
  if (given.rule !== table.rule.id || given.ruleVersion !== table.rule.version) return undefined;
  if (given.key !== canonicalize(key)) return undefined;
  const readsDerived = table.rule.depends_on.some((d) =>
    schema.tables.some((x) => x.id === d.table && x.kind === "derived"),
  );
  return readsDerived ? undefined : given;
}

let recheck = false;
let taken = 0;

/**
 * Whether apply recomputes a partition it takes all the same, and stops as inconsistent when the
 * two differ. Off in the product; the test backend turns it on.
 */
export function setRecheckRecomputed(on: boolean): void {
  recheck = on;
}

export const recheckRecomputed = (): boolean => recheck;

/** Counts a partition taken (tests read the count). */
export function countTaken(): void {
  taken++;
}

/** How many partitions apply has taken in this process. */
export const recomputedTaken = (): number => taken;
