// Asking for an operation that a person confirms elsewhere, and following what comes of it
// (docs/spec/13-web-viewer/05-browsing.md «Operations that need confirmation»).

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  type Asked,
  type AskedFor,
  type AskedKind,
  AskKeys,
  answered,
  askedOf,
  isSettled,
} from "../asked.ts";
import { type WebClient, WebError } from "../client.ts";

const POLL_MS = 3_000;
const FAILED_POLL_MS = 10_000;

const isHidden = () => document.visibilityState === "hidden";

/** Every operation asked for in this tab, by this client. */
export function useAskedList(client: WebClient): readonly Asked[] {
  return useSyncExternalStore(client.asked.subscribe, client.asked.list, client.asked.list);
}

/** Whether one of this kind on `target` is being carried out: no other is started meanwhile. */
export const isExecuting = (list: readonly Asked[], kind: AskedKind, target?: string): boolean =>
  list.some((x) => x.kind === kind && x.target === target && x.status === "executing");

/**
 * Sends one: `asked` when it was recorded and now waits, `done` when the service did it at once;
 * any other refusal is thrown.
 */
export function useAsk(client: WebClient) {
  const [keys] = useState(() => new AskKeys());
  return useCallback(
    async (
      o: AskedFor,
      content: unknown,
      send: (key: string) => Promise<unknown>,
    ): Promise<"asked" | "done"> => {
      try {
        await send(keys.for(content));
        keys.answered();
        return "done";
      } catch (e) {
        if (!(e instanceof WebError)) throw e;
        if (answered(e)) keys.answered();
        const asked = askedOf(e, o);
        if (asked === undefined) throw e;
        client.asked.add(asked);
        return "asked";
      }
    },
    [client, keys],
  );
}

/** Reads where one stands, and gives how long to wait before the next read. Throws a 401 only. */
export async function readAsked(client: WebClient, x: Asked, signal: AbortSignal): Promise<number> {
  try {
    const { status } = await client.getConfirmation(x.id, signal);
    if (!signal.aborted) client.asked.update(x.id, { status, unread: false });
    return POLL_MS;
  } catch (e) {
    if (signal.aborted) return POLL_MS;
    if (e instanceof WebError && e.status === 401) throw e;
    if (e instanceof WebError && e.code === "not_found") {
      client.asked.update(x.id, { status: "unknown", unread: false });
      return POLL_MS;
    }
    client.asked.update(x.id, { unread: true });
    const after = e instanceof WebError ? e.retryAfter : undefined;
    return Math.max(FAILED_POLL_MS, (after ?? 0) * 1000);
  }
}

/**
 * Those started from `place`, their status read every few seconds while the page is seen.
 * `onSettled` is told of each that ended and may have changed something.
 */
export function useAskedAt(
  client: WebClient,
  place: string,
  o: {
    readonly onSettled: (x: Asked) => void;
    readonly onUnauthorized: (login: string | undefined, reason: string | undefined) => void;
  },
): readonly Asked[] {
  const told = useRef(o);
  useEffect(() => {
    told.current = o;
  });

  useEffect(() => {
    const { asked } = client;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let reading = false;
    const stop = () => {
      clearTimeout(timer);
      timer = undefined;
    };
    const read = async () => {
      stop();
      const open = asked.list().filter((x) => x.place === place && !isSettled(x));
      if (reading || signal.aborted || isHidden() || open.length === 0) return;
      reading = true;
      let wait = POLL_MS;
      try {
        for (const x of open) {
          wait = Math.max(wait, await readAsked(client, x, signal));
          if (signal.aborted) return;
          const now = asked.list().find((y) => y.id === x.id);
          if (now !== undefined && ["executed", "failed", "unknown"].includes(now.status))
            told.current.onSettled(now);
        }
      } catch (e) {
        if (e instanceof WebError) told.current.onUnauthorized(e.login, e.reason);
        return;
      } finally {
        reading = false;
      }
      if (!isHidden()) timer = setTimeout(() => void read(), wait);
    };
    const onSeen = () => (isHidden() ? stop() : void read());
    // One just added, with none read before it.
    const unsubscribe = asked.subscribe(() => {
      if (timer === undefined) void read();
    });
    document.addEventListener("visibilitychange", onSeen);
    void read();
    return () => {
      controller.abort();
      stop();
      unsubscribe();
      document.removeEventListener("visibilitychange", onSeen);
    };
  }, [client, place]);

  return useAskedList(client).filter((x) => x.place === place);
}

/** What a dialog works from, read when it opens: undefined until it is there. */
export function useFresh<T>(
  read: (signal: AbortSignal) => Promise<T>,
  onUnauthorized: (login: string | undefined, reason: string | undefined) => void,
): { readonly value: T | undefined; readonly failed: unknown } {
  const [value, setValue] = useState<T>();
  const [failed, setFailed] = useState<unknown>();
  // Once: a page behind the dialog that is drawn again does not change what is being chosen from.
  const first = useRef({ read, onUnauthorized });
  useEffect(() => {
    const { read, onUnauthorized } = first.current;
    const controller = new AbortController();
    const { signal } = controller;
    read(signal).then(
      (x) => {
        if (!signal.aborted) setValue(x);
      },
      (e: unknown) => {
        if (signal.aborted) return;
        if (e instanceof WebError && e.status === 401) onUnauthorized(e.login, e.reason);
        else setFailed(e);
      },
    );
    return () => controller.abort();
  }, []);
  return { value, failed };
}
