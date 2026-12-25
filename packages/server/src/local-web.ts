// The web viewer's loopback listener in local mode (13-web-viewer/03-local-access §1): opened the
// first time `saveslot open` asks for it, until the service stops. It serves the viewer's files and
// `/web/…` only, never `/v1` or `/mcp`, which stay on the unix socket.
//
// Against DNS rebinding, every request's `Host` is one of the listener's three forms with its own
// port (421 otherwise); an `Origin`, when present, is one of its three origins (403); a non-GET
// request without `Origin` is refused by `/web` itself (./api.ts). Its answers carry the viewer's
// headers, as in server mode (01-origins §3), and never a CORS header.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { type Api, handleApi } from "./api.ts";
import { keepIdleConnections } from "./idle-connections.ts";
import { requestTarget } from "./request-host.ts";
import { sendWebError } from "./web.ts";
import { serveWebFile, VIEWER_API_HEADERS, VIEWER_HEADERS } from "./web-files.ts";

/** The listener's three origins for a port, as a browser writes them in `Origin`. */
export function loopbackOrigins(port: number): readonly string[] {
  return [`http://127.0.0.1:${port}`, `http://[::1]:${port}`, `http://localhost:${port}`];
}

export interface LocalViewerListener {
  readonly port: number;
  /** The address given to the browser: always `127.0.0.1` (§1). */
  readonly origin: string;
  close(): Promise<void>;
}

const misdirected = (res: ServerResponse) => {
  const text = "Misdirected Request\n";
  res.writeHead(421, {
    "content-type": "text/plain; charset=utf-8",
    "content-length": Buffer.byteLength(text),
    "cache-control": "no-store",
  });
  res.end(text);
};

const hostCount = (req: IncomingMessage): number =>
  req.rawHeaders.filter((h, i) => i % 2 === 0 && h.toLowerCase() === "host").length;

/**
 * Listens on `127.0.0.1` at a port the system gives, then on `::1` at the same port when it can
 * (only `127.0.0.1` otherwise). `api` is given the listener's origins once its port is known.
 */
export async function listenLocalViewer(o: {
  /** The viewer's built files (index.html, assets/), resolved. */
  readonly root: string;
  /** The files the build's manifest names, hashed (`immutable`). */
  readonly hashed: ReadonlySet<string>;
  readonly api: (origins: readonly string[]) => Api;
}): Promise<LocalViewerListener> {
  let hosts: ReadonlySet<string> = new Set();
  let origins: readonly string[] = [];
  let api: Api | undefined;
  const handler = (req: IncomingMessage, res: ServerResponse): void => {
    void (async () => {
      // The host the request names: `Host`, or an absolute-form target's authority, which wins
      // over it (RFC 9112 §3.2.2). One `Host`, one of the three forms with this port: which of two
      // names the origin is not for the listener to guess (400), nor a target it cannot be the
      // origin of (400); any other is a rebound name or another port (421).
      const target = requestTarget(req);
      if (hostCount(req) > 1 || target === null) {
        res.writeHead(400, { "content-length": 0 });
        res.end();
        return;
      }
      const { host, path } = target;
      if (host === undefined || !hosts.has(host.toLowerCase())) {
        misdirected(res);
        return;
      }
      for (const [k, v] of Object.entries(VIEWER_HEADERS)) res.setHeader(k, v);
      const origin = req.headers.origin;
      // A path that begins `//`: no route has one (./request-host.ts).
      if (path.startsWith("//")) {
        res.writeHead(404, { "content-length": 0 });
        res.end();
        return;
      }
      const web = path === "/web" || path.startsWith("/web/");
      if (origin !== undefined && !origins.includes(origin)) {
        if (web) for (const [k, v] of Object.entries(VIEWER_API_HEADERS)) res.setHeader(k, v);
        sendWebError(req, res, 403, "origin_mismatch", "not from the viewer origin");
        return;
      }
      if (web && api !== undefined) {
        for (const [k, v] of Object.entries(VIEWER_API_HEADERS)) res.setHeader(k, v);
        if (handleApi(api, req, res)) return;
      }
      // `/v1`, `/mcp` and `/health` are the unix socket's: not the viewer's routes, never its page.
      if (web || /^\/(v1|mcp|health|ready|oauth)(\/|$)/.test(path)) {
        res.writeHead(404, { "content-length": 0 });
        res.end();
        return;
      }
      await serveWebFile(req, res, o.root, path, o.hashed);
    })().catch(() => {
      if (!res.headersSent) res.writeHead(500, { "content-length": 0 });
      res.end();
    });
  };
  const v4 = keepIdleConnections(createServer(handler));
  await new Promise<void>((resolve, reject) => {
    v4.once("error", reject);
    v4.listen(0, "127.0.0.1", () => {
      v4.off("error", reject);
      resolve();
    });
  });
  const port = (v4.address() as { port: number }).port;
  let v6: Server | undefined = keepIdleConnections(createServer(handler));
  try {
    await new Promise<void>((resolve, reject) => {
      v6?.once("error", reject);
      v6?.listen(port, "::1", () => {
        v6?.off("error", reject);
        resolve();
      });
    });
  } catch {
    // No `::1` here, or its port taken: `127.0.0.1` only (§1).
    v6 = undefined;
  }
  hosts = new Set([`127.0.0.1:${port}`, `[::1]:${port}`, `localhost:${port}`]);
  origins = loopbackOrigins(port);
  api = o.api(origins);
  const closeOne = (s: Server) =>
    new Promise<void>((resolve) => {
      s.close(() => resolve());
      s.closeAllConnections();
    });
  return {
    port,
    origin: `http://127.0.0.1:${port}`,
    close: async () => {
      await Promise.all([closeOne(v4), ...(v6 !== undefined ? [closeOne(v6)] : [])]);
    },
  };
}
