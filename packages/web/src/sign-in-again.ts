// An open page whose session expired, or whose session's verified address counts no more
// (docs/spec/13-web-viewer/02-sessions.md §2.3), signs in by itself and comes back to where it was:
// only while it is seen, never over something the person has not saved or asked for, and once. What
// is decided is here, apart from React and the browser, so that it can be tested without either.

/** When this tab last left by itself, in `sessionStorage`. */
export const LEFT_KEY = "saveslot.signed_in_again";

/**
 * How long a tab that left by itself does not leave again. A session lasts for days: one refused
 * this soon after is refused for something that signing in does not mend.
 */
export const NOT_AGAIN_MS = 10 * 60_000;

type Store = Pick<Storage, "getItem" | "setItem">;

/** Whether this tab left by itself a short while ago; also when that cannot be known. */
export function leftLately(store: Store, now: number): boolean {
  try {
    const text = store.getItem(LEFT_KEY);
    if (text === null) return false;
    const at = Number(text);
    // One of the future: the clock was set back.
    return !Number.isFinite(at) || Math.abs(now - at) < NOT_AGAIN_MS;
  } catch {
    return true;
  }
}

/** Keeps that this tab leaves now; false when it cannot be kept, and it is not to leave then. */
export function keepLeft(store: Store, now: number): boolean {
  try {
    store.setItem(LEFT_KEY, String(now));
    return true;
  } catch {
    return false;
  }
}

/** What a page does about a session that signing in again would mend. */
export type Next =
  /** Goes to sign in now. */
  | "leave"
  /** In the background: asks again how the session stands once it is seen. */
  | "wait"
  /** Something of the person's is on the page: says so, and leaves it to them. */
  | "ask"
  /** It left a short while ago and is refused again: the button, no loop. */
  | "stop";

export function nextFor(o: {
  readonly hidden: boolean;
  readonly unsaved: boolean;
  readonly lately: boolean;
}): Next {
  // First: also in the background, what is on the page stays, and it is said there.
  if (o.unsaved) return "ask";
  if (o.lately) return "stop";
  return o.hidden ? "wait" : "leave";
}
