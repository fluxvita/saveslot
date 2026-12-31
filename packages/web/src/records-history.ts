// The state of a table's list of records, kept in the browser's history entry, that coming back to
// the list restores (docs/spec/13-web-viewer/05-browsing.md §8).

import type { WhereOp } from "@fluxvita/saveslot-contract";
import type { AppliedFilterClause } from "./record-format.ts";
import type { RecordsPageState } from "./records-paging.ts";

export interface SortState {
  readonly field: string;
  readonly dir: "asc" | "desc";
}

/** A filter in effect: the clause sent, and what was typed for it, to change it later. */
export interface RecordFilter {
  readonly id: number;
  readonly field: string;
  readonly op: WhereOp;
  readonly value: string;
  readonly unit: string;
  readonly clause: AppliedFilterClause;
}

export interface OpenRecord {
  readonly at: number;
  readonly id?: string | undefined;
}

/**
 * What coming back to a table's records restores. It is in the history entry and not in the
 * address, which is made of IDs only (13-web-viewer/05-browsing «Page addresses»): a filter carries
 * values.
 */
export interface RecordsView {
  readonly key: string;
  readonly filters: readonly RecordFilter[];
  readonly sort: SortState | null;
  readonly pageSize: number;
  readonly page: Pick<RecordsPageState, "cursor" | "stack">;
  /** The record open beside the list: its place on the page, and its ID when it has one. */
  readonly open?: OpenRecord | undefined;
  readonly scroll?: { readonly page: number; readonly top: number; readonly left: number };
}

export interface HistoryState {
  readonly records?: RecordsView;
  /** On a record's page: the records of the page of the list it was opened from, in its order. */
  readonly ids?: readonly string[];
}

/**
 * Whose list of which table: another person who signs in in the same tab does not find it by going
 * back, as filters carry what was typed.
 */
export const listKey = (user: string | undefined, slotId: string, tableId: string): string =>
  `${user ?? ""}/${slotId}/${tableId}`;

/** The state of the present history entry, when it is of the table `key`. */
export function historyStateOf(key: string): HistoryState {
  if (typeof window === "undefined") return {};
  const state = window.history.state as HistoryState | null;
  return state?.records?.key === key ? state : {};
}

export function saveRecordsView(records: RecordsView): void {
  window.history.replaceState({ ...historyStateOf(records.key), records }, "");
}
