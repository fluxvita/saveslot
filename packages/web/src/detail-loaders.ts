// Abort-aware, scope-guarded async loaders for SlotDetailPage and TableDetailPage (#639).
// Ensures a late response from a previous route ID can never overwrite the active page, and keeps
// 403 (`insufficient_scope`, a deployment/session-scope error on /web) distinct from 404 (`not_found`).

import type { ArtifactSummary } from "@fluxvita/saveslot-contract";
import type { BrowsingCatalogSlot, BrowsingCatalogTable } from "./browsing-contract.ts";
import { fetchFullSlot } from "./catalog-paging.ts";
import { type WebClient, WebError } from "./client.ts";
import type { RequestGate } from "./request-gate.ts";

function formatError(err: unknown): string {
  return err instanceof WebError ? `${err.message} (${err.code})` : String(err);
}

/** Appends incoming Artifact summaries without duplicating existing IDs across cursor pages. */
export function mergeArtifactSummaries(
  existing: readonly ArtifactSummary[],
  incoming: readonly ArtifactSummary[],
): ArtifactSummary[] {
  const seen = new Set(existing.map((item) => item.id));
  const out = [...existing];
  for (const item of incoming) {
    if (!seen.has(item.id)) {
      out.push(item);
      seen.add(item.id);
    }
  }
  return out;
}

export interface SlotDetailLoadHandlers {
  readonly onStart: () => void;
  readonly onSuccess: (slot: BrowsingCatalogSlot) => void;
  readonly onNotFound: () => void;
  readonly onUnauthorized: (login: string | undefined, reason: string | undefined) => void;
  readonly onError: (message: string) => void;
  readonly onFinally: () => void;
}

/** Loads a full slot (all catalog pages) under `gate`, dropping aborted or stale-scope results. */
export async function runSlotDetailLoad(
  gate: RequestGate,
  client: WebClient,
  slotId: string,
  handlers: SlotDetailLoadHandlers,
): Promise<void> {
  const req = gate.start(slotId);
  handlers.onStart();
  try {
    const found = await fetchFullSlot(client, slotId, req.signal);
    if (!req.isCurrent()) return;
    if (found === undefined) {
      handlers.onNotFound();
      return;
    }
    handlers.onSuccess(found);
  } catch (err) {
    if (!req.isCurrent()) return;
    if (err instanceof WebError && err.status === 401) {
      handlers.onUnauthorized(err.login, err.reason);
      return;
    }
    if (err instanceof WebError && err.status === 404) {
      handlers.onNotFound();
      return;
    }
    handlers.onError(formatError(err));
  } finally {
    if (req.isCurrent()) {
      handlers.onFinally();
    }
  }
}

export interface SlotArtifactsLoadHandlers {
  readonly onStart: (append: boolean) => void;
  readonly onSuccess: (result: {
    readonly artifacts: readonly ArtifactSummary[];
    readonly nextCursor: string | undefined;
    readonly total: number;
    readonly append: boolean;
  }) => void;
  readonly onEmpty: () => void;
  readonly onUnauthorized: (login: string | undefined, reason: string | undefined) => void;
  readonly onError: (message: string) => void;
  readonly onFinally: (append: boolean) => void;
}

/** Loads one page of slot Artifacts under `gate`, with abort/scope protection and cursor paging. */
export async function runSlotArtifactsLoad(
  gate: RequestGate,
  client: WebClient,
  slotId: string,
  opts: { readonly cursor?: string | undefined },
  handlers: SlotArtifactsLoadHandlers,
): Promise<void> {
  const append = opts.cursor !== undefined;
  const req = gate.start(slotId);
  handlers.onStart(append);
  try {
    const res = await client.listArtifacts({
      slot: slotId,
      ...(opts.cursor !== undefined ? { cursor: opts.cursor } : {}),
      signal: req.signal,
    });
    if (!req.isCurrent()) return;
    handlers.onSuccess({
      artifacts: res.artifacts,
      nextCursor: res.next_cursor,
      total: res.total,
      append,
    });
  } catch (err) {
    if (!req.isCurrent()) return;
    if (err instanceof WebError && err.status === 401) {
      handlers.onUnauthorized(err.login, err.reason);
      return;
    }
    if (err instanceof WebError && err.status === 404) {
      handlers.onEmpty();
      return;
    }
    handlers.onError(formatError(err));
  } finally {
    if (req.isCurrent()) {
      handlers.onFinally(append);
    }
  }
}

export interface TableDetailLoadHandlers {
  readonly onStart: () => void;
  readonly onSuccess: (resolved: {
    readonly slot: BrowsingCatalogSlot;
    readonly table: BrowsingCatalogTable;
  }) => void;
  readonly onNotFound: () => void;
  readonly onUnauthorized: (login: string | undefined, reason: string | undefined) => void;
  readonly onError: (message: string) => void;
  readonly onFinally: () => void;
}

/**
 * Resolves `(slotId, tableId)` and fetches full table metadata under `gate`, aborting and dropping
 * any stale answer if the active route changes across either request step.
 */
export async function runTableDetailLoad(
  gate: RequestGate,
  client: WebClient,
  slotId: string,
  tableId: string,
  handlers: TableDetailLoadHandlers,
): Promise<void> {
  const scope = `${slotId}/${tableId}`;
  const req = gate.start(scope);
  handlers.onStart();
  try {
    const resolved = await client.resolveTableById(slotId, tableId, req.signal);
    if (!req.isCurrent()) return;
    if (resolved === undefined) {
      handlers.onNotFound();
      return;
    }
    const detailRes = await client.getTable(
      resolved.slot.slot_id,
      resolved.table.table,
      req.signal,
    );
    if (!req.isCurrent()) return;
    const detail = detailRes.tables[0];
    if (detail === undefined) {
      handlers.onNotFound();
      return;
    }
    handlers.onSuccess({ slot: resolved.slot, table: detail });
  } catch (err) {
    if (!req.isCurrent()) return;
    if (err instanceof WebError && err.status === 401) {
      handlers.onUnauthorized(err.login, err.reason);
      return;
    }
    if (err instanceof WebError && err.status === 404) {
      handlers.onNotFound();
      return;
    }
    handlers.onError(formatError(err));
  } finally {
    if (req.isCurrent()) {
      handlers.onFinally();
    }
  }
}
