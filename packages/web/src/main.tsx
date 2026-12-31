// The viewer's entry: mounts the application. All pages are client-side routes of one application
// (docs/spec/13-web-viewer/01-origins.md §2). What the page does once on loading runs here, before
// React, which may run an effect twice.

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { boot, viewerPath } from "./boot.ts";
import { WebClient } from "./client.ts";
import { parseRoute } from "./routes.ts";

const root = document.getElementById("root");
if (root === null) throw new Error("the entry page has no #root");
const client = new WebClient();
const started = boot(client, {
  hash: window.location.hash.slice(1),
  replace: (path, state) =>
    history.replaceState(
      state ?? null,
      "",
      path ?? window.location.pathname + window.location.search,
    ),
  store: window.sessionStorage,
  // The first load starts the sign-in itself when there is no session (02-sessions §2.1); the relay
  // page says first why it asks for one.
  ...(parseRoute(window.location.pathname).kind === "shared_open"
    ? {}
    : {
        start: {
          path: viewerPath(window.location),
          go: (url: string) => window.location.assign(url),
        },
      }),
});
createRoot(root).render(
  <StrictMode>
    <App client={client} started={started} />
  </StrictMode>,
);
