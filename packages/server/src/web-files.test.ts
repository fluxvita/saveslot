// Which of the viewer's files are cached for a year (13-web-viewer/01-origins §3): those the build's
// manifest lists, never one guessed from its name, never the entry page.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { hashedFiles } from "./web-files.ts";

const root = mkdtempSync(join(tmpdir(), "saveslot-web-files-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

let n = 0;
/** A build directory, with `manifest` as `.vite/manifest.json`'s text when given. */
function build(manifest?: string): string {
  const dir = join(root, `build${n++}`);
  mkdirSync(join(dir, ".vite"), { recursive: true });
  if (manifest !== undefined) writeFileSync(join(dir, ".vite", "manifest.json"), manifest);
  return dir;
}

describe("hashedFiles", () => {
  it("the files the manifest lists: each chunk's file, its css and its assets; never the entry page", async () => {
    const dir = build(
      JSON.stringify({
        "index.html": {
          file: "assets/index-Ab12Cd34.js",
          css: ["assets/index-Cc11Dd22.css"],
          assets: ["assets/logo-Ee33Ff44.svg"],
          isEntry: true,
        },
        "src/chart.ts": { file: "assets/chart-Gg55Hh66.js", isDynamicEntry: true },
        "page.html": { file: "index.html" },
      }),
    );
    expect([...(await hashedFiles(dir))].sort()).toEqual([
      "assets/chart-Gg55Hh66.js",
      "assets/index-Ab12Cd34.js",
      "assets/index-Cc11Dd22.css",
      "assets/logo-Ee33Ff44.svg",
    ]);
  });

  it("no manifest, or one not of its form: none, so nothing is cached for long", async () => {
    for (const manifest of [
      undefined,
      "not json",
      "[1, 2]",
      "null",
      '{"a": "b"}',
      '{"a": {"file": 5}}',
    ]) {
      expect((await hashedFiles(build(manifest))).size, String(manifest)).toBe(0);
    }
  });
});
