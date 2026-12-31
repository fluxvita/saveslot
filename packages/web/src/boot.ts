// What the page does once when it loads, outside React (React may run an effect twice): takes the
// one-time code out of the address, redeems it once (in server mode with the `code_verifier` this
// tab kept, then back to the path it kept; 02-sessions §2.1 step 3, 03-local-access §2), or reads
// the session it has. In server mode, a page that loads with no session and no code starts the
// sign-in itself (§2.1 step 1), unless the person signed out in this browser (./signed-out.ts); a
// redemption that failed and local mode (no login entry) stay on the signed-out page too, so nothing
// redirects back and forth.

import { type WebClient, WebError } from "./client.ts";
import { type PageAsLeft, takeLeftAs } from "./left-as.ts";
import type { WebSession } from "./session.ts";
import { forgetSignedOut, hasSignedOut, type SignedOutStore } from "./signed-out.ts";
import { beginSignIn, takeSignIn } from "./signin.ts";

/** With the fragment, to come back to after signing in (the display choices, `#share`, a link's token), and never a redemption code. */
export function viewerPath({
  pathname,
  search,
  hash,
}: {
  pathname: string;
  search: string;
  hash: string;
}) {
  const kept = hash
    .slice(1)
    .split("&")
    .filter((x) => x !== "" && !x.startsWith("code="));
  return `${pathname}${search}${kept.length > 0 ? `#${kept.join("&")}` : ""}`;
}

export type BootState =
  | { readonly kind: "signed_out"; readonly login: string | undefined; readonly failed?: string }
  | { readonly kind: "failed"; readonly error: string }
  /** Gone to sign in (§2.1 step 1): the page is being replaced. */
  | { readonly kind: "signing_in" }
  | {
      readonly kind: "ready";
      readonly session: WebSession;
      /** Back from signing in: how the page was left. */
      readonly left?: PageAsLeft;
    };

/** The page's surroundings, given so the steps can be tested without a browser. */
export interface BootPlace {
  /** The address's fragment, without `#`. */
  readonly hash: string;
  /** Takes the fragment out of the address (or goes to `path`), not adding to the history. */
  readonly replace: (path: string | undefined, state?: unknown) => void;
  readonly store: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  /** Where it is kept that the person signed out: the browser's, when not given. */
  readonly shared?: SignedOutStore;
  /**
   * Given on the page's first load only: with no session and no code, the sign-in is started at
   * once, keeping `path` to come back to and going as a whole page to the login entry (`go`). Not
   * given after the person signs out, or when the page reads its session again.
   */
  readonly start?: { readonly path: string; readonly go: (url: string) => void };
}

/** The one-time code in a fragment `code=…`. */
export const codeIn = (hash: string): string | undefined => {
  const m = /(?:^|&)code=([^&]+)/.exec(hash);
  return m?.[1] === undefined ? undefined : decodeURIComponent(m[1]);
};

const failure = (e: unknown) => (e instanceof WebError ? e.code : String(e));

/** Where to sign in when there is no session: the 401's `login` (server mode), or none (local). */
async function signedOut(client: WebClient, failed?: string): Promise<BootState> {
  try {
    await client.readSession();
    return { kind: "failed", error: failed ?? "unexpected" };
  } catch (e) {
    if (e instanceof WebError && e.status === 401)
      return { kind: "signed_out", login: e.login, ...(failed !== undefined ? { failed } : {}) };
    return { kind: "failed", error: failure(e) };
  }
}

/**
 * Never rejects: anything thrown on the way (a fragment that does not decode, the address not
 * replaced) is a `failed` state the page shows, not a page left loading.
 */
export async function boot(client: WebClient, place: BootPlace): Promise<BootState> {
  try {
    return await steps(client, place);
  } catch (e) {
    return { kind: "failed", error: failure(e) };
  }
}

async function steps(client: WebClient, place: BootPlace): Promise<BootState> {
  const code = codeIn(place.hash);
  // The verifier is kept once only: signing in again makes a new one (§2.1 step 3).
  const pending = takeSignIn(place.store);
  // Taken out by any load, whatever comes of it.
  const leftAs = takeLeftAs(place.store);
  let session: WebSession;
  if (code !== undefined) {
    place.replace(undefined);
    try {
      // Redeemed once, never retried: a second redemption voids the first one's session.
      session = await client.redeem(code, pending?.verifier);
    } catch (e) {
      // Where signing in again leads back to: the address holds nothing of it.
      if (pending !== undefined) place.replace(pending.path);
      return signedOut(client, failure(e));
    }
    // Signed out in another tab meanwhile: nothing of before is put back.
    const left =
      pending === undefined || hasSignedOut(place.shared)
        ? undefined
        : leftAs({ at: Date.now(), user: session.user.id, path: pending.path });
    forgetSignedOut(place.shared);
    if (pending !== undefined) place.replace(pending.path, left?.state);
    if (left !== undefined) return { kind: "ready", session, left };
  } else {
    try {
      session = await client.readSession();
    } catch (e) {
      if (e instanceof WebError && e.status === 401) {
        // Server mode, the first load: step 1 at once (§2.1). Local mode has no login entry.
        if (e.login !== undefined && place.start !== undefined && !hasSignedOut(place.shared)) {
          place.start.go(await beginSignIn(place.store, e.login, place.start.path));
          return { kind: "signing_in" };
        }
        return { kind: "signed_out", login: e.login };
      }
      return { kind: "failed", error: failure(e) };
    }
  }
  return { kind: "ready", session };
}
