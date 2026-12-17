// The host and the path a request names (13-web-viewer/01-origins §1), its target's form told in
// this one place (RFC 9112 §3.2):
//
// - origin form (`/v1/…`): the host is `Host`, taken as it came; the path is the target's own, a
//   leading `//` included (a URL parser given it alone would read what follows as a host);
// - absolute form (`https://example.com/v1/…`): the host is the target's authority, as written,
//   and `Host` is ignored (RFC 9112 §3.2.2), so that the target and `Host` cannot name two origins;
// - asterisk form (`*`): only for `OPTIONS`, the host `Host`;
// - anything else, and an absolute-form target this service cannot be the origin of: refused.

import type { IncomingMessage } from "node:http";

/** A target in absolute form: a scheme, then `//`, then the authority up to the path. */
const ABSOLUTE = /^([A-Za-z][A-Za-z0-9+.-]*):\/\/([^/?#]*)/;

/** What a request's target names. */
export interface RequestTarget {
  /** `Host`, or an absolute-form target's authority; `undefined` when `Host` is not there. */
  readonly host: string | undefined;
  /** The path, as a URL normalises it; `*` for the asterisk form. */
  readonly path: string;
}

/**
 * The host and path the request names; `null` for a target to refuse with 400: an absolute-form
 * one with a scheme other than `http` or `https`, with user information (RFC 9110 §4.2.4), even
 * empty, with an empty authority, or that is no URL; an asterisk-form one but for `OPTIONS`; one
 * of no form this service takes. A path that begins `//` is one no route has: the caller answers
 * it as it answers a path it does not serve.
 */
export function requestTarget(req: IncomingMessage): RequestTarget | null {
  const target = req.url ?? "/";
  if (target.startsWith("/")) {
    try {
      return { host: req.headers.host, path: new URL(`http://local${target}`).pathname };
    } catch {
      return null;
    }
  }
  if (target === "*") {
    return req.method === "OPTIONS" ? { host: req.headers.host, path: "*" } : null;
  }
  const m = ABSOLUTE.exec(target);
  if (m === null) return null;
  const scheme = (m[1] as string).toLowerCase();
  const authority = m[2] as string;
  if (scheme !== "http" && scheme !== "https") return null;
  if (authority === "" || authority.includes("@")) return null;
  try {
    return { host: authority, path: new URL(target).pathname };
  } catch {
    return null;
  }
}
