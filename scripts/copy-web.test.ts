// The viewer's built files copied into the service's package (./copy-web.ts): all of them, the
// manifest under its hidden name included, into a target emptied first.

import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { copyWeb } from "./copy-web.ts";

const root = mkdtempSync(join(tmpdir(), "saveslot-copy-web-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("copyWeb", () => {
  it("copies the build, its manifest included, and leaves nothing of an earlier one", () => {
    const from = join(root, "app");
    mkdirSync(join(from, "assets"), { recursive: true });
    mkdirSync(join(from, ".vite"));
    writeFileSync(join(from, "index.html"), "<!doctype html>");
    writeFileSync(join(from, "assets", "index-New11111.js"), "");
    writeFileSync(join(from, ".vite", "manifest.json"), "{}");
    const to = join(root, "web");
    mkdirSync(join(to, "assets"), { recursive: true });
    writeFileSync(join(to, "assets", "index-Old00000.js"), "");
    copyWeb(from, to);
    expect(readdirSync(join(to, "assets"))).toEqual(["index-New11111.js"]);
    expect(existsSync(join(to, "index.html"))).toBe(true);
    expect(existsSync(join(to, ".vite", "manifest.json"))).toBe(true);
  });

  it("no build: refused, the target left as it was", () => {
    const to = join(root, "kept");
    mkdirSync(to);
    writeFileSync(join(to, "index.html"), "kept");
    expect(() => copyWeb(join(root, "nothing"), to)).toThrow(/no viewer build/);
    expect(readdirSync(to)).toEqual(["index.html"]);
  });
});
