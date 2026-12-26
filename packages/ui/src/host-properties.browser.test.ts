// A host page's own custom properties and the package's stylesheet leave each other alone
// (README.md "Theme"): a console whose styles have `--ss-row` (a length) and `--ss-ink` on `:root`
// looks the same before and after it loads `styles.css`, and the components look the same with and
// without the host's styles, whichever of the two stylesheets comes last. Checked on the computed
// styles of every element, in a real browser, in both themes, set on the page's root. The components' markup is
// rendered once in Node; what is compared is only how the two stylesheets style it.
// Runs where the browser is installed; skipped elsewhere unless SAVESLOT_TEST_BROWSER_REQUIRED=1, as in
// CI, which fails.

import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { type Browser, chromium, firefox, type Page, webkit } from "playwright";
import { type ComponentType, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hostileArtifact } from "../browser/cases.ts";
import { inlineImports } from "../vite.lib.config.ts";

const T = 120_000;
type Theme = "light" | "dark";
const THEMES: readonly Theme[] = ["light", "dark"];
const REQUIRED = process.env["SAVESLOT_TEST_BROWSER_REQUIRED"] === "1";
/** The browser (SAVESLOT_TEST_BROWSER): Chromium by default; the nightly soak runs the others. */
const ENGINE = { chromium, firefox, webkit }[process.env["SAVESLOT_TEST_BROWSER"] ?? "chromium"];
if (ENGINE === undefined) throw new Error("SAVESLOT_TEST_BROWSER: chromium, firefox or webkit");
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const UI = inlineImports(join(ROOT, "src", "styles.css"));

/**
 * A host's own styles, with properties of the names the package used to have. Its elements take
 * every colour from them: the stylesheet's `color-scheme` on the page's root, which the README lists
 * as reaching the page, changes the browser's default colours, not the host's properties.
 */
const HOST = `
:root { --ss-row: 13px; --ss-ink: rgb(10, 20, 30); --ss-card: rgb(200, 100, 50); --ss-bg: rgb(1, 2, 3); }
.host-btn { padding: var(--ss-row); color: var(--ss-ink); background: var(--ss-card); border: 2px solid var(--ss-ink); }
.host-bg { background: var(--ss-bg); color: var(--ss-ink); border: 0 solid var(--ss-ink); min-height: 10px; }
`;

/** Computed values compared, for every element of the page. */
const PROPS = [
  "color",
  "background-color",
  "background-image",
  "padding",
  "margin",
  "border-color",
  "border-width",
  "border-radius",
  "box-shadow",
  "font-family",
  "font-size",
  "gap",
  "grid-template-columns",
];

let browser: Browser | undefined;
let page: Page | undefined;
let skip = false;
// biome-ignore lint/suspicious/noExplicitAny: the component's props, as each case gives them
let ArtifactView: ComponentType<any>;
/** The page's body in each theme: the host's elements, then the components. */
const markup: Record<Theme, string> = { light: "", dark: "" };

beforeAll(async () => {
  try {
    browser = await ENGINE.launch();
  } catch (e) {
    if (REQUIRED) throw e;
    skip = true;
    return;
  }
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  // The components from their sources, as ./components.test.ts loads them.
  const server: ViteDevServer = await createServer({
    root: ROOT,
    configFile: false,
    logLevel: "silent",
    server: { middlewareMode: true, hmr: false },
    appType: "custom",
    resolve: { conditions: ["source"] },
    ssr: { resolve: { conditions: ["source"], externalConditions: ["source"] } },
  });
  try {
    ({ ArtifactView } = (await server.ssrLoadModule("/src/index.ts")) as {
      // biome-ignore lint/suspicious/noExplicitAny: as above
      ArtifactView: ComponentType<any>;
    });
  } finally {
    await server.close();
  }
  const { spec, evaluation } = hostileArtifact();
  for (const theme of THEMES)
    markup[theme] =
      `<button class="host-btn">Host</button><div class="host-bg"></div><div id="ui">${renderToStaticMarkup(
        createElement(ArtifactView, {
          spec,
          evaluation: evaluation as never,
          locale: "en",
          theme,
          onParamsChange: () => {},
          onRefresh: () => {},
        }),
      )}</div>`;
}, T);

afterAll(async () => {
  await browser?.close();
}, T);

