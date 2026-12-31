// What sharing an Artifact gives and with whom it is shared (`artifact.shares`), for its page
// (docs/spec/13-web-viewer/05-browsing.md «Sharing one's own Artifact»).

import type { ArtifactSharesResult } from "@fluxvita/saveslot-contract";
import { useCallback, useEffect, useRef, useState } from "react";
import { type WebClient, WebError } from "../client.ts";

export interface Shares {
  /** As last read. */
  readonly value?: ArtifactSharesResult;
  /** The last read failed: `value`, when there is one, is of an earlier read. */
  readonly failed?: unknown;
  readonly loading: boolean;
}

/**
 * What the owner was last shown: the `acceptance` of what sharing gives, and the revision on the
 * page. What is sent agrees to what is shown, so another one is shown before it is agreed to.
 */
export interface Seen {
  readonly acceptance: string | undefined;
  readonly rev: number;
}

/** Read once the page is there, and again when asked; not at all when `on` is false. */
export function useShares(
  client: WebClient,
  artifact: string,
  on: boolean,
  onUnauthorized: (login: string | undefined, reason: string | undefined) => void,
): Shares & { readonly reload: () => Promise<void> } {
  const [shares, setShares] = useState<Shares>({ loading: on });
  const reading = useRef<AbortController | null>(null);
  const reload = useCallback(async () => {
    if (!on) return;
    reading.current?.abort();
    const controller = new AbortController();
    reading.current = controller;
    const { signal } = controller;
    setShares(({ value }) => ({ ...(value !== undefined ? { value } : {}), loading: true }));
    await client.listShares(artifact, signal).then(
      (value) => {
        if (!signal.aborted) setShares({ value, loading: false });
      },
      (failed: unknown) => {
        if (signal.aborted) return;
        if (failed instanceof WebError && failed.status === 401)
          onUnauthorized(failed.login, failed.reason);
        else setShares((was) => ({ ...was, failed, loading: false }));
      },
    );
  }, [client, artifact, on, onUnauthorized]);
  useEffect(() => {
    void reload();
    return () => reading.current?.abort();
  }, [reload]);
  return { ...shares, reload };
}

/** A share or a public link nobody can use any more: there is nothing to remove, only to take off. */
export const unusable = (x: { readonly state: string }) =>
  x.state === "restored" || x.state === "account_unknown";

/** What the head of the page says: who can see it now, and what the owner has to see to. */
export function seenBy({ shares, public: link }: ArtifactSharesResult) {
  const all = [...shares, ...(link !== undefined ? [link] : [])];
  const pausedCount = all.filter((x) => x.state === "paused").length;
  const restoredCount = all.filter((x) => x.state === "restored").length;
  return {
    anyone: link?.state === "active",
    ...(link?.state === "active" && link.text_changed_at !== undefined
      ? { textChangedAt: link.text_changed_at }
      : {}),
    people: shares.filter((x) => x.state === "active" || x.state === "not_opened").length,
    paused: pausedCount > 0,
    pausedCount,
    restored: restoredCount > 0,
    restoredCount,
  };
}

/** Whom the deletion of it takes it from: those who see it, or would once it is resumed. */
export const sharedWith = ({ shares, public: link }: ArtifactSharesResult) => ({
  people: shares.filter((x) => !unusable(x) && x.state !== "expired").length,
  anyone: link !== undefined && link.state !== "restored",
});
