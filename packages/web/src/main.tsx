// The viewer's entry: mounts the application. All pages are client-side routes of one application
// (docs/spec/13-web-viewer/01-origins.md §2); for now there is only the placeholder page.

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { WebClient } from "./client.ts";

const root = document.getElementById("root");
if (root === null) throw new Error("the entry page has no #root");
createRoot(root).render(
  <StrictMode>
    <App client={new WebClient()} />
  </StrictMode>,
);
