// The web viewer's build and development server (docs/spec/13-web-viewer/01-origins.md §2, §3).
// `vite build` writes static files with a build hash to dist/, the entry page without one; no
// inline script or style is emitted (the page's Content-Security-Policy has no 'unsafe-inline',
// checked by src/dist.test.ts). `vite` serves the pages with a mock of /web/… (src/mock/), so the
// pages can be worked on before the service serves them.

import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { handleMock, type MockRequest, scenarioFrom } from "./src/mock/handler.ts";

/**
 * Serves /web/… from the mock, and the service origin's login entry /oauth/web that server mode
 * signs in through (`SAVESLOT_WEB_MOCK` picks the scenario, see README.md).
 */
function mockWeb(): Plugin {
  const scenario = scenarioFrom(process.env["SAVESLOT_WEB_MOCK"]);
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
          const request: MockRequest = {
            method: req.method ?? "GET",
            url: req.url ?? "/",
            headers,
            body: Buffer.concat(chunks).toString("utf8"),
          };
          const answer = await handleMock(scenario, request);
          res.statusCode = answer.status;
          res.setHeader("content-type", "application/json");
          res.setHeader("cache-control", "no-store");
          for (const [k, v] of Object.entries(answer.headers ?? {})) res.setHeader(k, v);
          res.end(answer.body === undefined ? "" : JSON.stringify(answer.body));
        });
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), mockWeb()],
  resolve: {
    // Workspace packages from their TypeScript sources, as the tests resolve them.
    conditions: ["source"],
  },
  build: {
    // dist/app, apart from dist/types (tsc's declarations), which emptying dist would take away.
    outDir: "dist/app",
    emptyOutDir: true,
    // Every asset a file of its own: none inlined as a data: URL into the CSS or the scripts.
    assetsInlineLimit: 0,
    // No module preload polyfill: it is the one inline script Vite can add to the entry page.
    modulePreload: { polyfill: false },
    // The list of the files Vite named with their content's hash (`.vite/manifest.json`): the
    // service caches those for a year, and nothing else (13-web-viewer/01-origins §3).
    manifest: true,
  },
});