/**
 * The page in a theme, with these stylesheets in this order; each element's computed values, by its
 * path. The theme is set on the page's root, as a host sets it: dark by `data-theme`, light by none.
 */
async function styled(
  theme: Theme,
  sheets: readonly string[],
  within: string,
): Promise<Record<string, string>> {
  const p = page as Page;
  const styles = sheets.map((s) => `<style>${s}</style>`).join("");
  const root = theme === "dark" ? ' data-theme="dark"' : "";
  await p.setContent(
    `<!doctype html><html${root}><head>${styles}</head><body>${markup[theme]}</body></html>`,
  );
  return p.evaluate(
    ({ props, within }) => {
      // biome-ignore lint/suspicious/noExplicitAny: the page's globals; the type check has no DOM library
      const doc = (globalThis as any).document;
      const out: Record<string, string> = {};
      for (const root of doc.querySelectorAll(within)) {
        const all = [root, ...root.querySelectorAll("*")];
        all.forEach((el, i) => {
          // biome-ignore lint/suspicious/noExplicitAny: as above
          const cs = (globalThis as any).getComputedStyle(el);
          out[`${root.id || root.className}#${i}:${el.tagName}.${el.className}`] = props
            .map((n: string) => `${n}=${cs.getPropertyValue(n)}`)
            .join(";");
        });
      }
      return out;
    },
    { props: PROPS, within },
  );
}

describe("a host's own custom properties and the package's stylesheet", () => {
  it(
    "the host's elements look the same before and after the stylesheet is loaded, in either order",
    async (ctx) => {
      if (skip) return ctx.skip();
      const host = ".host-btn, .host-bg";
      for (const theme of THEMES) {
        const before = await styled(theme, [HOST], host);
        expect(before[Object.keys(before)[0] as string]).toContain("padding=13px");
        expect(await styled(theme, [HOST, UI], host), theme).toEqual(before);
        expect(await styled(theme, [UI, HOST], host), theme).toEqual(before);
      }
    },
    T,
  );

  it(
    "the components look the same with and without the host's styles, in either order, in both themes",
    async (ctx) => {
      if (skip) return ctx.skip();
      const alone: Partial<Record<Theme, Record<string, string>>> = {};
      for (const theme of THEMES) {
        const own = await styled(theme, [UI], "#ui");
        alone[theme] = own;
        expect(Object.keys(own).length).toBeGreaterThan(200);
        expect(await styled(theme, [HOST, UI], "#ui"), theme).toEqual(own);
        expect(await styled(theme, [UI, HOST], "#ui"), theme).toEqual(own);
      }
      // The two themes differ: the comparison sees the theme's properties.
      expect(alone.light).not.toEqual(alone.dark);
    },
    T,
  );
});

