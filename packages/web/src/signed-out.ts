// That the person signed out in this browser (docs/spec/13-web-viewer/02-sessions.md §2.3 «Signing out
// on the web»): kept for this origin, for all its tabs, so that a page without a session does not sign
// in by itself where the service it signs in with still knows them. It says nothing of who it was. Where
// the browser keeps nothing, pages do as if nobody had signed out.

export const SIGNED_OUT_KEY = "saveslot.signed_out";

export type SignedOutStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** What is kept for all tabs; reading the property itself can be refused. */
function shared(): SignedOutStore | undefined {
  try {
    return (globalThis as { localStorage?: SignedOutStore }).localStorage;
  } catch {
    return undefined;
  }
}

export function keepSignedOut(store: SignedOutStore | undefined = shared()): void {
  try {
    store?.setItem(SIGNED_OUT_KEY, "1");
  } catch {}
}

/** The person asked to sign in, or did. */
export function forgetSignedOut(store: SignedOutStore | undefined = shared()): void {
  try {
    store?.removeItem(SIGNED_OUT_KEY);
  } catch {}
}

export function hasSignedOut(store: SignedOutStore | undefined = shared()): boolean {
  try {
    return (store?.getItem(SIGNED_OUT_KEY) ?? null) !== null;
  } catch {
    return false;
  }
}
