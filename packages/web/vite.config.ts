// Build and dev server for the web viewer (docs/spec/13-web-viewer).
// The built dist/ is served by the service in both modes; every asset under assets/ gets a content
// hash so the service can send immutable cache headers (01-origins.md §3). No inline script or
// style is emitted into index.html (CSP `script-src 'self'; style-src 'self'`).

import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { uiVersionOnly } from "../ui/version-plugin.ts";
import { createMockStore, handleMock, type MockRequest, scenarioFrom } from "./src/mock/handler.ts";

/**
 * Serves /web/… from the mock, and the service origin's login entry /oauth/web that server mode
 * signs in through (`SAVESLOT_WEB_MOCK` picks the scenario, see README.md).
 */
function mockWeb(): Plugin {
  const scenario = { ...scenarioFrom(process.env["SAVESLOT_WEB_MOCK"]), store: createMockStore() };
  return {
    name: "saveslot-web-mock",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = req.url ?? "";
        if (!url.startsWith("/web/") && !url.startsWith("/oauth/web")) return next();
        const chunks: Buffer[] = [];
        req.on("data", (c: Buffer) => chunks.push(c));
        req.on("end", async () => {
          const headers: Record<string, string> = {};
          for (const [k, v] of Object.entries(req.headers))
            if (typeof v === "string") headers[k.toLowerCase()] = v;
          // A long poll of `activity` ends when the page goes away.
          const gone = new AbortController();
          res.on("close", () => {
            if (!res.writableEnded) gone.abort();
          });
          const request: MockRequest = {
            method: req.method ?? "GET",
            url,
            headers,
            body: Buffer.concat(chunks).toString("utf8"),
            signal: gone.signal,
          };
          const answer = await handleMock(scenario, request);
          const send = () => {
            if (res.writableEnded || res.destroyed) return;
            res.statusCode = answer.status;
            res.setHeader("content-type", "application/json");
            res.setHeader("cache-control", "no-store");
            for (const [k, v] of Object.entries(answer.headers ?? {})) res.setHeader(k, v);
            res.end(answer.body === undefined ? "" : JSON.stringify(answer.body));
          };
          // Emulate long-poll pause on empty /web/activity responses in dev mode so browsers do not spin.
          if (
            url.startsWith("/web/activity?") &&
            answer.status === 200 &&
            typeof answer.body === "object" &&
            answer.body !== null &&
            "entries" in answer.body &&
            Array.isArray((answer.body as { entries: unknown[] }).entries) &&
            (answer.body as { entries: unknown[] }).entries.length === 0
          ) {
            const parsedUrl = new URL(url, "http://viewer.invalid");
            const waitMs = Number(parsedUrl.searchParams.get("wait_ms") ?? "0");
            if (Number.isFinite(waitMs) && waitMs > 0) {
              const delay = Math.min(Math.floor(waitMs), 5_000);
              const timer = setTimeout(send, delay);
              req.on("close", () => clearTimeout(timer));
              return;
            }
          }
          send();
        });
      });
    },
  };
}

export default defineConfig({
  // The components' version alone of their package.json.
  plugins: [react(), mockWeb(), uiVersionOnly()],
  resolve: {
    conditions: ["source"],
    // An `@import` in a stylesheet is resolved without `conditions`: named here, or the viewer
    // would take the components' built stylesheet, stale or not there.
    alias: {
      "@fluxvita/saveslot-ui/styles.css": fileURLToPath(
        new URL("../ui/src/styles.css", import.meta.url),
      ),
    },
  },
  // The render tests load the components on the server: the workspace's sources, transformed.
  ssr: {
    resolve: { conditions: ["source"], externalConditions: ["source"] },
    noExternal: [/^@fluxvita\/saveslot-/],
  },
  build: {
    // dist/app, apart from dist/types (tsc's declarations), which emptying dist would take away.
    outDir: "dist/app",
    emptyOutDir: true,
    assetsInlineLimit: 0,
    // No module preload polyfill: it is the one inline script Vite can add to the entry page.
    modulePreload: { polyfill: false },
    // The list of the files Vite named with their content's hash (`.vite/manifest.json`): the
    // service caches those for a year, and nothing else (13-web-viewer/01-origins §3).
    manifest: true,
  },
});
