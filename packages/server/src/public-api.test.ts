// What the sandboxed page asks for, over HTTP (12-artifacts/07-public-links «5. What visitors see»,
// «8. The sandboxed page, the relay page and the endpoints»). What it is given is the service's
// public-view.test.ts's.

import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { ContractError, type PublicAnswer } from "@fluxvita/saveslot-service";
import { afterEach, beforeEach, expect, it } from "vitest";
import {
  handlePublic,
  PUBLIC_EVALUATE_PATH,
  PUBLIC_SOURCE_PER_MINUTE,
  type PublicApi,
  publicSources,
  refusePublic,
  VIEW_EVALUATE_PATH,
} from "./public-api.ts";

let server: Server;
let at = "";
let serving = true;
let evaluated = 0;
/** What a public link is answered; none, that there is no such share. */
let given: PublicAnswer | undefined;

beforeEach(async () => {
  [serving, evaluated, given] = [true, 0, undefined];
  const api: PublicApi = {
    evaluate: async () => {
      evaluated++;
      if (given !== undefined) return given;
      throw new ContractError("not_found", "no such share", { reason: "share" });
    },
    evaluateView: async () => {
      evaluated++;
      throw new ContractError("unauthenticated", "sign in again", { reason: "view_expired" });
    },
    sources: publicSources(() => 0),
    failed: () => {},
  };
  server = createServer((req, res) => {
    if (serving)
      void handlePublic(
        api,
        req,
        res,
        String(req.headers["x-from"]),
        req.url === VIEW_EVALUATE_PATH ? VIEW_EVALUATE_PATH : PUBLIC_EVALUATE_PATH,
      );
    else
      refusePublic(
        req,
        res,
        new ContractError("unavailable", "the server is stopping", {
          reason: "stopping",
          retry_after: 1,
        }),
      );
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
});

const visit = async (from = "a", method = "POST", path: string = PUBLIC_EVALUATE_PATH) => {
  const r = await fetch(`${at}${path}`, {
    method,
    headers: { "x-from": from },
    ...(method === "POST"
      ? {
          body: JSON.stringify(
            path === VIEW_EVALUATE_PATH ? { view: "wrong" } : { token: "wrong" },
          ),
        }
      : {}),
  });
  expect(r.headers.get("access-control-allow-origin")).toBe("*");
  expect(r.headers.get("cache-control")).toBe("no-store");
  const text = await r.text();
  return { status: r.status, headers: r.headers, error: text === "" ? "" : JSON.parse(text).error };
};

it("one source address has so many requests a minute, wrong tokens too: past them nothing is asked, and another address is not held up", async () => {
  for (let i = 0; i < PUBLIC_SOURCE_PER_MINUTE; i++) expect((await visit()).status).toBe(404);
  const over = await visit();
  expect([over.status, over.error.code]).toEqual([429, "rate_limited"]);
  expect(over.error.retry_after).toBeGreaterThan(0);
  expect(over.error.message).not.toContain("tenant");
  expect(evaluated).toBe(PUBLIC_SOURCE_PER_MINUTE);
  expect((await visit("b")).status).toBe(404);
  // The other endpoint counts for itself.
  for (let i = 0; i < PUBLIC_SOURCE_PER_MINUTE; i++)
    expect((await visit("a", "POST", VIEW_EVALUATE_PATH)).status).toBe(401);
  expect((await visit("a", "POST", VIEW_EVALUATE_PATH)).status).toBe(429);
});

it("while the server does not serve: the page can read that, and may ask", async () => {
  serving = false;
  const r = await visit();
  expect([r.status, r.error]).toMatchObject([
    503,
    { code: "unavailable", reason: "stopping", retry_after: 1 },
  ]);
  expect((await visit("a", "POST", VIEW_EVALUATE_PATH)).error).toEqual(r.error);
  const asked = await visit("a", "OPTIONS");
  expect([asked.status, asked.headers.get("access-control-allow-headers")]).toEqual([
    204,
    "Content-Type",
  ]);
});

it("the bytes kept of a result are sent as they are, as JSON; nothing changed is said as JSON", async () => {
  const ask = () => fetch(`${at}${PUBLIC_EVALUATE_PATH}`, { method: "POST", body: "{}" });
  const text = '{ "view": {"title": "Ausgaben für März · 支出"} }';
  given = new TextEncoder().encode(text);
  const r = await ask();
  expect([r.status, r.headers.get("content-type")]).toEqual([200, "application/json"]);
  expect(r.headers.get("content-length")).toBe(String(given.byteLength));
  expect(r.headers.get("cache-control")).toBe("no-store");
  expect(r.headers.get("access-control-allow-origin")).toBe("*");
  expect(await r.text()).toBe(text);
  given = { not_modified: true, etag: "k.x" };
  expect(await (await ask()).json()).toEqual(given);
});
