// Signing in, in server mode (docs/spec/13-web-viewer/02-sessions.md §2.1): the page makes a
// `code_verifier` (RFC 7636), keeps it and the path to come back to in this tab's
// `sessionStorage`, and goes as a whole page to the login entry with the verifier's S256 digest;
// coming back with `#code=…`, it redeems the code with the verifier it kept, once. Local mode has
// none of this (03-local-access §2): its code is redeemed alone.

/** Where the kept verifier and path are, in `sessionStorage`. */
export const SIGN_IN_KEY = "saveslot.sign_in";

/** What a tab keeps between going to sign in and coming back. */
export interface PendingSignIn {
  readonly verifier: string;
  /** The path the person was viewing, to return to once signed in. */
  readonly path: string;
}

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const base64url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");

/** A new `code_verifier`: 32 random bytes, base64url, 43 characters (RFC 7636 §4.1). */
export function newVerifier(): string {
  return base64url(crypto.getRandomValues(new Uint8Array(32)));
}

/** The verifier's S256 `code_challenge`: base64url of its SHA-256, 43 characters (RFC 7636 §4.2). */
export async function challengeOf(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(digest));
}

/**
 * Step 1: keeps a new verifier and `path` in `store`, and gives the address to go to: `login` (the
 * login entry a 401 names) with the verifier's digest as `code_challenge`.
 */
export async function beginSignIn(store: Store, login: string, path: string): Promise<string> {
  const verifier = newVerifier();
  store.setItem(SIGN_IN_KEY, JSON.stringify({ verifier, path } satisfies PendingSignIn));
  const url = new URL(login, "http://viewer.invalid");
  url.searchParams.set("code_challenge", await challengeOf(verifier));
  // A relative login entry stays relative (the mock's, on the dev server).
  return login.startsWith("/") ? `${url.pathname}${url.search}` : url.toString();
}

/** Step 3's verifier and path, taken out of `store` (kept once only, whatever happens next). */
export function takeSignIn(store: Store): PendingSignIn | undefined {
  const text = store.getItem(SIGN_IN_KEY);
  store.removeItem(SIGN_IN_KEY);
  if (text === null) return undefined;
  try {
    const v = JSON.parse(text) as Partial<PendingSignIn>;
    return typeof v.verifier === "string" && typeof v.path === "string"
      ? { verifier: v.verifier, path: v.path }
      : undefined;
  } catch {
    return undefined;
  }
}
