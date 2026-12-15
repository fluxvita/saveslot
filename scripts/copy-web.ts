// The web viewer's built files into the service's package (13-web-viewer/01-origins §2): the
// viewer's build (`packages/web/dist/app`, Vite's manifest under `.vite/` included) copied to
// `packages/daemon/dist/web`, where the server looks for them beside its module. The target is
// emptied first, so that no file of an earlier build (an old hash) is left in the package. Part of
// `pnpm build`, after the viewer is built; written for node, so it runs wherever pnpm does.
//
// Usage: node scripts/copy-web.ts

import { cpSync, existsSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Copies the viewer's build from `from` to `to`, emptied first; throws when there is none. */
export function copyWeb(from: string, to: string): void {
  if (!existsSync(join(from, "index.html"))) {
    throw new Error(`no viewer build in ${from}: run the web package's build first`);
  }
  rmSync(to, { recursive: true, force: true });
  cpSync(from, to, { recursive: true });
}

// Run as the script (as scripts/mark-bins.ts is), however its path was spelled or linked; imported
// by its test, nothing is copied.
if (import.meta.main) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  copyWeb(join(root, "packages/web/dist/app"), join(root, "packages/daemon/dist/web"));
}
