// What a deletion affects, canonical, and the hashes of it: the one a confirmation is bound to, and
// the one the log keeps (09-event-format «5.9 Deletion» `summary`).

import { createHash } from "node:crypto";
import { canonicalize, type JsonValue, type Seq } from "@fluxvita/saveslot-contract-core";

/** The affected set, canonical: what the impact summary's hash is of. */
export interface AffectedSet {
  /**
   * The slot's schema version: a switch may fill a constant into a row, or change what the plan does
   * to a field, without an event of the row's own, so each voids a preview of before it.
   */
  readonly sv: number;
  readonly rows: readonly { readonly table: string; readonly id: string; readonly last: Seq }[];
  readonly sources: readonly { readonly seq: Seq; readonly state: string }[];
  /** The pending items on the affected rows, with their versions and how they stand. */
  readonly items: readonly {
    readonly id: string;
    readonly version: number;
    readonly standing: string;
  }[];
  /**
   * The derived partitions the deletion writes, as its trial worked them out (./deletion.ts
   * `planWithDerived`): by group key (JCS), not partition ID, which a new partition gets at random.
   * Absent when no derived table reads an affected row: the hash is then as before.
   */
  readonly derived?: readonly {
    readonly table: string;
    readonly key: string;
    readonly emptied: boolean;
    readonly checksum: string | null;
  }[];
  /**
   * The declarations of a premise whose state the deletion changes (`<op>/<op index>/<index>`), as
   * its trial worked them out. Absent when there are none: the hash is then as before.
   */
  readonly premises?: readonly string[];
  /** The rows those declarations are of, which the preview tells of, with their versions. */
  readonly dependents?: readonly { readonly id: string; readonly last: number }[];
}

/** The impact summary's hash: SHA-256 over the JCS of the affected set. */
export const affectedHash = (a: Partial<AffectedSet>): string =>
  createHash("sha256")
    .update(canonicalize(a as unknown as JsonValue))
    .digest("hex");

/**
 * The hash the log keeps of the impact summary (09 §5.9 `summary`): of the affected set without the
 * derived groups, whose keys and checksums come from content, and the schema version, which only
 * tells whether a preview still holds. The block stays when the deletion is
 * cancelled, and content deleted later could be guessed from a hash that covers them. What is left
 * is IDs, event numbers, versions and states.
 */
export const recordedHash = ({
  derived: _,
  sv: _sv,
  ...a
}: Omit<AffectedSet, "sv"> & { readonly sv?: unknown }): string => affectedHash(a);
