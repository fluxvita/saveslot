// One page after another of a list that `/web` pages with a cursor, for the pages that show such a
// list (the read audit, the connections). A load that another one replaced changes nothing.

import { WebError } from "./client.ts";
import { formatError } from "./pending-helpers.ts";
import type { RequestGate } from "./request-gate.ts";

export interface CursorPage {
  /** None of a list that does not count them (`shared.list`). */
  readonly total?: number;
  readonly next_cursor?: string;
}

export interface CursorListHandlers<R> {
  readonly onStart: (append: boolean) => void;
  readonly onSuccess: (page: R, append: boolean) => void;
  readonly onUnauthorized: (login: string | undefined, reason: string | undefined) => void;
  readonly onError: (message: string) => void;
  readonly onFinally: (append: boolean) => void;
}

/** Loads the first page of `scope` (the filters as one text), or the one at `cursor`. */
export async function loadCursorPage<R extends CursorPage>(
  gate: RequestGate,
  scope: string,
  read: (cursor: string | undefined, signal: AbortSignal) => Promise<R>,
  cursor: string | undefined,
  handlers: CursorListHandlers<R>,
): Promise<void> {
  const append = cursor !== undefined;
  const req = gate.start(scope);
  handlers.onStart(append);
  try {
    const page = await read(cursor, req.signal);
    if (req.isCurrent()) handlers.onSuccess(page, append);
  } catch (err) {
    if (!req.isCurrent()) return;
    if (err instanceof WebError && err.status === 401) {
      handlers.onUnauthorized(err.login, err.reason);
      return;
    }
    handlers.onError(formatError(err));
  } finally {
    if (req.isCurrent()) handlers.onFinally(append);
  }
}

/** Every page of a list, given one after another as they come, for a choice that leaves none out. */
export async function everyPage<R extends CursorPage>(
  read: (cursor: string | undefined) => Promise<R>,
  onPage: (page: R) => void,
): Promise<void> {
  let cursor: string | undefined;
  do {
    const page = await read(cursor);
    onPage(page);
    cursor = page.next_cursor;
  } while (cursor !== undefined);
}
