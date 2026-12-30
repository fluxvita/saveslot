// The addresses of the sandboxed page (`/s/`) and the relay page (`/shared/open`)
// (docs/spec/12-artifacts/07-public-links.md «8. The sandboxed page, the relay page and the
// endpoints»). What they hand each other is in the fragment, which no browser sends to a server:
//
//   t  the link's token
//   s  a share's ID, which is no credential: from the list, and of a page that had a credential
//   v  the view credential, to the sandboxed page only
//   p  the parameters chosen, beside `s` or `v`, so that a new credential does not lose them
//
// Each goes to the other's fixed address: nothing in a fragment says where to go.

import type { ParamValue } from "@fluxvita/saveslot-contract";

export const SANDBOX_PATH = "/s/";
export const RELAY_PATH = "/shared/open";

/** What is opened: a link's token, or a share. */
export type Opened = { readonly token: string } | { readonly share: string };
export type Chosen = Readonly<Record<string, ParamValue>>;

export interface Fragment {
  readonly opened?: Opened;
  readonly view?: string;
  readonly chosen?: Chosen;
}

export function readFragment(hash: string): Fragment {
  const f = new URLSearchParams(hash.replace(/^#/, ""));
  const [token, share, view, p] = ["t", "s", "v", "p"].map((k) => f.get(k) || undefined);
  const chosen = p === undefined ? undefined : chosenIn(p);
  return {
    ...(token !== undefined
      ? { opened: { token } }
      : share !== undefined
        ? { opened: { share } }
        : {}),
    ...(view !== undefined ? { view } : {}),
    ...(chosen !== undefined ? { chosen } : {}),
  };
}

/** The service checks each value; here only that it is an object. */
function chosenIn(text: string): Chosen | undefined {
  try {
    const v: unknown = JSON.parse(text);
    return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Chosen) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The share a view credential names. It is signed and not encrypted (`<key>.<what it holds>.<mac>`,
 * the share first), and nothing rests on what is read of it here: the service is asked.
 */
export function shareOf(view: string): string | undefined {
  try {
    const held: unknown = JSON.parse(
      atob((view.split(".")[1] ?? "").replaceAll("-", "+").replaceAll("_", "/")),
    );
    const share: unknown = Array.isArray(held) ? held[0] : undefined;
    return typeof share === "string" ? share : undefined;
  } catch {
    return undefined;
  }
}

const withFragment = (path: string, f: Fragment): string => {
  const out = new URLSearchParams();
  if (f.view !== undefined) out.set("v", f.view);
  if (f.opened !== undefined)
    if ("token" in f.opened) out.set("t", f.opened.token);
    else out.set("s", f.opened.share);
  if (f.chosen !== undefined) out.set("p", JSON.stringify(f.chosen));
  return out.size > 0 ? `${path}#${out}` : path;
};

export const relayAddress = (f: Omit<Fragment, "view">): string => withFragment(RELAY_PATH, f);
export const sandboxAddress = (f: Fragment): string => withFragment(SANDBOX_PATH, f);
