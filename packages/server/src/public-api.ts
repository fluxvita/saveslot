// What the sandboxed page asks for (12-artifacts/07-public-links «8. The sandboxed page, the relay
// page and the endpoints»), on the viewer origin under `/s/`. That page has no origin and no
// session: these answers can be read by any page, and are given for what the body holds alone. No
// cookie is read or set, and a request with `Authorization` is refused.
//
// The body is JSON whatever its `Content-Type`; a browser asks before it sends one that says so, and
// is answered here.

import type { IncomingMessage, ServerResponse } from "node:http";
import type { PublicEvaluateResult, SharedEvaluateResult } from "@fluxvita/saveslot-contract";
import { ContractError, TenantRateLimiter } from "@fluxvita/saveslot-service";
import { sendError } from "./api.ts";
import { readBytes, send } from "./http-io.ts";
import { VIEWER_HEADERS } from "./web-files.ts";

/** `public.evaluate`, by a link's token. */
export const PUBLIC_EVALUATE_PATH = "/s/evaluate";
/** `shared.evaluate`, by a view credential. */
export const VIEW_EVALUATE_PATH = "/s/shared/evaluate";

/**
 * Requests a minute of one source address, to each of the two endpoints: one with a wrong token, or
 * a credential that is not good, too (07-public-links §5).
 */
export const PUBLIC_SOURCE_PER_MINUTE = 60;

const HEADERS: Readonly<Record<string, string>> = {
  ...VIEWER_HEADERS,
  "cache-control": "no-store",
  "access-control-allow-origin": "*",
  "x-robots-tag": "noindex",
};

const malformed = (param: string) =>
  new ContractError("invalid_argument", `${param || "the body"} is not accepted here`, {
    reason: "malformed",
    param,
  });

export interface PublicApi {
  readonly evaluate: (o: {
    readonly token: unknown;
    readonly ifNoneMatch?: unknown;
  }) => Promise<PublicEvaluateResult>;
  readonly evaluateView: (o: {
    readonly view: unknown;
    readonly params?: unknown;
    readonly ifNoneMatch?: unknown;
  }) => Promise<SharedEvaluateResult>;
  /** Each counts by source address; `PUBLIC_SOURCE_PER_MINUTE` a minute. */
  readonly sources: Readonly<
    Record<typeof PUBLIC_EVALUATE_PATH | typeof VIEW_EVALUATE_PATH, TenantRateLimiter>
  >;
  /** Told of an error that is not the contract's; the answer says nothing of it. */
  readonly failed: (e: unknown) => void;
}

export const publicSources = (monotonic: () => number): PublicApi["sources"] => {
  const one = () =>
    new TenantRateLimiter(PUBLIC_SOURCE_PER_MINUTE, PUBLIC_SOURCE_PER_MINUTE, monotonic);
  return { [PUBLIC_EVALUATE_PATH]: one(), [VIEW_EVALUATE_PATH]: one() };
};

async function bodyOf(req: IncomingMessage): Promise<Readonly<Record<string, unknown>>> {
  let v: unknown;
  const bytes = await readBytes(req);
  try {
    v = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw malformed("");
  }
  if (v === null || typeof v !== "object" || Array.isArray(v)) throw malformed("");
  return v as Record<string, unknown>;
}

/** The headers of every answer; a browser asking what it may send is answered whole (true). */
function begun(req: IncomingMessage, res: ServerResponse): boolean {
  for (const [k, v] of Object.entries(HEADERS)) res.setHeader(k, v);
  if (req.method !== "OPTIONS") return false;
  res.writeHead(204, {
    "access-control-allow-methods": "POST",
    "access-control-allow-headers": "Content-Type",
    "access-control-max-age": "600",
  });
  res.end();
  return true;
}

/** Refuses a request there while the server does not serve, as the page can read it. */
export function refusePublic(req: IncomingMessage, res: ServerResponse, e: ContractError): void {
  if (!begun(req, res)) sendError(req, res, e, { challenge: false });
}

/**
 * Answers a request to `PUBLIC_EVALUATE_PATH` or `VIEW_EVALUATE_PATH` from the source address
 * `remote`. The request line is the caller's: it has neither what the body names nor its hash.
 */
export async function handlePublic(
  api: PublicApi,
  req: IncomingMessage,
  res: ServerResponse,
  remote: string,
  path: typeof PUBLIC_EVALUATE_PATH | typeof VIEW_EVALUATE_PATH,
): Promise<void> {
  if (begun(req, res)) return;
  const open = path === PUBLIC_EVALUATE_PATH;
  const takes = open ? ["token", "if_none_match"] : ["view", "params", "if_none_match"];
  try {
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "access-control-allow-methods": "POST",
        "access-control-allow-headers": "Content-Type",
        "access-control-max-age": "600",
      });
      res.end();
      return;
    }
    if (req.method !== "POST") {
      res.writeHead(405, { allow: "OPTIONS, POST", "content-length": 0 });
      res.end();
      return;
    }
    // Before anything is read: trying tokens is limited, and does not reach the control database.
    try {
      api.sources[path].take(remote);
    } catch (e) {
      // It counts tenants elsewhere, and says so.
      throw e instanceof ContractError
        ? new ContractError("rate_limited", "too many requests; try again", e.detail)
        : e;
    }
    if (req.headers.authorization !== undefined) throw malformed("authorization");
    const body = await bodyOf(req);
    for (const k of Object.keys(body)) if (!takes.includes(k)) throw malformed(k);
    const etag = body["if_none_match"];
    if (etag !== undefined && typeof etag !== "string") throw malformed("if_none_match");
    const { token, view, params } = body;
    const given = etag !== undefined ? { ifNoneMatch: etag } : {};
    send(
      req,
      res,
      200,
      open
        ? await api.evaluate({ token, ...given })
        : await api.evaluateView({ view, ...given, ...(params !== undefined ? { params } : {}) }),
    );
  } catch (e) {
    if (e instanceof ContractError) sendError(req, res, e, { challenge: false });
    else {
      api.failed(e);
      sendError(req, res, new ContractError("internal", "internal error"), { challenge: false });
    }
  }
}
