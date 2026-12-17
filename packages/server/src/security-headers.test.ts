// The baseline security headers (05-surfaces §14 «Baseline security headers»), on a real HTTP server.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import {
  addSecurityHeaders,
  DATA_CONTENT_SECURITY_POLICY,
  PAGE_CONTENT_SECURITY_POLICY,
  type SecurityHeaderOptions,
} from "./security-headers.ts";

type Route = (req: IncomingMessage, res: ServerResponse) => void;

let open: Server | undefined;
async function stop(): Promise<void> {
  const s = open;
  open = undefined;
  if (s === undefined) return;
  s.closeAllConnections();
  await new Promise<void>((resolve) => s.close(() => resolve()));
}
afterEach(stop);

/** A server whose one route is `route`, with the baseline headers as `o` says; what it answers. */
async function ask(route: Route, o: SecurityHeaderOptions = {}): Promise<Response> {
  await stop();
  const server = createServer((req, res) => {
    addSecurityHeaders(res, o);
    route(req, res);
  });
  open = server;
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const { port } = server.address() as AddressInfo;
  return await fetch(`http://127.0.0.1:${port}/x`, { redirect: "manual" });
}

const json: Route = (_req, res) => {
  const body = JSON.stringify({ ok: true });
  res.writeHead(200, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(body),
  });
  res.end(body);
};

const BASELINE = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "content-security-policy": DATA_CONTENT_SECURITY_POLICY,
};

describe("the baseline security headers", () => {
  it("a success, an error, a redirect and an empty 404 carry the headers of a response that is not a page", async () => {
    const routes: Record<string, Route> = {
      success: json,
      error: (_req, res) => {
        res.writeHead(503, { "content-type": "application/json", "retry-after": "1" });
        res.end("{}");
      },
      redirect: (_req, res) => {
        res.writeHead(302, { location: "/elsewhere" });
        res.end();
      },
      "no body": (_req, res) => {
        res.writeHead(404, { "content-length": 0 });
        res.end();
      },
      "no writeHead": (_req, res) => {
        res.end("text");
      },
    };
    for (const [what, route] of Object.entries(routes)) {
      const r = await ask(route);
      for (const [name, value] of Object.entries(BASELINE)) {
        expect([what, name, r.headers.get(name)]).toEqual([what, name, value]);
      }
      expect([what, r.headers.get("x-frame-options")]).toEqual([what, null]);
      expect([what, r.headers.get("strict-transport-security")]).toEqual([what, null]);
    }
  });

  it("a page: not to be framed (the header and the policy), with no policy of the page's own", async () => {
    const r = await ask((_req, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end("<p>page</p>");
    });
    expect(r.headers.get("x-frame-options")).toBe("DENY");
    expect(r.headers.get("content-security-policy")).toBe(PAGE_CONTENT_SECURITY_POLICY);
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    expect(r.headers.get("referrer-policy")).toBe("no-referrer");
  });

  it("what a route sets is kept, in writeHead or by setHeader, whatever the case of the name", async () => {
    const own = {
      "Content-Security-Policy": "default-src 'none'; script-src 'self'; frame-ancestors 'none'",
      "Referrer-Policy": "same-origin",
      "X-Frame-Options": "SAMEORIGIN",
    };
    const inWriteHead = await ask((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/html", ...own });
      res.end();
    });
    const bySetHeader = await ask((_req, res) => {
      for (const [k, v] of Object.entries(own)) res.setHeader(k, v);
      res.setHeader("content-type", "text/html");
      res.writeHead(200);
      res.end();
    });
    const asList = await ask((_req, res) => {
      res.writeHead(200, ["Content-Type", "text/html", ...Object.entries(own).flat()]);
      res.end();
    });
    for (const r of [inWriteHead, bySetHeader, asList]) {
      expect(r.headers.get("content-security-policy")).toBe(own["Content-Security-Policy"]);
      expect(r.headers.get("referrer-policy")).toBe("same-origin");
      expect(r.headers.get("x-frame-options")).toBe("SAMEORIGIN");
      expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    }
  });

  it("Strict-Transport-Security: none unless given; given, on every response and not over one's own", async () => {
    const hsts = "max-age=31536000; includeSubDomains";
    expect((await ask(json)).headers.get("strict-transport-security")).toBeNull();
    expect((await ask(json, { hsts })).headers.get("strict-transport-security")).toBe(hsts);
    const redirect = await ask(
      (_req, res) => {
        res.writeHead(302, { location: "/elsewhere" });
        res.end();
      },
      { hsts },
    );
    expect(redirect.headers.get("strict-transport-security")).toBe(hsts);
    const own = await ask(
      (_req, res) => {
        res.writeHead(200, { "strict-transport-security": "max-age=1" });
        res.end();
      },
      { hsts },
    );
    expect(own.headers.get("strict-transport-security")).toBe("max-age=1");
  });
});
