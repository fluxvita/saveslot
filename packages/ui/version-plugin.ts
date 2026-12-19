// The components read their version from their package.json (src/version.ts). A bundle that takes
// them from source, the package's own build, the web viewer's and the browser tests' page, builds in
// only that version with this plugin, not the whole manifest with the repository's addresses.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

const MANIFEST = join(dirname(fileURLToPath(import.meta.url)), "package.json");

export function uiVersionOnly(): Plugin {
  return {
    name: "saveslot-ui-version-only",
    enforce: "pre",
    load(id) {
      if (id.split("?")[0] !== MANIFEST) return null;
      const { version } = JSON.parse(readFileSync(MANIFEST, "utf8")) as { version: string };
      // JSON still: Vite's JSON plugin turns it into a module after.
      return JSON.stringify({ version });
    },
  };
}
