// What the sandboxed page asks the service, on the two endpoints under `/s/` only
// (docs/spec/12-artifacts/07-public-links.md «8. The sandboxed page, the relay page and the
// endpoints»). The page has no origin: its requests carry no cookie, and the browser asks the
// endpoint first whether it takes JSON.

import type {
  ParamValue,
  PublicEvaluateResult,
  SharedEvaluateResult,
} from "@fluxvita/saveslot-contract";
import { parseRetryAfter, serviceError, WebError } from "../web-error.ts";

export interface EvaluateOptions {
  readonly params?: Readonly<Record<string, ParamValue>>;
  readonly etag?: string;
  readonly signal?: AbortSignal;
}

async function post<T>(
  path: string,
  body: Readonly<Record<string, unknown>>,
  o: EvaluateOptions,
): Promise<T> {
  const r = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "omit",
    cache: "no-store",
    referrerPolicy: "no-referrer",
    body: JSON.stringify({
      ...body,
      ...(o.etag !== undefined ? { if_none_match: o.etag } : {}),
    }),
    ...(o.signal !== undefined ? { signal: o.signal } : {}),
  });
  const answer: unknown = await r.json().catch(() => undefined);
  if (r.ok && answer !== undefined) return answer as T;
  const refused = serviceError(answer);
  throw new WebError(r.status, refused, parseRetryAfter(r.headers.get("retry-after"), refused));
}

/** By a link's token; the parameters are at their defaults. */
export const evaluatePublic = (token: string, o: EvaluateOptions) =>
  post<PublicEvaluateResult>("/s/evaluate", { token }, o);

/** By a view credential. */
export const evaluateShared = (view: string, o: EvaluateOptions) =>
  post<SharedEvaluateResult>(
    "/s/shared/evaluate",
    { view, ...(o.params !== undefined ? { params: o.params } : {}) },
    o,
  );
