// The viewer as it is built (docs/spec/13-web-viewer/01-origins.md §3): `vite build` into a
// directory of the test's own, then every HTML file in it checked for inline code (./csp.ts), the
// assets named with a build hash and the entry page without one. A change that makes the build
// emit an inline script or style (a plugin, an option, an inlined asset) fails here.

import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it, vi } from "vitest";
import { inlineProblems } from "./csp.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = mkdtempSync(join(tmpdir(), "saveslot-web-dist-"));

afterAll(() => {
  rmSync(out, { recursive: true, force: true });
});

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)],
  );

describe("the built viewer", () => {
  it("has no inline script or style in any page; its assets carry a build hash, its entry page none", async () => {
    const { build } = await import("vite");
    // As it is shipped: Vitest's own NODE_ENV would build React for development, with the paths of
    // the sources in it.
    vi.stubEnv("NODE_ENV", "production");
    await build({
      root,
      configFile: join(root, "vite.config.ts"),
      logLevel: "silent",
      build: { outDir: out, emptyOutDir: true },
    });
    vi.unstubAllEnvs();
    const built = files(out).map((f) => relative(out, f));
    const pages = built.filter((f) => f.endsWith(".html"));
    expect(pages.sort()).toEqual(["index.html", "s/index.html"]);
    expect(built).toContain("favicon.svg");
    const problems = pages.flatMap((p) => inlineProblems(p, readFileSync(join(out, p), "utf8")));
    expect(problems).toEqual([]);
    // The stylesheet comes after the page's own words, or it would hold them back while it hangs.
    for (const p of pages) {
      const entry = readFileSync(join(out, p), "utf8");
      const sheets = [...entry.matchAll(/<link rel="stylesheet"/g)].map((m) => m.index);
      expect(sheets, p).toHaveLength(1);
      expect(sheets[0]).toBeGreaterThan(entry.indexOf('class="wv-not-loaded"'));
      expect(entry.indexOf('class="wv-not-loaded"')).toBeGreaterThan(0);
    }
    // What the sandboxed page loads, chunks and what they import, names no storage and no `/web`:
    // it has neither, and only naming the first fails there.
    const loaded = new Set<string>();
    const load = (f: string) => {
      if (loaded.has(f)) return;
      loaded.add(f);
      for (const m of readFileSync(join(out, f), "utf8").matchAll(
        /["'/]([\w.-]+-[\w-]{8}\.js)["']/g,
      ))
        load(join("static/1", m[1] as string));
    };
    for (const m of readFileSync(join(out, "s/index.html"), "utf8").matchAll(
      /(static\/1\/[^"]+\.js)"/g,
    ))
      load(m[1] as string);
    expect(loaded.size).toBeGreaterThan(1);
    for (const f of loaded)
      expect(readFileSync(join(out, f), "utf8"), f).not.toMatch(
        /sessionStorage|localStorage|document\.cookie|\/web\//,
      );
    // Nothing where versions up to 0.7.0 had theirs, kept by browsers without the header by which
    // the sandboxed page can read them.
    expect(built.filter((f) => f.startsWith("assets/"))).toEqual([]);
    const assets = built.filter((f) => f.startsWith("static/1/"));
    expect(assets.length).toBeGreaterThan(0);
    for (const a of assets) expect(a).toMatch(/-[A-Za-z0-9_-]{8}\.(js|css)$/);
  }, 120_000);
});
