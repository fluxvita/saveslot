// The HTTP surface's request and response helpers, shared by `/v1` (./api.ts) and the web viewer's
// `/web` (./web.ts): a JSON body read within its limit, a JSON response that closes a connection
// whose request has not arrived whole, a header read as one value.

import type { IncomingMessage, ServerResponse } from "node:http";
import { MAX_JSON_DEPTH, nestsDeeperThan } from "@fluxvita/saveslot-contract";
import { ContractError, isJsonNumber, keepNumberText } from "@fluxvita/saveslot-service";
import { MAX_BODY_BYTES } from "./internal/limits.ts";

export { MAX_BODY_BYTES };

type Obj = Record<string, unknown>;

/** How long a connection closed before its request arrived whole is kept for the response to be read. */
const CLOSE_GRACE_MS = 1000;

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

/** UTF-8, refusing bytes that are not well-formed rather than replacing them (05-surfaces §13). */
const UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/**
 * The body as a JSON object, read as it arrives, cut off past the limit. Its bytes are UTF-8: bytes
 * that are not well-formed UTF-8 are refused (`invalid_argument`, `malformed`), as a text header's
 * are, never turned into U+FFFD, so that what is stored is what was sent (05-surfaces §13). With
 * `writeValues`, a JSON number among a write's values is kept with the text it has in the body
 * (04-contract §1 «The encoding of values»: on HTTP it is parsed from its original text, not through a double;
 * `writeNumbers`); every other number is a plain one, as without it.
 */
export async function readBody(req: IncomingMessage, writeValues = false): Promise<Obj> {
  return (await readBodyText(req, writeValues)).body;
}

/** The body as a JSON object, and as the text it was (`writeValues` as for `readBody`). */
export async function readBodyText(
  req: IncomingMessage,
  writeValues = false,
): Promise<{ body: Obj; text: string }> {
  if (!isJson(req)) {
    throw new ContractError(
      "invalid_argument",
      "the body is JSON (Content-Type: application/json)",
      { reason: "malformed", param: "" },
    );
  }
  const bytes = await readBytes(req);
  let text: string;
  try {
    text = UTF8.decode(bytes);
  } catch {
    throw new ContractError("invalid_argument", "the body is not UTF-8", {
      reason: "malformed",
      param: "",
    });
  }
  // Past the limit before it is parsed: nothing after this walks a body deeper (05-surfaces §13).
  if (nestsDeeperThan(text, MAX_JSON_DEPTH)) {
    throw new ContractError(
      "invalid_argument",
      `the body nests deeper than ${MAX_JSON_DEPTH} levels of objects and arrays`,
      { reason: "malformed", param: "" },
    );
  }
  let v: unknown;
  try {
    v = writeValues ? JSON.parse(text, keepNumberText) : JSON.parse(text);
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
  return { body: writeValues ? writeNumbers(v as Obj) : (v as Obj), text };
}

/** The keys of a write's op, and of a premise in it, that hold field values (04-contract-types §5.1). */
const VALUE_KEYS: ReadonlySet<string> = new Set(["set", "entity_key", "external_key"]);

/** A number kept with its text (`keep`), or made a plain one, everywhere in `v`. */
function numbers(v: unknown, keep: boolean): unknown {
  if (isJsonNumber(v)) return keep ? v : v.valueOf();
  if (Array.isArray(v)) return v.map((x) => numbers(x, keep));
  if (v !== null && typeof v === "object") {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, numbers(x, keep)]));
  }
  return v;
}

/**
 * A write's body read with every number's text kept: the text stays only in the field values, those
 * of each op's `set`, `entity_key` and `external_key` and of each of its premises' `entity_key`
 * (a quantity's `value` among them), where the kernel reads a decimal or an integer from it; every
 * other number (`sv`, a premise's position, …) is made a plain one, as the rest of the service
 * expects.
 */
export function writeNumbers(body: Obj): Obj {
  const valuesIn = (o: unknown): unknown =>
    o !== null && typeof o === "object" && !Array.isArray(o)
      ? Object.fromEntries(
          Object.entries(o).map(([k, x]) => [
            k,
            VALUE_KEYS.has(k)
              ? numbers(x, true)
              : k === "premises" && Array.isArray(x)
                ? x.map(valuesIn)
                : numbers(x, false),
          ]),
        )
      : numbers(o, false);
  return Object.fromEntries(
    Object.entries(body).map(([k, x]) => [
      k,
      k === "ops" && Array.isArray(x) ? x.map(valuesIn) : numbers(x, false),
    ]),
  );
}

/**
 * Sends a response: `body` as JSON, or, when it is bytes, those of a JSON text as they are.
 *
 * One sent before the request has arrived whole (a refusal before the body is read, or a body cut
 * off at the limit) closes the connection: the rest of the request is never read, and its bytes are
 * never taken for a next request on the same connection.
 */
export function send(
  req: IncomingMessage,
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Obj = {},
): void {
  const text = body instanceof Uint8Array ? body : JSON.stringify(body);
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
