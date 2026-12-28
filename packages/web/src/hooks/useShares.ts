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

/** Read once the page is there, and again when asked; not at all when `on` is false. */
export function useShares(
  client: WebClient,
  artifact: string,
  on: boolean,
  onUnauthorized: (login: string | undefined, reason: string | undefined) => void,
): Shares & { readonly reload: () => void } {
  const [shares, setShares] = useState<Shares>({ loading: on });
  const reading = useRef<AbortController | null>(null);
  const reload = useCallback(() => {
    if (!on) return;
    reading.current?.abort();
    const controller = new AbortController();
    reading.current = controller;
    const { signal } = controller;
    setShares(({ value }) => ({ ...(value !== undefined ? { value } : {}), loading: true }));
    client.listShares(artifact, signal).then(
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
    reload();
    return () => reading.current?.abort();
  }, [reload]);
  return { ...shares, reload };
}

/** What the owner has to see to: how many of each. */
export function toSeeTo({ invitations, shares }: ArtifactSharesResult) {
  return {
    paused: shares.filter((x) => x.state === "paused").length,
    restored: shares.filter((x) => x.state === "restored").length,
    accepted: invitations.filter((x) => x.status === "accepted" || x.status === "stalled").length,
  };
}

/** The accounts that see it, or would once it is resumed or its data is back. */
export const sharedWith = ({ shares }: ArtifactSharesResult): number =>
  shares.filter((x) => x.state !== "restored" && x.state !== "account_unknown").length;
