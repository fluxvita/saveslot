// The picture of an Artifact as drawn, in a real browser: its texts, its code, and the value written beside a
// line. Runs where the browser is installed; skipped elsewhere unless SAVESLOT_TEST_BROWSER_REQUIRED=1, as in
// CI, which fails.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import jsQR from "jsqr";
import { type Browser, chromium, firefox, type Page, webkit } from "playwright";
import { build } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const T = 120_000;
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const REQUIRED = process.env["SAVESLOT_TEST_BROWSER_REQUIRED"] === "1";
/** The browser (SAVESLOT_TEST_BROWSER): Chromium by default; the nightly soak runs the others. */
const ENGINE = { chromium, firefox, webkit }[process.env["SAVESLOT_TEST_BROWSER"] ?? "chromium"];
if (ENGINE === undefined) throw new Error("SAVESLOT_TEST_BROWSER: chromium, firefox or webkit");
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
};

let out = "";
let origin = "";
let server: Server | undefined;
let browser: Browser | undefined;
let page: Page;
let skip = false;

beforeAll(async () => {
  try {
    browser = await ENGINE.launch();
  } catch (e) {
    if (REQUIRED) throw e;
    skip = true;
    return;
  }
  out = mkdtempSync(join(tmpdir(), "saveslot-ui-picture-"));
  await build({
    root: join(ROOT, "browser", "picture"),
    configFile: false,
    logLevel: "silent",
    resolve: { conditions: ["source"] },
    build: { outDir: out, emptyOutDir: true },
  });
  server = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    try {
      const body = readFileSync(join(out, path === "/" ? "index.html" : path));
      res.writeHead(200, { "content-type": TYPES[extname(path) || ".html"] ?? "" }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((r) => server?.listen(0, "127.0.0.1", r));
  const a = server.address();
  origin = `http://127.0.0.1:${typeof a === "object" && a !== null ? a.port : 0}`;
  page = await browser.newPage();
  await page.goto(origin);
  await page.waitForFunction(() => "__draw" in globalThis);
}, T);

afterAll(async () => {
  await browser?.close();
  server?.closeAllConnections();
  await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
  if (out !== "") rmSync(out, { recursive: true, force: true });
}, T);

interface Box {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}
interface Answer {
  readonly width: number;
  readonly height: number;
  readonly texts: readonly Box[];
  readonly slots: readonly { readonly kind: string; readonly index: number }[];
  readonly layout: string;
}
const call = <T>(name: string, ...given: readonly unknown[]): Promise<T> =>
  page.evaluate(
    ({ f, a }) => {
      const run = (globalThis as unknown as Record<string, (...x: readonly unknown[]) => unknown>)[
        f
      ];
      if (run === undefined) throw new Error(`the page has no ${f}`);
      return run(...a);
    },
    { f: name, a: given },
  ) as Promise<T>;
const base = { locale: "en", theme: "light", shape: "portrait" } as const;
const LINK = "https://saveslot.example/p/3kZr8Vw1qLx7TnB5yHs2Dg9M";
const read = async (scale: number) => {
  const { data, width, height } = await call<{ data: number[]; width: number; height: number }>(
    "__pixels",
    scale,
  );
  return jsQR.default(Uint8ClampedArray.from(data), width, height)?.data;
};

/** Texts that cover one another or leave the picture. */
function faults({ texts, width, height }: Answer): string[] {
  const out = texts
    .filter((t) => t.x < 0 || t.y < 0 || t.x + t.w > width || t.y + t.h > height)
    .map((t) => `${t.text} leaves the picture`);
  texts.forEach((a, i) => {
    for (const b of texts.slice(i + 1))
      if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h)
        out.push(`${a.text} and ${b.text}`);
  });
  return out;
}

describe("a picture of an Artifact (12-artifacts/06-sharing «A picture to share»)", () => {
  const pages: readonly (readonly [string, string | undefined, readonly string[]])[] = [
    ["overview", undefined, ["now", "days", "where"]],
    ["overview of series and a ring", undefined, ["now", "kinds", "ring"]],
    ["overview without a number", undefined, ["kinds", "weight"]],
    ["overview of one chart", undefined, ["ring"]],
    ["number", "number", ["now", "days"]],
    ["number with a ring", "number", ["now", "ring"]],
    ["number with rows", "number", ["now", "where"]],
    ["number without a chart", "number", ["now"]],
    ["against last year", "compare", ["now", "years"]],
  ];
  it.each(pages)(
    "%s: no text covers another or leaves the picture",
    async (_, layout, blocks) => {
      if (skip) return;
      for (const locale of ["en", "zh-CN"])
        for (const shape of ["portrait", "landscape"])
          for (const long of [false, true]) {
            const drawn = await call<Answer>("__draw", {
              ...base,
              locale,
              shape,
              long,
              page: blocks,
              ...(layout === undefined ? {} : { layout }),
            });
            expect([drawn.width, drawn.height]).toEqual(
              shape === "portrait" ? [1080, 1440] : [1600, 1000],
            );
            expect(drawn.texts.length).toBeGreaterThan(3);
            expect(faults(drawn), `${locale} ${shape} long=${long}`).toEqual([]);
            // A chat shows the wide one as wide as the upright one: its texts are not the smaller for it.
            if (shape === "landscape")
              expect(Math.min(...drawn.texts.map((t) => t.h / 0.8))).toBeGreaterThanOrEqual(24);
          }
    },
    T,
  );

  it(
    "the code is read back, also from a picture made smaller; a page that is not public has none",
    async () => {
      if (skip) return;
      for (const theme of ["light", "dark"])
        for (const shape of ["portrait", "landscape"]) {
          await call("__draw", { ...base, theme, shape, page: ["now", "days", "where"] });
          expect(await read(1), `${theme} ${shape}`).toBe(LINK);
          expect(await read(0.45), `${theme} ${shape} at 45%`).toBe(LINK);
        }
      const { texts } = await call<Answer>("__draw", {
        ...base,
        page: ["now", "days"],
        open: false,
      });
      expect(await read(1)).toBeUndefined();
      expect(texts.map((t) => t.text).join("\n")).not.toMatch(/scan|https?:/i);
      expect(texts.map((t) => t.text)).toContain("Data as of Dec 30, 2026, 21:40");
    },
    T,
  );

  it(
    "the value of a line's last point is beside the line, or not written",
    async () => {
      if (skip) return;
      const shapes: Record<string, readonly number[]> = {
        falling: [90, 80, 70, 60, 50, 40, 30, 20],
        rising: [20, 30, 40, 50, 60, 70, 80, 90],
        "up at the end": [90, 88, 86, 60, 58, 30, 22, 26],
        "down at the end": [20, 24, 60, 62, 88, 90, 84],
        "up and down": [...Array.from({ length: 30 }, (_, i) => (i % 2 ? 90 : 20)), 55],
        flat: [50, 50, 50, 50],
      };
      const written: string[] = [];
      const left: string[] = [];
      for (const [name, values] of Object.entries(shapes))
        for (const [w, h] of [
          [430, 380],
          [900, 700],
        ] as const) {
          const got = await call<{ text?: string; inside: boolean; under: number; all: number }>(
            "__line",
            values,
            w,
            h,
          );
          if (got.text === undefined) {
            left.push(`${name} ${w}`);
            continue;
          }
          written.push(name);
          expect(got.all, "the line is found by its color").toBeGreaterThan(200);
          expect([name, w, got.inside, got.under]).toEqual([name, w, true, 0]);
        }
      expect(written).toEqual(expect.arrayContaining(["falling", "rising", "flat"]));
      // As close as this, there is a line above and below.
      expect(left).toContain("up and down 430");
    },
    T,
  );
});
