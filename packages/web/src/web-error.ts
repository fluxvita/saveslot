// A refused call of the service, as its callers in the browser see it. Apart from the client
// (./client.ts), so that the sandboxed page has it without the rest of the viewer.

import type { WebErrorBody } from "./session.ts";

/**
 * An answer's body as the service's error body, `{"error": {"code": "…", …}}`; undefined for
 * anything else (a gateway's `{"message": "Bad Gateway"}`, an array, a string), which is then no
 * body of the service's, as a non-JSON answer is.
 */
export function serviceError(body: unknown): WebErrorBody | undefined {
  if (body === null || typeof body !== "object") return undefined;
  const e = (body as { error?: unknown }).error;
  if (e === null || typeof e !== "object" || typeof (e as { code?: unknown }).code !== "string")
    return undefined;
  return body as WebErrorBody;
}

/**
 * Parses `retry_after` from the service error body or HTTP `Retry-After` response header (in seconds).
 */
export function parseRetryAfter(
  header: string | null,
  body: WebErrorBody | undefined,
): number | undefined {
  const fromBody = body?.error["retry_after"];
  if (typeof fromBody === "number" && Number.isFinite(fromBody) && fromBody > 0) {
    return Math.ceil(fromBody);
  }
  if (header !== null) {
    const trimmed = header.trim();
    if (/^\d+$/.test(trimmed)) {
      const secs = Number(trimmed);
      if (Number.isFinite(secs) && secs > 0) return secs;
    } else {
      const dateMs = Date.parse(trimmed);
      if (Number.isFinite(dateMs)) {
        const diff = Math.ceil((dateMs - Date.now()) / 1000);
        if (diff > 0) return diff;
      }
    }
  }
  return undefined;
}

/** A refused call: the HTTP status and the error body's code, reason and the rest. */
export class WebError extends Error {
  override readonly name = "WebError";
  readonly status: number;
  readonly code: string;
  readonly reason: string | undefined;
  /** Server mode, 401: where to log in. */
  readonly login: string | undefined;
  /** 429 `rate_limited`: seconds to wait before retrying. */
  readonly retryAfter: number | undefined;
  readonly body: WebErrorBody | undefined;
  constructor(status: number, body: WebErrorBody | undefined, retryAfter?: number) {
    super(body?.error.message ?? body?.error.code ?? `HTTP ${status}`);
    this.status = status;
    // No error body of the service's: the 421 (plain text, 02-sessions §5), or something in front
    // of the service answering.
    this.code = body?.error.code ?? (status === 421 ? "misdirected" : "http_error");
    this.reason = body?.error.reason;
    this.login = body?.login;
    this.retryAfter = retryAfter ?? parseRetryAfter(null, body);
    this.body = body;
  }
}
