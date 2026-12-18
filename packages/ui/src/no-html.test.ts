// The Artifact components set no HTML and evaluate no code (decision record
// web-parts-for-host-consoles.md §4, §9): their sources use none of the DOM's HTML interfaces nor
// eval. What the libraries they bundle do is held in the browser, under Trusted Types
// (guarantees.browser.test.ts).

import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC = dirname(fileURLToPath(import.meta.url));
const FORBIDDEN = [
  /\.innerHTML\s*=/,
  /\.outerHTML\s*=/,
  /\[\s*["'`](inner|outer)HTML["'`]\s*\]\s*=/,
  /\b(setHTMLUnsafe|parseHTMLUnsafe)\b/,
  /\binsertAdjacentHTML\b/,
  /\bdocument\.write(ln)?\b/,
  /\bdangerouslySetInnerHTML\b/,
  /\bcreateContextualFragment\b/,
  /\bDOMParser\b/,
  /\bsrcdoc\b/,
  /(^|[^.\w])eval\s*\(/,
  /(^|[^.\w])Function\s*\(/,
  /\b(setTimeout|setInterval)\s*\(\s*["'`]/,
  // ECharts' HTML tooltips set their content with innerHTML: only rich text, drawn on the canvas.
  /renderMode\s*:\s*["'`]html["'`]/,
];

const sources = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return sources(p);
    return /\.(ts|tsx)$/.test(n) && !/\.test\.ts$|\.fixture\.ts$/.test(n) ? [p] : [];
  });

/** A source's code, its comments taken out (they name the interfaces they keep away from). */
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

describe("the components' sources", () => {
  it("use no HTML interface of the DOM, and no eval", () => {
    const found = sources(SRC).flatMap((f) => {
      const text = code(readFileSync(f, "utf8"));
      return FORBIDDEN.filter((re) => re.test(text)).map((re) => `${relative(SRC, f)}: ${re}`);
    });
    expect(sources(SRC).length).toBeGreaterThan(10);
    expect(found).toEqual([]);
  });

  it("the check finds each interface it looks for", () => {
    for (const line of [
      'el.innerHTML = "<b>"',
      "el.insertAdjacentHTML('beforeend', x)",
      "document.write(x)",
      "<div dangerouslySetInnerHTML={{ __html: x }} />",
      "eval(x)",
      "new Function('return 1')",
      'setTimeout("alert(1)")',
      "setInterval('x()', 1)",
      "Function('return 1')()",
      'el["innerHTML"] = x',
      "el.setHTMLUnsafe(x)",
      "Document.parseHTMLUnsafe(x)",
      'tooltip: { renderMode: "html" }',
    ])
      expect([line, FORBIDDEN.some((re) => re.test(code(line)))]).toEqual([line, true]);
  });
});