describe("the tone of a table's cell (12-artifacts/02-blocks «Core blocks»)", () => {
  it(
    "is its color, in every kind of column and both themes; any other value colors nothing",
    async (ctx) => {
      if (skip) return ctx.skip();
      const tones = ["good", "warn", "bad", "warning", null];
      const columns = ["first", "text", "n", "state"];
      const body = renderToStaticMarkup(
        createElement(ArtifactView, {
          spec: {
            spec_version: 1,
            title: "Tones",
            queries: { q: { sql: "SELECT 1" } },
            blocks: [
              {
                id: "t",
                type: "table",
                query: "q",
                columns: columns.map((c) => ({ label: c, column: c, tone_column: "tone" })),
              },
            ],
          },
          evaluation: {
            artifact: `ar_${"A".repeat(16)}`,
            rev: 1,
            at: "2026-12-14T08:00:00.000Z",
            params: {},
            sv: 1,
            etag: "e",
            queries: {
              q: {
                status: "ok",
                columns: [
                  { name: "first", type: "text" },
                  { name: "text", type: "text" },
                  { name: "n", type: "integer" },
                  { name: "state", type: "enum" },
                  { name: "tone", type: "text" },
                ],
                rows: tones.map((tone, i) => [`row ${i}`, "x", i, "open", tone]),
              },
            },
          } as never,
          locale: "en",
          onParamsChange: () => {},
          onRefresh: () => {},
        }),
      );
      const p = page as Page;
      for (const theme of THEMES) {
        const root = theme === "dark" ? ' data-theme="dark"' : "";
        await p.setContent(
          `<!doctype html><html${root}><head><style>${UI}</style></head><body>${body}${["good", "warn", "bad"].map((x) => `<i class="want" style="color:var(--ssui-${x})"></i>`).join("")}</body></html>`,
        );
        const { cells, want } = await p.evaluate(() => {
          // biome-ignore lint/suspicious/noExplicitAny: the page's globals; the type check has no DOM library
          const g = globalThis as any;
          const color = (el: unknown) => g.getComputedStyle(el).color as string;
          return {
            // What the text is drawn in: the innermost element of the cell.
            cells: [...g.document.querySelectorAll("tbody tr")].map((tr) =>
              [...tr.querySelectorAll("td > span:last-child")].map(color),
            ),
            want: [...g.document.querySelectorAll(".want")].map(color),
          };
        });
        expect(new Set(want).size, theme).toBe(3);
        expect(cells.slice(0, 3), theme).toEqual(want.map((c) => columns.map(() => c)));
        for (const row of cells.slice(3)) for (const c of row) expect(want, theme).not.toContain(c);
      }
    },
    T,
  );

  it(
    "a colored text cell is a tag, as an enum value is, but over a bar; a long one is cut in its cell",
    async (ctx) => {
      if (skip) return ctx.skip();
      const long = "Overdue since the first reminder ".repeat(6).trim();
      const rows = [
        ["Rent", "Overdue", "open", 3, "bad"],
        ["Water", "Paid", "open", 2, null],
        ["Power", long, "open", 1, "warn"],
        ["Phone", null, "open", 0, "bad"],
        ["Gas", "", "open", 0, "bad"],
        ["Post", " ", "open", 0, "bad"],
      ];
      const body = renderToStaticMarkup(
        createElement(ArtifactView, {
          spec: {
            spec_version: 1,
            title: "Tags",
            queries: { q: { sql: "SELECT 1" } },
            blocks: [
              {
                id: "t",
                type: "table",
                query: "q",
                bar_column: "n",
                columns: ["name", "said", "state", "n"].map((c) => ({
                  label: c,
                  column: c,
                  tone_column: "tone",
                })),
              },
            ],
          },
          evaluation: {
            artifact: `ar_${"A".repeat(16)}`,
            rev: 1,
            at: "2026-12-14T08:00:00.000Z",
            params: {},
            sv: 1,
            etag: "e",
            queries: {
              q: {
                status: "ok",
                columns: [
                  { name: "name", type: "text" },
                  { name: "said", type: "text" },
                  { name: "state", type: "enum" },
                  { name: "n", type: "integer" },
                  { name: "tone", type: "text" },
                ],
                rows,
              },
            },
          } as never,
          locale: "en",
          onParamsChange: () => {},
          onRefresh: () => {},
        }),
      );
      const p = page as Page;
      await p.setContent(
        `<!doctype html><html><head><style>${UI}</style></head><body>${body}</body></html>`,
      );
      const seen = await p.evaluate(() => {
        // biome-ignore lint/suspicious/noExplicitAny: the page's globals; the type check has no DOM library
        const g = globalThis as any;
        return [...g.document.querySelectorAll("tbody tr")].map((tr) =>
          [...tr.children].map((td) => {
            const text = td.querySelector(".ss-trunc");
            const [box, cell] = [text.getBoundingClientRect(), td.getBoundingClientRect()];
            return {
              tag: td.querySelector(".ss-pill") !== null,
              cut: text.scrollWidth > text.clientWidth + 1,
              inside: box.right <= cell.right + 0.5,
              height: Math.round(cell.height),
            };
          }),
        );
      });
      const tags = seen.map((r) => r.map((c) => c.tag));
      // The name has a bar behind it; `n` is a number; `state` is an enum in every row.
      expect(tags).toEqual([
        [false, true, true, false],
        [false, false, true, false],
        [false, true, true, false],
        [false, false, true, false],
        [false, false, true, false],
        [false, false, true, false],
      ]);
      expect(seen.flat().every((c) => c.inside)).toBe(true);
      expect(seen.map((r) => r[1]?.cut)).toEqual([false, false, true, false, false, false]);
      // A tag does not make its row taller.
      expect(new Set(seen.flat().map((c) => c.height)).size).toBeLessThanOrEqual(2);
      expect(seen[0]?.[0]?.height).toBe(seen[1]?.[0]?.height);
    },
    T,
  );
});
