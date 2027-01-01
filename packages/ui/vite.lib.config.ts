// The package's build (docs/zh-CN/process/decisions/web-parts-for-host-consoles.md): ESM only, one
// file for each entry the package exports and a chunk for each `import()` (the charts), in dist/lib;
// the declarations are tsc's, in dist/types. React, react-dom and ECharts stay imports: React is a
// peer dependency, ECharts a dependency of the package at an exact version, so a host installs the
// version the browser tests ran on. The contract's and the Spec's packages are only types here but
// for one constant, which is built in. `styles.css` is the stylesheet with its imports put in. Of
// the package's own package.json, read for its version, only the version is built in (version-plugin.ts).
// Named apart from vite.config.ts, so that Vitest run in this directory does not take it up.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import { uiVersionOnly } from "./version-plugin.ts";

const ROOT = dirname(fileURLToPath(import.meta.url));

/** The package's entries, by the name of their file in dist/lib. */
export const LIB_ENTRIES: Readonly<Record<string, string>> = {
  index: "src/index.ts",
  i18n: "src/i18n.ts",
  "chart-theme": "src/blocks/chart-theme.ts",
  icons: "src/icons.tsx",
  "layout-patch": "src/layout-patch.ts",
  picture: "src/picture/index.ts",
  version: "src/version.ts",
};

/** A stylesheet with its relative `@import`s put in, each once and in order. */
export function inlineImports(file: string, seen: Set<string> = new Set()): string {
  if (seen.has(file)) return "";
  seen.add(file);
  return readFileSync(file, "utf8").replace(/^@import\s+"(\.[^"]+)";\s*$/gm, (_, rel: string) =>
    inlineImports(join(dirname(file), rel), seen),
  );
}

function stylesheet(): Plugin {
  return {
    name: "saveslot-ui-stylesheet",
    generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: "styles.css",
        source: inlineImports(join(ROOT, "src/styles.css")),
      });
    },
  };
}

export default defineConfig({
  plugins: [uiVersionOnly(), stylesheet()],
  resolve: { conditions: ["source"] },
  build: {
    outDir: "dist/lib",
    emptyOutDir: true,
    minify: false,
    sourcemap: true,
    lib: {
      entry: Object.fromEntries(
        Object.entries(LIB_ENTRIES).map(([name, src]) => [name, join(ROOT, src)]),
      ),
      formats: ["es"],
      fileName: (_format, name) => `${name}.js`,
    },
    rolldownOptions: {
      external: [/^react($|\/)/, /^react-dom($|\/)/, /^echarts($|\/)/],
    },
  },
});
