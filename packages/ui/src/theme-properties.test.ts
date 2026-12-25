// The custom properties the README's "Theme" section lets a host override are those the components' styles
// take from the theme (13-web-viewer/04-host-components): each one used is listed, and none is
// listed that nothing uses. Every custom property the package defines or reads has the package's own
// prefix, `--ssui-`, so a host's properties of other names (a console's own `--ss-row`) and the
// package's do not override each other.

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { inlineImports } from "../vite.lib.config.ts";

const SRC = dirname(fileURLToPath(import.meta.url));
const read = (...p: string[]) => readFileSync(join(SRC, ...p), "utf8");
const names = (text: string, re: RegExp) =>
  [...new Set([...text.matchAll(re)].map((m) => m[1] as string))].sort();

describe("the theme's custom properties", () => {
  it("the README lists exactly those of tokens.css the components use", () => {
    const tokens = new Set(names(read("styles", "tokens.css"), /^\s+(--ssui-[a-z0-9-]+):/gm));
    const code = readdirSync(join(SRC, "blocks"))
      .filter((f) => f.endsWith(".tsx"))
      .map((f) => read("blocks", f));
    const used = names(
      [read("styles", "blocks.css"), read("styles", "controls.css"), ...code].join("\n"),
      /var\((--ssui-[a-z0-9-]+)/g,
    ).filter((n) => tokens.has(n));
    const section = /## Theme\n([\s\S]*?)\n## /.exec(`${read("..", "README.md")}\n## `)?.[1] ?? "";
    const listed = names(section, /`(--ssui-[a-z0-9-]+)`/g);
    expect(used.length).toBeGreaterThan(20);
    // The drafting lines are drawn by the components themselves and are not promised.
    expect(listed).toEqual(used.filter((n) => !n.startsWith("--ssui-eng-")));
  });

  it("the built stylesheet and the components' inline styles name no custom property without the `--ssui-` prefix", () => {
    // What the build emits as styles.css (vite.lib.config.ts).
    const built = inlineImports(join(SRC, "styles.css"));
    const inCss = names(built, /(--[A-Za-z0-9_-]+)/g);
    expect(inCss.length).toBeGreaterThan(50);
    expect(inCss.filter((n) => !n.startsWith("--ssui-"))).toEqual([]);
    const walk = (dir: string): string[] =>
      readdirSync(join(SRC, dir), { withFileTypes: true }).flatMap((e) =>
        e.isDirectory()
          ? walk(join(dir, e.name))
          : /\.tsx?$/.test(e.name) && !/\.test\.ts$/.test(e.name)
            ? [read(dir, e.name)]
            : [],
      );
    const inline = names(walk("").join("\n"), /["'`](--[A-Za-z0-9_-]+)/g);
    expect(inline.length).toBeGreaterThan(2);
    expect(inline.filter((n) => !n.startsWith("--ssui-"))).toEqual([]);
  });
});
