// The custom properties the README's "Theme" section lets a host override are those the components' styles
// take from the theme (13-web-viewer/04-host-components): each one used is listed, and none is
// listed that nothing uses.

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC = dirname(fileURLToPath(import.meta.url));
const read = (...p: string[]) => readFileSync(join(SRC, ...p), "utf8");
const names = (text: string, re: RegExp) =>
  [...new Set([...text.matchAll(re)].map((m) => m[1] as string))].sort();

describe("the theme's custom properties", () => {
  it("the README lists exactly those of tokens.css the components use", () => {
    const tokens = new Set(names(read("styles", "tokens.css"), /^\s+(--ss-[a-z0-9-]+):/gm));
    const code = readdirSync(join(SRC, "blocks"))
      .filter((f) => f.endsWith(".tsx"))
      .map((f) => read("blocks", f));
    const used = names(
      [read("styles", "blocks.css"), read("styles", "controls.css"), ...code].join("\n"),
      /var\((--ss-[a-z0-9-]+)/g,
    ).filter((n) => tokens.has(n));
    const section = /## Theme\n([\s\S]*?)\n## /.exec(`${read("..", "README.md")}\n## `)?.[1] ?? "";
    const listed = names(section, /`(--ss-[a-z0-9-]+)`/g);
    expect(used.length).toBeGreaterThan(20);
    // The drafting lines are drawn by the components themselves and are not promised.
    expect(listed).toEqual(used.filter((n) => !n.startsWith("--ss-eng-")));
  });
});
