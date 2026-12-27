// The export as an answer: the log's NDJSON, written as it is read (never held whole), in one
// chunked 200. For `GET /v1/export`, for one approved (05-surfaces §14), and for the download of the
// confirmation page (docs/spec/13-web-viewer/08-reverification.md «The confirmation page»).

import type { IncomingMessage, ServerResponse } from "node:http";
import {
  EXPORT_STALL_MS,
  type KernelCall,
  runExport,
  type ServedTenant,
} from "@fluxvita/saveslot-service";

/**
 * Writes the export and says whether it went out whole. A failure before the first line is thrown,
 * for an ordinary error answer. A failure after it cannot change the status already sent: the
 * connection is cut, which the reader sees as a cut-off answer, and the manifest's counts let it
 * tell. The caller going away stops the read: the next line's write throws inside the read
 * transaction, which rolls back.
 */
export async function streamExport(
  req: IncomingMessage,
  res: ServerResponse,
  o: {
    readonly tenant: ServedTenant;
    readonly call: KernelCall;
    readonly warn: (event: string, fields: Readonly<Record<string, string>>) => void;
    /** How long it waits for its reader to take what was written (EXPORT_STALL_MS when absent). */
    readonly stallMs?: number;
    /** Headers beside the type and `no-store`. */
    readonly headers?: Readonly<Record<string, string>>;
    /** Told once the answer has begun: an export confirmed is done from then on. */
    readonly done?: () => Promise<void>;
  },
): Promise<"whole" | "cut"> {
  let started = false;
  // The connection, not the request: a request whose body was read is itself `destroyed`.
  const gone = () => res.destroyed || res.writableEnded || req.socket.destroyed;
  try {
    await runExport({
      tenant: o.tenant,
      call: o.call,
      warn: o.warn,
      sink: async (line) => {
        if (gone()) throw new Error("the reader went away");
        if (!started) {
          started = true;
          res.writeHead(200, {
            ...o.headers,
            "content-type": "application/x-ndjson",
            "cache-control": "no-store",
          });
          await o.done?.();
        }
        // Written as bytes, never as a string: the response counts what it holds in bytes, but
        // the socket counts a string in characters. With text outside ASCII the response can
        // report itself full while the socket, below its own mark, never asks for a drain, so
        // none would come, and a reader still reading would be cut at the stall time.
        if (!res.write(Buffer.from(line, "utf8"))) {
          // The reader has not taken what was written: wait for it, outside any transaction (the
          // kernel opens one per step), but not for ever.
          await new Promise<void>((resolve, reject) => {
            const stall = setTimeout(() => {
              cleanup();
              reject(new Error("the reader stopped reading"));
            }, o.stallMs ?? EXPORT_STALL_MS);
            const onClose = () => {
              cleanup();
              reject(new Error("the reader went away"));
            };
            const onDrain = () => {
              cleanup();
              resolve();
            };
            const cleanup = () => {
              clearTimeout(stall);
              res.off("close", onClose);
              res.off("drain", onDrain);
            };
            res.once("close", onClose);
            res.once("drain", onDrain);
          });
        }
      },
    });
    res.end();
    return "whole";
  } catch (e) {
    if (!started) throw e;
    // Cut off: no end chunk, so no reader takes the stream for whole.
    res.destroy();
    return "cut";
  }
}
