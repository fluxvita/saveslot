// A request's ID, for the service log only (docs/zh-CN/spec/02-architecture.md §9 «The service log»;
// 05-surfaces §14): the one a trusted proxy gave in `X-Request-Id` when it is of its shape, else
// one made here. Never used for idempotency, as a key, or in an error body.

import { randomBytes } from "node:crypto";

/** The header a request's ID comes in and goes back in. */
export const REQUEST_ID_HEADER = "x-request-id";

/** What an ID given by a proxy may be: 1 to 128 of these characters. */
const GIVEN = /^[A-Za-z0-9._:-]{1,128}$/;

/** A new request ID: `req_` and 32 hex digits. */
export const newRequestId = (): string => `req_${randomBytes(16).toString("hex")}`;

/**
 * The request's ID: `given` (the `X-Request-Id` header as received) when the request came from a
 * trusted proxy and it is one value of the shape; else a new one. A header given twice is not one
 * value.
 */
export function requestIdOf(o: {
  readonly given: string | readonly string[] | undefined;
  readonly fromTrustedProxy: boolean;
}): string {
  const given = o.given;
  if (o.fromTrustedProxy && typeof given === "string" && GIVEN.test(given)) return given;
  return newRequestId();
}

const ids = new WeakMap<object, string>();

/** Keeps a request's ID with the request, for whoever writes its lines. */
export function rememberRequestId(request: object, id: string): void {
  ids.set(request, id);
}

/** The ID kept with a request; undefined for one the server did not take in. */
export function requestIdFor(request: object): string | undefined {
  return ids.get(request);
}
