// The baseline security headers of every server mode response (05-surfaces §14 «Baseline security headers»): what a
// web security assessment looks for, given by the server itself, not left to the proxy in front of
// it. A header a route sets itself is never overwritten: the pages of the authorization server
// carry their own content security policy and referrer policy, and keep them.

import type { ServerResponse } from "node:http";

/** The policy of a response that is not a page: nothing may be loaded from it or framed. */
export const DATA_CONTENT_SECURITY_POLICY = "default-src 'none'; frame-ancestors 'none'";

/** The policy a page gets when it brings none of its own: only that it is not framed. */
export const PAGE_CONTENT_SECURITY_POLICY = "frame-ancestors 'none'";

export interface SecurityHeaderOptions {
  /** The `Strict-Transport-Security` value to send on every response; absent: none is sent. */
  readonly hsts?: string;
}

/** The names (lower case) and the content type of the headers handed to `writeHead`. */
function written(headers: unknown): { names: Set<string>; contentType: string | undefined } {
  const names = new Set<string>();
  let contentType: string | undefined;
  const add = (name: unknown, value: unknown): void => {
    if (typeof name !== "string") return;
    const n = name.toLowerCase();
    names.add(n);
    if (n === "content-type" && typeof value === "string") contentType = value;
  };
  if (Array.isArray(headers)) {
    // Flat (`[name, value, …]`) or a list of pairs.
    if (headers.every((h) => Array.isArray(h))) {
      for (const [name, value] of headers as unknown[][]) add(name, value);
    } else {
      for (let i = 0; i + 1 < headers.length; i += 2) add(headers[i], headers[i + 1]);
    }
  } else if (headers !== null && typeof headers === "object") {
    for (const [name, value] of Object.entries(headers)) add(name, value);
  }
  return { names, contentType };
}

/**
 * Has `res` carry the baseline headers: they are added where the response is written, so that a
 * success, an error, a redirect and an empty 404 all get them, whichever route answers. What the
 * route gives (by `setHeader` or in `writeHead`) wins.
 */
export function addSecurityHeaders(res: ServerResponse, o: SecurityHeaderOptions = {}): void {
  const writeHead = res.writeHead;
  res.writeHead = function (this: ServerResponse, ...args: unknown[]): ServerResponse {
    if (!this.headersSent) {
      const given = written(typeof args[1] === "object" ? args[1] : args[2]);
      const has = (name: string): boolean => given.names.has(name) || this.hasHeader(name);
      const contentType = given.contentType ?? String(this.getHeader("content-type") ?? "");
      const page = /^text\/html\b/i.test(contentType);
      const add = (name: string, value: string): void => {
        if (!has(name)) this.setHeader(name, value);
      };
      add("x-content-type-options", "nosniff");
      add("referrer-policy", "no-referrer");
      if (page) add("x-frame-options", "DENY");
      add(
        "content-security-policy",
        page ? PAGE_CONTENT_SECURITY_POLICY : DATA_CONTENT_SECURITY_POLICY,
      );
      if (o.hsts !== undefined) add("strict-transport-security", o.hsts);
    }
    return (writeHead as (...a: unknown[]) => ServerResponse).apply(this, args);
  } as typeof res.writeHead;
}
