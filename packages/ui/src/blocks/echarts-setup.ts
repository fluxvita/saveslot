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
import { graphic } from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";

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
export { echarts, graphic };

/**
 * A chart in `host`. ECharts' painter (zrender) empties its container with `innerHTML = ""` when it
 * starts and when it is disposed of, which a page requiring Trusted Types refuses: the components
 * set no HTML (web-parts-for-host-consoles.md §4). `host` gets an `innerHTML` of its own that empties
 * it through the DOM instead, and refuses anything but the empty string.
 */
export function initChart(
  host: HTMLElement,
  theme: string,
  /** For a `host` that is not on the page. */
  size: {
    readonly width?: number;
    readonly height?: number;
    readonly devicePixelRatio?: number;
  } = {},
): echarts.ECharts {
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
  return echarts.init(host, theme, { renderer: "canvas", ...size });
}
