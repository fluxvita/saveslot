// Pages of one browser learning that another user signed in (docs/spec/13-web-viewer/02-sessions.md
// §3.1). In server mode the session is the browser's cookie: when a tab signs in as someone else,
// the requests of the tabs still open are refused (`csrf_mismatch`). So that they need not make one
// to learn it, each page says on a channel whose it is when it opens; one of another user reads
// its session again.

import type { ChannelLike } from "./activity-hub.ts";

export const IDENTITY_CHANNEL = "saveslot-web-user";

/**
 * Says this page is `user`'s, and calls `other` when a page of another user says so, `same` when
 * another page of this one does: it has just been opened, or signed in.
 */
export function announceUser(
  channel: ((name: string) => ChannelLike) | undefined,
  user: string,
  other: () => void,
  same?: () => void,
): () => void {
  if (channel === undefined) return () => {};
  const c = channel(IDENTITY_CHANNEL);
  c.onmessage = (e) => {
    const said = (e.data as { user?: unknown } | null)?.user;
    if (typeof said !== "string") return;
    if (said !== user) other();
    else same?.();
  };
  c.postMessage({ user });
  return () => {
    c.onmessage = null;
    c.close();
  };
}
