// Pure pagination and cursor-expiry state transitions for `TableRecordsTab` (#639).

export interface RecordsPageState {
  readonly cursor: string | undefined;
  readonly stack: readonly (string | undefined)[];
  readonly nonce: number;
  readonly expiredReset: boolean;
}

export const INITIAL_RECORDS_PAGE: RecordsPageState = {
  cursor: undefined,
  stack: [],
  nonce: 0,
  expiredReset: false,
};

/** Advances to the next cursor page while pushing the current cursor onto the back-stack. */
export function recordsPageNext(state: RecordsPageState, nextCursor: string): RecordsPageState {
  return {
    cursor: nextCursor,
    stack: [...state.stack, state.cursor],
    nonce: state.nonce,
    expiredReset: false,
  };
}

/** Steps back to the previously visited cursor page. */
export function recordsPagePrev(state: RecordsPageState): RecordsPageState {
  if (state.stack.length === 0) return state;
  const prevCursor = state.stack[state.stack.length - 1];
  return {
    cursor: prevCursor,
    stack: state.stack.slice(0, -1),
    nonce: state.nonce,
    expiredReset: false,
  };
}

/** Resets pagination back to page 1 (used by manual refresh, filter/sort changes, and `handle_expired`). */
export function recordsPageReset(state: RecordsPageState, expiredReset = false): RecordsPageState {
  return {
    cursor: undefined,
    stack: [],
    nonce: state.nonce + 1,
    expiredReset,
  };
}

/** Returns true when a `handle_expired` error on a non-first page must restart from page 1. */
export function shouldRestartOnHandleExpired(
  cursor: string | undefined,
  errorCode: string | undefined,
): boolean {
  return cursor !== undefined && errorCode === "handle_expired";
}
