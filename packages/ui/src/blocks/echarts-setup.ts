// Tree-shaken ECharts 6 core registration (imported ONLY by the lazy-loaded ChartBlocks chunk).
// Pure palettes, axis scaling, band resolution, and richText escaping live in `./chart-theme.ts`
// so the list page and chart-free Artifacts do not load ECharts eagerly.

import { BarChart, LineChart, PieChart, ScatterChart } from "echarts/charts";
import {
  GridComponent,
  LegendComponent,
  MarkAreaComponent,
  TooltipComponent,
} from "echarts/components";
import * as echarts from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";
import { hexToRgba, type ThemeMode } from "./chart-theme.ts";

echarts.use([
  LineChart,
  BarChart,
  PieChart,
  ScatterChart,
  GridComponent,
  LegendComponent,
  MarkAreaComponent,
  TooltipComponent,
  CanvasRenderer,
]);

export {
  buildEChartsTheme,
  type CartesianYBounds,
  type ChartBandSpec,
  computeCartesianYAxis,
  computeNiceYAxis,
  escapeRichText,
  hexToRgba,
  highlightColor,
  otherColor,
  paletteColor,
  type ResolvedBand,
  rankedBarColor,
  resolveBand,
  surfaceBgColor,
  type ThemeMode,
} from "./chart-theme.ts";
export { echarts };

/**
 * A chart in `host`. ECharts' painter (zrender) empties its container with `innerHTML = ""` when it
 * starts and when it is disposed of, which a page requiring Trusted Types refuses: the components
 * set no HTML (web-parts-for-host-consoles.md §4). `host` gets an `innerHTML` of its own that empties
 * it through the DOM instead, and refuses anything but the empty string.
 */
export function initChart(host: HTMLElement, theme: string): echarts.ECharts {
  if (!Object.hasOwn(host, "innerHTML")) {
    Object.defineProperty(host, "innerHTML", {
      configurable: true,
      get: () => "",
      set: (html: unknown) => {
        if (html !== "") throw new TypeError("the Artifact components set no HTML");
        host.replaceChildren();
      },
    });
  }
  return echarts.init(host, theme, { renderer: "canvas" });
}

export function makeAreaGradient(color: string, mode: ThemeMode): object {
  const topAlpha = mode === "dark" ? 0.14 : 0.09;
  return new echarts.graphic.LinearGradient(0, 0, 0, 1, [
    { offset: 0, color: hexToRgba(color, topAlpha) },
    { offset: 1, color: hexToRgba(color, 0) },
  ]);
}
