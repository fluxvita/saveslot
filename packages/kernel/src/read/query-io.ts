// The input and output of `query` (04-contract.md §10 `query`), apart from the code that reads base
// and derived tables, so that both can name them.

import type { Instant, PrincipalId } from "@fluxvita/saveslot-contract-core";
import type { ReadEntry, ReadId } from "../audit/index.ts";
import type { Visibility } from "./slots.ts";
import type { QueryReadResult } from "./types.ts";

export interface QueryInput {
  readonly actor: PrincipalId;
  /**
   * The caller's reads are not recorded (the context's `reads_unrecorded`): `possibly_affected`,
   * worked out from what the caller read, is not given (13-web-viewer/02-sessions §1).
   */
  readonly readsUnrecorded?: true;
  /** The context's task; the parameters' own `task` takes its place when given. */
  readonly task: string | null;
  readonly now: Instant;
  readonly visibility: Visibility;
  readonly params: unknown;
  /** The ID the read is recorded under. */
  readonly read: ReadId;
  /**
   * A derived table computed when read whose rule reads linked tables: their rows, fetched before
   * the transaction (ops/read.ts), as cells by `f_<field ID>`, by table ID.
   */
  readonly linkedRows?: ReadonlyMap<string, readonly Readonly<Record<string, unknown>>[]>;
  /** Tests only: read the state after this operation, as a later page does. */
  readonly asOf?: number;
  /** Tests only: the whole read, never pushed down: the standard a pushed-down page is held to. */
  readonly full?: true;
  /**
   * Tests only: how many segments a state table over an interval is read in per statement, for a
   * page and to count, so that a test can put the batch boundaries where it needs them.
   */
  readonly batches?: { readonly page?: number; readonly count?: number };
}

export interface QueryOutput {
  readonly result: QueryReadResult;
  /** The read to record. */
  readonly entry: ReadEntry;
}
