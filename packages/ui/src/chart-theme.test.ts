// Unit tests for Artifact visual style presets (`default`, `montra`, `brutalist`) across
// chart palettes, ECharts themes, and component data-artifact-style attributes.

import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ArtifactEvaluation } from "@fluxvita/saveslot-contract";
import { type ComponentType, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ARTIFACT_STYLES,
  buildEChartsTheme,
  highlightColor,
  isArtifactStyle,
  normalizeArtifactStyle,
  otherColor,
  paletteColor,
  rankedBarColor,
  surfaceBgColor,
} from "./blocks/chart-theme.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

describe("ArtifactStyle helpers and ECharts theme presets", () => {
  it("validates and normalizes artifact styles with default fallback", () => {
    expect(ARTIFACT_STYLES).toEqual(["default", "montra", "stub", "brutalist"]);
    for (const style of ARTIFACT_STYLES) {
      expect(isArtifactStyle(style)).toBe(true);
      expect(normalizeArtifactStyle(style)).toBe(style);
    }
    for (const bad of [undefined, null, "", "unknown", "dark", 42, {}]) {
      expect(isArtifactStyle(bad)).toBe(false);
      expect(normalizeArtifactStyle(bad)).toBe("default");
    }
  });

  it("produces distinct palettes and strict richText ECharts themes for every style and mode", () => {
    expect(paletteColor("light", 0)).toBe("#161A2B");
    expect(paletteColor("light", 0, "default")).toBe("#161A2B");
    expect(paletteColor("light", 0, "montra")).toBe("#4996fe");
    expect(paletteColor("dark", 0, "montra")).toBe("#5ca2ff");
    expect(paletteColor("light", 0, "stub")).toBe("#1a1714");
    expect(paletteColor("dark", 0, "stub")).toBe("#f4ede2");
    expect(paletteColor("light", 0, "brutalist")).toBe("#059669");
    expect(paletteColor("dark", 0, "brutalist")).toBe("#34d399");

    expect(highlightColor("light", "montra")).toBe("#fd872f");
    expect(highlightColor("light", "stub")).toBe("#b8422c");
    expect(highlightColor("dark", "stub")).toBe("#e5836f");
    expect(highlightColor("light", "brutalist")).toBe("#ea580c");
    expect(otherColor("light", "stub")).toBe("#cfc4b2");
    expect(otherColor("light", "brutalist")).toBe("#a1a1aa");
    expect(surfaceBgColor("light", "stub")).toBe("#faf6ee");
    expect(surfaceBgColor("dark", "stub")).toBe("#211e1a");
    expect(surfaceBgColor("light", "brutalist")).toBe("#f8faf5");
    expect(surfaceBgColor("dark", "brutalist")).toBe("#0f2421");
    expect(rankedBarColor("light", 0, "montra")).toBe("rgba(73,150,254,0.94)");
    expect(rankedBarColor("light", 0, "stub")).toBe("rgba(26,23,20,0.94)");
    expect(rankedBarColor("light", 0, "brutalist")).toBe("rgba(5,150,105,0.94)");

    for (const style of ARTIFACT_STYLES) {
      for (const mode of ["light", "dark"] as const) {
        const theme = buildEChartsTheme(mode, style) as {
          color: string[];
          legend: { icon: string };
          categoryAxis: { axisLine: { show: boolean } };
          tooltip: { renderMode: string };
        };
        expect(theme.color.length).toBe(6);
        expect(theme.tooltip.renderMode).toBe("richText");
        if (style === "default" || style === "stub") {
          expect(theme.legend.icon).toBe("circle");
          expect(theme.categoryAxis.axisLine.show).toBe(false);
        } else if (style === "montra") {
          expect(theme.legend.icon).toBe("roundRect");
          expect(theme.categoryAxis.axisLine.show).toBe(false);
        } else {
          expect(theme.legend.icon).toBe("rect");
          expect(theme.categoryAxis.axisLine.show).toBe(true);
        }
      }
    }
  });
});

describe("ArtifactView and ArtifactBlocks data-artifact-style rendering", () => {
  // biome-ignore lint/suspicious/noExplicitAny: props vary by component
  type Component = ComponentType<any>;
  let server: ViteDevServer;
  let ui: { ArtifactView: Component; ArtifactBlocks: Component };

  beforeAll(async () => {
    server = await createServer({
      root: ROOT,
      configFile: false,
      logLevel: "silent",
      server: { middlewareMode: true, hmr: false },
      appType: "custom",
      resolve: { conditions: ["source"] },
      ssr: { resolve: { conditions: ["source"], externalConditions: ["source"] } },
    });
    ui = (await server.ssrLoadModule("/src/index.ts")) as typeof ui;
  }, 30_000);

  afterAll(async () => {
    await server?.close();
  });

  const evaluation = {
    artifact: `ar_${"A".repeat(16)}`,
    rev: 1,
    at: "2026-12-18T06:00:00Z",
    params: {},
    sv: 1,
    etag: '"1"',
    queries: {
      summary: { status: "ok", columns: [{ name: "total", type: "integer" }], rows: [[42]] },
    },
  } as unknown as ArtifactEvaluation;

  const spec = {
    spec_version: 1,
    title: "Demo",
    queries: { summary: { sql: "SELECT 42 AS total" } },
    blocks: [
      {
        id: "kpis",
        type: "stats",
        query: "summary",
        items: [{ column: "total", label: "Total" }],
      },
    ],
  };

  it("omits data-artifact-style for default or invalid values and sets it for montra and brutalist", () => {
    const baseProps = {
      spec,
      evaluation,
      locale: "en",
      theme: "light",
      onParamsChange: () => {},
      onRefresh: () => {},
    };

    const defaultHtml = renderToStaticMarkup(createElement(ui.ArtifactView, baseProps));
    expect(defaultHtml).not.toContain("data-artifact-style");

    const invalidHtml = renderToStaticMarkup(
      createElement(ui.ArtifactView, { ...baseProps, artifactStyle: "bogus" }),
    );
    expect(invalidHtml).not.toContain("data-artifact-style");

    const montraHtml = renderToStaticMarkup(
      createElement(ui.ArtifactView, { ...baseProps, artifactStyle: "montra" }),
    );
    expect(montraHtml).toContain('class="ss-artifact-view" data-artifact-style="montra"');
    expect(montraHtml).toContain('class="ss-bento" data-artifact-style="montra"');

    const stubHtml = renderToStaticMarkup(
      createElement(ui.ArtifactView, { ...baseProps, artifactStyle: "stub" }),
    );
    expect(stubHtml).toContain('class="ss-artifact-view" data-artifact-style="stub"');
    expect(stubHtml).toContain('class="ss-bento" data-artifact-style="stub"');

    const brutalistBlocksHtml = renderToStaticMarkup(
      createElement(ui.ArtifactBlocks, {
        rawBlocks: spec.blocks,
        evaluation,
        mode: "dark",
        artifactStyle: "brutalist",
        locale: "en",
      }),
    );
    expect(brutalistBlocksHtml).toContain('class="ss-bento" data-artifact-style="brutalist"');
  });
});
