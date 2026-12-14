// Tree-shaken ECharts 6 core registration and curated Editorial palettes (Light & Dark).
// Uses Canvas renderer + richText tooltips to comply strictly with Content-Security-Policy
// (`style-src 'self'`, no inline styles, no HTML strings rendered from user data).

import { BarChart, LineChart, PieChart, ScatterChart } from "echarts/charts";
import {
  GridComponent,
  LegendComponent,
  MarkAreaComponent,
  TooltipComponent,
} from "echarts/components";
import * as echarts from "echarts/core";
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

export { echarts };

export type ThemeMode = "light" | "dark";

// Curated low-fatigue editorial ink palette: slate, steel, sage, ochre, clay, stone.
const PALETTES: Record<ThemeMode, readonly string[]> = {
  light: ["#2E3A46", "#5D7791", "#528B77", "#C68B53", "#BA6A63", "#8D949E"],
  dark: ["#D5DCE4", "#86A8CA", "#6FB79D", "#DDA26B", "#D6857E", "#8E96A4"],
};

const PRIMARY_BAR_COLOR: Record<ThemeMode, string> = {
  light: "#2F3A45",
  dark: "#CBD4DF",
};

const HIGHLIGHT_COLORS: Record<ThemeMode, string> = {
  light: "#C95D3A",
  dark: "#E28362",
};

const OTHER_COLORS: Record<ThemeMode, string> = {
  light: "#D6D8DC",
  dark: "#3A3D44",
};

const SURFACE_BGS: Record<ThemeMode, string> = {
  light: "#faf8f5",
  dark: "#121214",
};

export function paletteColor(mode: ThemeMode, index: number): string {
  const pal = PALETTES[mode];
  return pal[((index % pal.length) + pal.length) % pal.length] ?? "#2E3A46";
}

export function rankedBarColor(mode: ThemeMode, rankIndex: number): string {
  const base = PRIMARY_BAR_COLOR[mode];
  const opacities = [0.94, 0.78, 0.64, 0.52, 0.42, 0.34];
  const alpha = opacities[Math.min(rankIndex, opacities.length - 1)] ?? 0.34;
  return hexToRgba(base, alpha);
}

export function highlightColor(mode: ThemeMode): string {
  return HIGHLIGHT_COLORS[mode];
}

export function otherColor(mode: ThemeMode): string {
  return OTHER_COLORS[mode];
}

export function surfaceBgColor(mode: ThemeMode): string {
  return SURFACE_BGS[mode];
}

export function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return hex;
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

export function makeAreaGradient(color: string, mode: ThemeMode): object {
  const topAlpha = mode === "dark" ? 0.14 : 0.09;
  return new echarts.graphic.LinearGradient(0, 0, 0, 1, [
    { offset: 0, color: hexToRgba(color, topAlpha) },
    { offset: 1, color: hexToRgba(color, 0) },
  ]);
}

export function buildEChartsTheme(mode: ThemeMode): Record<string, unknown> {
  const isDark = mode === "dark";
  const ink3 = isDark ? "#8E8D88" : "#787774";
  const line1 = isDark ? "rgba(255,255,255,0.06)" : "rgba(55,53,47,0.075)";
  return {
    color: [...PALETTES[mode]],
    backgroundColor: "transparent",
    textStyle: {
      fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", sans-serif',
      color: ink3,
      fontSize: 11.5,
    },
    grid: { top: 28, right: 12, bottom: 24, left: 6, containLabel: true },
    categoryAxis: {
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { color: ink3, fontSize: 11.5 },
      splitLine: { show: false },
    },
    valueAxis: {
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { color: ink3, fontSize: 11 },
      splitLine: {
        show: true,
        lineStyle: {
          color: line1,
          width: 1,
          type: "dashed",
        },
      },
    },
    legend: {
      textStyle: { color: ink3, fontSize: 11.5 },
      icon: "circle",
      itemWidth: 8,
      itemHeight: 8,
    },
    tooltip: {
      // Strictly richText on Canvas: never builds HTML strings with inline style attributes.
      renderMode: "richText",
      confine: true,
      backgroundColor: isDark ? "#F3F4F6" : "#1C1D20",
      borderWidth: 0,
      textStyle: { color: isDark ? "#15161A" : "#FFFFFF", fontSize: 12 },
    },
  };
}

function niceStep(range: number, targetSplits = 4): number {
  const safeRange = range > 0 ? range : 1;
  const rough = safeRange / targetSplits;
  const pow = 10 ** Math.floor(Math.log10(rough));
  const frac = rough / pow;
  const niceFrac = frac <= 1 ? 1 : frac <= 2 ? 2 : frac <= 2.5 ? 2.5 : frac <= 5 ? 5 : 10;
  return niceFrac * pow;
}

/** Snaps line/area Y-axis bounds to clean interval multiples so extreme values never collide with ticks. */
export function computeNiceYAxis(
  rawMin: number,
  rawMax: number,
): { min: number; max: number; interval: number } {
  let lo = rawMin;
  let hi = rawMax;
  if (lo === hi) {
    if (lo === 0) return { min: 0, max: 4, interval: 1 };
    const pad = Math.max(Math.abs(lo) * 0.1, 1);
    lo -= pad;
    hi += pad;
  }
  const anchorZero = lo >= 0 && (lo === 0 || lo <= hi * 0.35);
  const span = hi - lo;
  const tMin = anchorZero ? 0 : lo - span * 0.08;
  const tMax = hi + span * 0.08;
  const step = niceStep(tMax - tMin, 4);
  const niceMin = anchorZero ? 0 : Math.floor(tMin / step) * step;
  const niceMax = Math.ceil(tMax / step) * step;
  return {
    min: Number(niceMin.toFixed(6)),
    max: Number((niceMax > niceMin ? niceMax : niceMin + step).toFixed(6)),
    interval: Number(step.toFixed(6)),
  };
}
