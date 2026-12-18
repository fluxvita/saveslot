// The target a request names, read in one place (./request-host.ts; 13-web-viewer/01-origins §1):
// `requestUrl` gives the handlers its path and query the way `requestTarget` takes them, a path
// that begins `//` kept a path, never read as a host.

import { readdirSync, readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import type { Api } from "./api.ts";
import { handleApi } from "./api.ts";
import { createMcpAdapter, handleMcp } from "./mcp/handler.ts";
import { requestTarget, requestUrl } from "./request-host.ts";

const req = (url: string, o: { host?: string; method?: string } = {}) =>
  ({
    url,
    method: o.method ?? "GET",
    headers: { host: o.host ?? "saveslot.test" },
  }) as unknown as IncomingMessage;

describe("requestUrl", () => {
  it("an origin-form target: its path and query", () => {
    const u = requestUrl(req("/oauth/authorize?client_id=c&state=s"));
    expect([u.pathname, u.searchParams.get("client_id"), u.searchParams.get("state")]).toEqual([
      "/oauth/authorize",
      "c",
      "s",
    ]);
  });

  it("a path that begins // stays a path: what follows is not read as a host", () => {
    const u = requestUrl(req("//elsewhere.test/v1/catalog?x=1"));
    expect([u.host, u.pathname, u.search]).toEqual([
      "local",
      "//elsewhere.test/v1/catalog",
      "?x=1",
    ]);
    expect(requestTarget(req("//elsewhere.test/v1/catalog"))?.path).toBe(u.pathname);
  });

  it("an absolute-form target: its path and query, as requestTarget takes its path", () => {
    const target = "https://Saveslot.Test:443/device?user_code=ABCD-EFGH";
    const u = requestUrl(req(target));
    expect([u.pathname, u.searchParams.get("user_code")]).toEqual(["/device", "ABCD-EFGH"]);
    // The host stays the authority as written.
    expect(requestTarget(req(target))).toEqual({ host: "Saveslot.Test:443", path: "/device" });
  });

  it("a target requestTarget refuses, and the asterisk form: the path //, which no route has", () => {
    for (const target of [
      "ftp://saveslot.test/v1/catalog",
      "https://u@saveslot.test/v1/catalog",
      "https:///v1/catalog",
      "v1/catalog",
      "*",
    ]) {
      expect(requestUrl(req(target, { method: "OPTIONS" })).pathname, target).toBe("//");
    }
  });
});

describe("the handlers read the target with requestUrl", () => {
  // The local socket's listener hands its requests to the handlers without taking the target first.
  const res = {} as ServerResponse;
  const api = {} as Api;

  it("a path that begins //, naming /v1/ or /mcp after it, is neither the API's nor MCP's", () => {
    expect(handleApi(api, req("//elsewhere.test/v1/catalog"), res)).toBe(false);
    expect(handleApi(api, req("//elsewhere.test/web/v1/catalog"), res)).toBe(false);
    const mcp = createMcpAdapter({ version: () => "0.0.0" });
    expect(handleMcp(mcp, api, req("//elsewhere.test/mcp", { method: "POST" }), res)).toBe(false);
  });

  it("no handler parses the request's target on its own", () => {
    const root = join(import.meta.dirname, "../..");
    const files = ["server/src", "daemon/src"].flatMap((dir) =>
      readdirSync(join(root, dir), { recursive: true, encoding: "utf8" })
        .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && !f.includes(".fixture."))
        .map((f) => join(root, dir, f)),
    );
    expect(files.length).toBeGreaterThan(10);
    const own = files.filter((f) => /new URL\(\s*req\.url/.test(readFileSync(f, "utf8")));
    expect(own.map((f) => relative(root, f))).toEqual([]);
  });
});
