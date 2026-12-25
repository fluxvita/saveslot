// A host page's use of the Artifact components as npm installs them (13-web-viewer/04-host-components):
// copied by scripts/smoke-install.ts into a throwaway project that installed `@fluxvita/saveslot-ui`
// with React, and run there with Node, so the package resolves as a host's build resolves it. It
// imports every entry the package exports, renders the composite view and the layout editor once,
// reads the stylesheet, and checks that each chunk an entry loads lazily is in the package. No
// browser: the browser tests run on the sources. Prints one line per failure; exit 1 on any.

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const NAME = "@fluxvita/saveslot-ui";
const failures = [];
const check = (ok, what) => {
  if (!ok) failures.push(what);
};

const ui = await import(NAME);
for (const sub of ["i18n", "chart-theme", "icons", "layout-patch", "version"]) {
  try {
    await import(`${NAME}/${sub}`);
  } catch (e) {
    failures.push(`${NAME}/${sub} does not import: ${e instanceof Error ? e.message : e}`);
  }
}

// The entry is dist/lib/index.js: the package's own package.json is two directories up.
const index = fileURLToPath(import.meta.resolve(NAME));
const installed = JSON.parse(
  readFileSync(join(dirname(index), "..", "..", "package.json"), "utf8"),
).version;
check(ui.UI_VERSION === installed, `UI_VERSION is ${ui.UI_VERSION}, the package is ${installed}`);

const spec = {
  spec_version: 1,
  title: "Smoke board",
  queries: { q: { sql: "SELECT 1 AS n" } },
  blocks: [
    { id: "intro", type: "section", title: "Smoke section" },
    { id: "kpi", type: "stats", query: "q", items: [{ label: "Count", column: "n" }] },
  ],
};
const evaluation = {
  artifact: "ar_0000000000000001",
  rev: 1,
  at: "2026-01-01T00:00:00Z",
  params: {},
  sv: 1,
  etag: '"1"',
  queries: { q: { status: "ok", columns: [{ name: "n", type: "integer" }], rows: [[305]] } },
};
const noop = () => {};
try {
  const view = renderToStaticMarkup(
    createElement(ui.ArtifactView, {
      spec,
      evaluation,
      locale: "en",
      theme: "light",
      onParamsChange: noop,
      onRefresh: noop,
    }),
  );
  check(view.includes("Smoke section") && view.includes("305"), "ArtifactView renders no blocks");
  const editor = renderToStaticMarkup(
    createElement(ui.LayoutEditor, {
      spec,
      baseRev: "rv_1",
      serviceVersion: installed,
      locale: "en",
      saving: false,
      onSave: noop,
      onCancel: noop,
      onReload: noop,
    }),
  );
  check(editor.includes("Smoke board"), "LayoutEditor renders without the Spec's title");
} catch (e) {
  failures.push(`rendering fails: ${e instanceof Error ? e.message : e}`);
}

const css = fileURLToPath(import.meta.resolve(`${NAME}/styles.css`));
const styles = existsSync(css) ? readFileSync(css, "utf8") : "";
check(styles.includes("--ssui-"), `${NAME}/styles.css has no theme properties`);
const foreign = [...new Set(styles.match(/--[A-Za-z0-9_-]+/g) ?? [])].filter(
  (n) => !n.startsWith("--ssui-"),
);
check(
  foreign.length === 0,
  `${NAME}/styles.css has custom properties without the --ssui- prefix: ${foreign.join(", ")}`,
);
check(!styles.includes("@import"), `${NAME}/styles.css still imports another stylesheet`);

const lazy = [...readFileSync(index, "utf8").matchAll(/import\("(\.\/[^"]+)"\)/g)].map((m) => m[1]);
check(lazy.length > 0, "the entry loads no chunk lazily: the charts are not split off");
for (const chunk of lazy)
  check(existsSync(join(dirname(index), chunk)), `the lazy chunk ${chunk} is not in the package`);

for (const f of failures) console.error(f);
process.exitCode = failures.length > 0 ? 1 : 0;
