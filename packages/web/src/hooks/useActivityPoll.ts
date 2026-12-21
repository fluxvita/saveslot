// Long-poll hook over `GET /web/activity` for browsing pages (#639).
// Never auto-reloads data: only raises a quiet banner flag when matching activity arrives.
// Pauses while the tab is hidden, cancels cleanly on unmount/change via AbortController, and
// strictly honors 429 `rate_limited` `retry_after` backoff and 401 session expiry.

import type { ActivityEntry, ActivityPosition } from "@fluxvita/saveslot-contract";
import { useCallback, useEffect, useRef, useState } from "react";
import { type WebClient, WebError } from "../client.ts";

const DEFAULT_WAIT_MS = 25_000;
const MIN_FAST_POLL_MS = 2_000;
const DEFAULT_RATE_LIMIT_SEC = 5;
const MAX_ERROR_BACKOFF_MS = 30_000;

export interface ActivityPollState {
  readonly hasUpdates: boolean;
  readonly restored: boolean;
  readonly dismissAndAcknowledge: () => void;
}

function matchesTarget(
  entry: ActivityEntry,
  slotId: string | undefined,
  tableId: string | undefined,
): boolean {
  if (slotId !== undefined && entry.slot_id !== slotId) {
    return false;
  }
  if (tableId !== undefined) {
    return entry.tables.some((t) => t.table_id === tableId);
  }
  return true;
}

export function useActivityPoll({
  client,
  slot,
  slotId,
  tableId,
  enabled,
  onUnauthorized,
}: {
  readonly client: WebClient;
  readonly slot?: string | undefined;
  readonly slotId?: string | undefined;
  readonly tableId?: string | undefined;
  readonly enabled: boolean;
  readonly onUnauthorized: (login: string | undefined, reason: string | undefined) => void;
}): ActivityPollState {
  const [hasUpdates, setHasUpdates] = useState(false);
  const [restored, setRestored] = useState(false);
  const positionRef = useRef<ActivityPosition | "end">("end");
  const latestPositionRef = useRef<ActivityPosition | "end">("end");
  const resetSeqRef = useRef(0);
  const wakeRef = useRef<(() => void) | null>(null);

  // Reset cursor and banner whenever the viewed slot/table changes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: slot/slotId/tableId are intentional reset keys.
  useEffect(() => {
    positionRef.current = "end";
    latestPositionRef.current = "end";
    setHasUpdates(false);
    setRestored(false);
    resetSeqRef.current += 1;
    wakeRef.current?.();
  }, [slot, slotId, tableId]);

  const dismissAndAcknowledge = useCallback(() => {
    positionRef.current = latestPositionRef.current;
    setHasUpdates(false);
    setRestored(false);
    resetSeqRef.current += 1;
    wakeRef.current?.();
  }, []);

  useEffect(() => {
    if (!enabled) return;

    let cancelled = false;
    let activeController: AbortController | null = null;
    let sleepTimer: number | null = null;
    let errorAttempt = 0;

    const clearSleep = () => {
      if (sleepTimer !== null) {
        window.clearTimeout(sleepTimer);
        sleepTimer = null;
      }
    };

    const sleep = (ms: number, signal: AbortSignal) =>
      new Promise<void>((resolve) => {
        if (cancelled || signal.aborted) {
          resolve();
          return;
        }
        const finish = () => {
          clearSleep();
          signal.removeEventListener("abort", finish);
          resolve();
        };
        signal.addEventListener("abort", finish, { once: true });
        sleepTimer = window.setTimeout(finish, ms);
      });

    const isHidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";

    const startLoop = async () => {
      while (!cancelled) {
        if (isHidden()) {
          return;
        }
        const cycleSeq = resetSeqRef.current;
        const controller = new AbortController();
        activeController = controller;
        wakeRef.current = () => controller.abort();
        const startedAt = Date.now();

        try {
          const res = await client.getActivity({
            ...(slot !== undefined ? { slot } : {}),
            after: positionRef.current,
            wait_ms: DEFAULT_WAIT_MS,
            signal: controller.signal,
          });
          if (cancelled || controller.signal.aborted || cycleSeq !== resetSeqRef.current) {
            continue;
          }
          errorAttempt = 0;
          latestPositionRef.current = res.next_position;
          positionRef.current = res.next_position;

          if (res.entries.some((entry) => matchesTarget(entry, slotId, tableId))) {
            setHasUpdates(true);
          }

          // Guard against fast empty replies (for example dev mocks or proxies that drop wait_ms).
          const elapsed = Date.now() - startedAt;
          if (!res.has_more && elapsed < 1_000) {
            await sleep(MIN_FAST_POLL_MS, controller.signal);
          }
        } catch (err) {
          if (cancelled || controller.signal.aborted || cycleSeq !== resetSeqRef.current) {
            continue;
          }
          if (err instanceof WebError && err.status === 401) {
            onUnauthorized(err.login, err.reason);
            return;
          }
          if (err instanceof WebError && err.status === 410 && err.code === "handle_expired") {
            positionRef.current = "end";
            latestPositionRef.current = "end";
            setRestored(true);
            setHasUpdates(true);
            await sleep(MIN_FAST_POLL_MS, controller.signal);
            continue;
          }
          if (err instanceof WebError && err.status === 429 && err.code === "rate_limited") {
            const waitSec = Math.max(err.retryAfter ?? DEFAULT_RATE_LIMIT_SEC, 1);
            await sleep(waitSec * 1_000, controller.signal);
            continue;
          }
          // Back off on transient network/server errors without spinning.
          errorAttempt = Math.min(errorAttempt + 1, 5);
          const backoffMs = Math.min(1_000 * 2 ** errorAttempt, MAX_ERROR_BACKOFF_MS);
          await sleep(backoffMs, controller.signal);
        } finally {
          if (activeController === controller) {
            activeController = null;
          }
        }
      }
    };

    const handleVisibility = () => {
      if (isHidden()) {
        clearSleep();
        activeController?.abort();
      } else if (!cancelled && activeController === null) {
        void startLoop();
      }
    };

    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibility);
    }

    if (!isHidden()) {
      void startLoop();
    }

    return () => {
      cancelled = true;
      clearSleep();
      activeController?.abort();
      wakeRef.current = null;
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibility);
      }
    };
  }, [client, enabled, onUnauthorized, slot, slotId, tableId]);

  return { hasUpdates, restored, dismissAndAcknowledge };
}
