// The HTTP surface's request and response helpers, shared by `/v1` (./api.ts) and the web viewer's
// `/web` (./web.ts): a JSON body read within its limit, a JSON response that closes a connection
// whose request has not arrived whole, a header read as one value.

import type { IncomingMessage, ServerResponse } from "node:http";
import { ContractError } from "@fluxvita/saveslot-service";

type Obj = Record<string, unknown>;

/** How long a connection closed before its request arrived whole is kept for the response to be read. */
const CLOSE_GRACE_MS = 1000;

/** The request body limit (temporary; 08-open-questions, experiment 4). */
export const MAX_BODY_BYTES = 1024 * 1024;

/** The body's bytes, read as they arrive, cut off past the limit (413 `too_large`). */
export function readBytes(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    req.on("data", (c: Buffer) => {
      if (done) return;
      size += c.length;
      if (size > MAX_BODY_BYTES) {
        done = true;
        req.pause();
        reject(
          new ContractError("too_large", "the request body is too large", {
            reason: "request_body",
            limit_bytes: MAX_BODY_BYTES,
          }),
        );
        return;
      }
      chunks.push(c);
    });
    req.on("error", (e) => {
      if (!done) {
        done = true;
        reject(e);
      }
    });
    req.on("end", () => {
      if (done) return;
      done = true;
      resolve(Buffer.concat(chunks));
    });
  });
}

/** Whether the request says its body is JSON. */
export function isJson(req: IncomingMessage): boolean {
  const type = (req.headers["content-type"] ?? "").split(";")[0]?.trim().toLowerCase();
  return type === "application/json";
}

/** The body as a JSON object, read as it arrives, cut off past the limit. */
export async function readBody(req: IncomingMessage): Promise<Obj> {
  return (await readBodyText(req)).body;
}

/** The body as a JSON object, and as the text it was. */
export async function readBodyText(req: IncomingMessage): Promise<{ body: Obj; text: string }> {
  if (!isJson(req)) {
    throw new ContractError(
      "invalid_argument",
      "the body is JSON (Content-Type: application/json)",
      { reason: "malformed", param: "" },
    );
  }
  const text = (await readBytes(req)).toString("utf8");
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw new ContractError("invalid_argument", "the body is not JSON", {
      reason: "malformed",
      param: "",
    });
  }
  if (v === null || typeof v !== "object" || Array.isArray(v)) {
    throw new ContractError("invalid_argument", "the body is a JSON object", {
      reason: "malformed",
      param: "",
    });
  }
  return { body: v as Obj, text };
}

/**
 * Sends a response. One sent before the request has arrived whole (a refusal before the body is
 * read, or a body cut off at the limit) closes the connection: the rest of the request is never
 * read, and its bytes are never taken for a next request on the same connection.
 */
export function send(
  req: IncomingMessage,
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Obj = {},
): void {
  const text = JSON.stringify(body);
  const close = !req.complete;
  res.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(text),
    "cache-control": "no-store",
    ...(close ? { connection: "close" } : {}),
    ...(headers as Record<string, string>),
  });
  if (close) {
    // Not drained: the request stays paused, so what is left of it is not read past the buffers
    // already full, and the sender is held back by its own. After the response the connection is
    // ended on this side and destroyed only after a grace: destroyed at once (what the HTTP server
    // does after a `Connection: close` response), a client still sending would fail its write and
    // drop the response unread. A request parsed on it meanwhile is not served: after a
    // `Connection: close` response the HTTP server serves none on that connection. A connection
    // already gone (the request destroyed: its socket is null then, or destroyed) is left alone,
    // and the response ends on nothing.
    const socket = req.socket as typeof req.socket | null;
    req.pause();
    if (socket !== null && !socket.destroyed) {
      socket.destroySoon = () => {
        socket.end();
        setTimeout(() => socket.destroy(), CLOSE_GRACE_MS).unref();
      };
    }
  }
  res.end(text);
}

export const header = (req: IncomingMessage, name: string): string | undefined => {
  const v = req.headers[name];
  return Array.isArray(v) ? undefined : v;
};
