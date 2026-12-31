// How a page was left to sign in, put back when it returns (docs/spec/13-web-viewer/02-sessions.md
// §2.3 «An open page whose session expired»): its history entry's state (a table's filters, order and
// page), the place scrolled to, and the blocks opened. The history entry it returns to is a new one, so
// this tab's `sessionStorage` holds them meanwhile. Whatever the next page load of the tab is, it takes
// them out; they are used only by the same person, on the same address, after a sign-in completed.

export const LEFT_AS_KEY = "saveslot.left_as";

/** Longer than a sign-in takes: what is left there longer is of something else. */
export const LEFT_AS_MS = 10 * 60_000;

export interface PageAsLeft {
  /** `history.state`. */
  readonly state: unknown;
  readonly scroll: number;
  /** The IDs of an Artifact's blocks. */
  readonly opened: readonly string[];
}

interface Kept extends PageAsLeft {
  readonly at: number;
  readonly user: string;
  readonly path: string;
}

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function forgetLeftAs(store: Store): void {
  try {
    store.removeItem(LEFT_AS_KEY);
  } catch {}
}

/** Where it cannot be kept (no storage, no room), the page comes back at its start. */
export function keepLeftAs(store: Store, kept: Kept): void {
  forgetLeftAs(store);
  try {
    store.setItem(LEFT_AS_KEY, JSON.stringify(kept));
  } catch {}
}

/** Takes out what is kept, and says for whom, where and until when it is to be used. */
export function takeLeftAs(
  store: Store,
): (now: {
  readonly at: number;
  readonly user: string;
  readonly path: string;
}) => PageAsLeft | undefined {
  let kept: Partial<Kept> | null = null;
  try {
    const text = store.getItem(LEFT_AS_KEY);
    forgetLeftAs(store);
    if (text !== null) kept = JSON.parse(text) as Partial<Kept> | null;
  } catch {}
  return ({ at, user, path }) => {
    if (kept === null || typeof kept !== "object") return undefined;
    if (kept.user !== user || kept.path !== path) return undefined;
    if (typeof kept.at !== "number" || !(Math.abs(at - kept.at) < LEFT_AS_MS)) return undefined;
    const { state = null, scroll, opened } = kept;
    if (typeof scroll !== "number" || !Array.isArray(opened)) return undefined;
    return { state, scroll, opened: opened.filter((x) => typeof x === "string") };
  };
}
