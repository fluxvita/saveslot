// The host a request names (13-web-viewer/01-origins §1). An origin-form target (`/v1/…`) names it
// in `Host`, taken as it came. An absolute-form target (`https://example.com/v1/…`) names it in
// its own authority, and then `Host` is ignored (RFC 9112 §3.2.2): telling the origins apart by
// `Host` there would let the two disagree, the target naming one host and `Host` another.

import type { IncomingMessage } from "node:http";

/** A target in absolute form: a scheme, then `//`. */
const ABSOLUTE = /^([A-Za-z][A-Za-z0-9+.-]*):\/\/([^/?#]*)/;

/**
 * The host the request names: the authority of an absolute-form target, else its `Host` header,
 * each as written, so that both are compared the same way. `undefined` when an origin-form
 * request has no `Host`. `null` for an absolute-form target this service cannot be the origin
 * of: a scheme other than `http` or `https`, user information (RFC 9110 §4.2.4 forbids it), even
 * empty, an empty authority (`http:///x`: a URL parser would take the path's first segment for
 * the host), or a target that is no URL; the caller refuses it with 400.
 */
export function requestHost(req: IncomingMessage): string | undefined | null {
  const target = req.url ?? "/";
  const m = ABSOLUTE.exec(target);
  if (m === null) return req.headers.host;
  const scheme = (m[1] as string).toLowerCase();
  const authority = m[2] as string;
  if (scheme !== "http" && scheme !== "https") return null;
  if (authority === "" || authority.includes("@")) return null;
  try {
    new URL(target);
  } catch {
    return null;
  }
  return authority;
}
