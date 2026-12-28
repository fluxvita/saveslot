// Pure editorial chart palette, Wilkinson axis scaling, ECharts richText escaping,
// and reference-band resolution helpers. Contains ZERO ECharts imports so the list page
// and chart-free Artifacts never pull ECharts into the initial bundle.

import type { Block } from "@fluxvita/saveslot-artifact";
import type { QueryRow } from "./outcome.ts";

export type ThemeMode = "light" | "dark";
export type ArtifactStyle = "default" | "montra" | "stub" | "brutalist";
export const ARTIFACT_STYLES: readonly ArtifactStyle[] = ["default", "montra", "stub", "brutalist"];

export function isArtifactStyle(value: unknown): value is ArtifactStyle {
  return value === "default" || value === "montra" || value === "stub" || value === "brutalist";
}

export function normalizeArtifactStyle(value: unknown): ArtifactStyle {
  return isArtifactStyle(value) ? value : "default";
}

export type ChartBandSpec = NonNullable<Extract<Block, { type: "chart" }>["band"]>;

// Curated palettes per Artifact visual style (each verified for light & dark readability).
const PALETTES: Record<ArtifactStyle, Record<ThemeMode, readonly string[]>> = {
  // Low-fatigue editorial ink palette: slate, steel, sage, ochre, clay, stone.
  default: {
    light: ["#161A2B", "#4F647E", "#3D8B6B", "#D9951A", "#BA6A63", "#8D949E"],
    dark: ["#ECECE7", "#8A96A8", "#5EB894", "#F2B33D", "#D6857E", "#626A78"],
  },
  // Montra tactile luminous 6-color palette (blue, violet, mint, orange, cyan, rose).
  montra: {
    light: ["#4996fe", "#8e83fd", "#4ebf8e", "#fd872f", "#15b2c5", "#f05a6d"],
    dark: ["#5ca2ff", "#9b90ff", "#53cc98", "#ff9445", "#38c7d9", "#ff6b7d"],
  },
  // Keepsake Stub editorial archival ink & vermilion palette.
  stub: {
    light: ["#1a1714", "#b8422c", "#4a6b52", "#b07d3a", "#5c5b7a", "#4f757d"],
    dark: ["#f4ede2", "#e07b6b", "#6ec49a", "#deb268", "#a89ec9", "#7aaab2"],
  },
  // Neo-Brutalist high-contrast palette (emerald, cobalt, orange, violet, cyan, crimson).
  brutalist: {
    light: ["#059669", "#2563eb", "#ea580c", "#7c3aed", "#0891b2", "#e11d48"],
    dark: ["#34d399", "#60a5fa", "#fb923c", "#a78bfa", "#22d3ee", "#fb7185"],
  },
};

const PRIMARY_BAR_COLOR: Record<ArtifactStyle, Record<ThemeMode, string>> = {
  default: { light: "#161A2B", dark: "#E8E8E2" },
  montra: { light: "#4996fe", dark: "#5ca2ff" },
  stub: { light: "#1a1714", dark: "#f4ede2" },
  brutalist: { light: "#059669", dark: "#34d399" },
};

const HIGHLIGHT_COLORS: Record<ArtifactStyle, Record<ThemeMode, string>> = {
  default: { light: "#D9951A", dark: "#F2B33D" },
  montra: { light: "#fd872f", dark: "#ff9445" },
  stub: { light: "#b8422c", dark: "#e5836f" },
  brutalist: { light: "#ea580c", dark: "#fb923c" },
};

const OTHER_COLORS: Record<ArtifactStyle, Record<ThemeMode, string>> = {
  default: { light: "#D6D8DC", dark: "#2C3038" },
  montra: { light: "#d5d8e0", dark: "#383b45" },
  stub: { light: "#cfc4b2", dark: "#463f37" },
  brutalist: { light: "#a1a1aa", dark: "#4b6460" },
};

const SURFACE_BGS: Record<ArtifactStyle, Record<ThemeMode, string>> = {
  default: { light: "#fafaf8", dark: "#060708" },
  montra: { light: "#ffffff", dark: "#131418" },
  stub: { light: "#faf6ee", dark: "#211e1a" },
  brutalist: { light: "#f8faf5", dark: "#0f2421" },
};

export function paletteColor(
  mode: ThemeMode,
  index: number,
  style: ArtifactStyle = "default",
): string {
  const pal = PALETTES[style][mode];
  return pal[((index % pal.length) + pal.length) % pal.length] ?? "#2E3A46";
}

export function rankedBarColor(
  mode: ThemeMode,
  rankIndex: number,
  style: ArtifactStyle = "default",
): string {
  const base = PRIMARY_BAR_COLOR[style][mode];
  const opacities = [0.94, 0.78, 0.64, 0.52, 0.42, 0.34];
  const alpha = opacities[Math.min(rankIndex, opacities.length - 1)] ?? 0.34;
  return hexToRgba(base, alpha);
}

export function highlightColor(mode: ThemeMode, style: ArtifactStyle = "default"): string {
  return HIGHLIGHT_COLORS[style][mode];
}

export function otherColor(mode: ThemeMode, style: ArtifactStyle = "default"): string {
  return OTHER_COLORS[style][mode];
}

export function surfaceBgColor(mode: ThemeMode, style: ArtifactStyle = "default"): string {
  return SURFACE_BGS[style][mode];
}

export function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return hex;
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

/**
 * Neutralizes ZRender / ECharts rich-text style syntax (`{styleName|text}`) in plain-text
 * strings by inserting an invisible zero-width space adjacent to `{`, `|`, and `}`.
 * Ensures untrusted strings like `{a|x}` render verbatim on Canvas with zero style injection.
 */
export function escapeRichText(text: string): string {
  return text.replace(/\{/g, "{\u200B").replace(/\|/g, "\u200B|").replace(/\}/g, "\u200B}");
}

export function buildEChartsTheme(
  mode: ThemeMode,
  style: ArtifactStyle = "default",
): Record<string, unknown> {
  const isDark = mode === "dark";
  if (style === "montra") {
    const ink3 = isDark ? "#959ba8" : "#575d6b";
    const line1 = isDark ? "rgba(255,255,255,0.065)" : "rgba(16,24,40,0.06)";
    return {
      color: [...PALETTES.montra[mode]],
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
      timeAxis: {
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
          },
        },
      },
      legend: {
        textStyle: { color: ink3, fontSize: 11.5 },
        icon: "roundRect",
        itemWidth: 9,
        itemHeight: 9,
      },
      tooltip: {
        // Strictly richText on Canvas: never builds HTML strings with inline style attributes.
        renderMode: "richText",
        confine: true,
        backgroundColor: isDark ? "#f3f4f6" : "#18191d",
        borderWidth: 0,
        textStyle: { color: isDark ? "#131418" : "#ffffff", fontSize: 12 },
      },
    };
  }

  if (style === "stub") {
    const ink3 = isDark ? "#b0a596" : "#574f45";
    const line1 = isDark ? "rgba(245,236,222,0.12)" : "#dfd4c2";
    return {
      color: [...PALETTES.stub[mode]],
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
      timeAxis: {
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
        backgroundColor: isDark ? "#f4ede2" : "#1a1714",
        borderWidth: 0,
        textStyle: { color: isDark ? "#171512" : "#faf6ee", fontSize: 12 },
      },
    };
  }

  if (style === "brutalist") {
    const ink3 = isDark ? "#ccfbf1" : "#27272a";
    const axisColor = isDark ? "#5eead4" : "#111111";
    const line1 = isDark ? "rgba(94,234,212,0.18)" : "rgba(17,17,17,0.16)";
    return {
      color: [...PALETTES.brutalist[mode]],
      backgroundColor: "transparent",
      textStyle: {
        fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", sans-serif',
        color: ink3,
        fontSize: 11.5,
      },
      grid: { top: 28, right: 12, bottom: 24, left: 6, containLabel: true },
      categoryAxis: {
        axisLine: { show: true, lineStyle: { color: axisColor, width: 1.5 } },
        axisTick: { show: false },
        axisLabel: { color: ink3, fontSize: 11.5, fontWeight: 600 },
        splitLine: { show: false },
      },
      timeAxis: {
        axisLine: { show: true, lineStyle: { color: axisColor, width: 1.5 } },
        axisTick: { show: false },
        axisLabel: { color: ink3, fontSize: 11.5, fontWeight: 600 },
        splitLine: { show: false },
      },
      valueAxis: {
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: ink3, fontSize: 11, fontWeight: 600 },
        splitLine: {
          show: true,
          lineStyle: {
            color: line1,
            width: 1,
          },
        },
      },
      legend: {
        textStyle: { color: ink3, fontSize: 11.5, fontWeight: 600 },
        icon: "rect",
        itemWidth: 9,
        itemHeight: 9,
      },
      tooltip: {
        // Strictly richText on Canvas: never builds HTML strings with inline style attributes.
        renderMode: "richText",
        confine: true,
        backgroundColor: isDark ? "#5eead4" : "#111111",
        borderWidth: 0,
        textStyle: { color: isDark ? "#071a17" : "#f8faf5", fontSize: 12 },
      },
    };
  }

  const ink3 = isDark ? "#9DA2AE" : "#525666";
  const line1 = isDark ? "rgba(255,255,255,0.08)" : "rgba(96,126,162,0.12)";
  return {
    color: [...PALETTES.default[mode]],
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
    timeAxis: {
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

/** The fill under an `area`'s line, fading downwards; as data, which ECharts takes like its own gradient. */
export function makeAreaGradient(color: string, mode: ThemeMode): object {
  const topAlpha = mode === "dark" ? 0.24 : 0.18;
  return {
    type: "linear",
    x: 0,
    y: 0,
    x2: 0,
    y2: 1,
    colorStops: [
      { offset: 0, color: hexToRgba(color, topAlpha) },
      { offset: 1, color: hexToRgba(color, 0) },
    ],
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

export interface CartesianYBounds {
  readonly niceY: { readonly min: number; readonly max: number; readonly interval: number } | null;
  readonly axisMax: number;
}

/**
 * Computes Y-axis range and tick bounds for Cartesian charts (`line`, `area`, `bar`, `stacked_bar`).
 * For `stacked_bar`, positive and negative values are summed separately per row so stacked bars
 * never clip above or below when fitting a reference `band`.
 */
export function computeCartesianYAxis(
  kind: "line" | "area" | "bar" | "stacked_bar",
  rows: readonly QueryRow[],
  yColumns: readonly string[],
  bandRangeNums: readonly number[],
): CartesianYBounds {
  const isLineOrArea = kind === "line" || kind === "area";
  const allNums: number[] = [];
  let maxPositive = 0;
  let minNegative = 0;
  let maxAbsValue = 0;

  for (const r of rows) {
    let posStack = 0;
    let negStack = 0;
    for (const col of yColumns) {
      const v = r[col];
      if (v !== null && v !== undefined && v !== "" && !Number.isNaN(Number(v))) {
        const num = Number(v);
        allNums.push(num);
        if (kind === "stacked_bar") {
          if (num >= 0) posStack += num;
          else negStack += num;
        } else {
          maxPositive = Math.max(maxPositive, num);
          minNegative = Math.min(minNegative, num);
          maxAbsValue = Math.max(maxAbsValue, Math.abs(num));
        }
      }
    }
    if (kind === "stacked_bar") {
      maxPositive = Math.max(maxPositive, posStack);
      minNegative = Math.min(minNegative, negStack);
      maxAbsValue = Math.max(maxAbsValue, posStack, Math.abs(negStack));
    }
  }

  for (const bn of bandRangeNums) {
    maxAbsValue = Math.max(maxAbsValue, Math.abs(bn));
  }

  let niceY: { min: number; max: number; interval: number } | null = null;
  if (isLineOrArea) {
    const rangeNums = [...allNums, ...bandRangeNums];
    if (rangeNums.length > 0) {
      niceY = computeNiceYAxis(Math.min(...rangeNums), Math.max(...rangeNums));
    }
  } else if (bandRangeNums.length > 0) {
    const barMax = Math.max(0, maxPositive, ...bandRangeNums);
    const barMin = Math.min(0, minNegative, ...bandRangeNums);
    niceY = computeNiceYAxis(barMin, barMax);
  }

  const axisMax = Math.max(
    maxAbsValue,
    niceY !== null ? Math.max(Math.abs(niceY.max), Math.abs(niceY.min)) : 0,
  );
  return { niceY, axisMax };
}

export type ResolvedBand =
  | { readonly kind: "none"; readonly rangeNums: readonly number[] }
  | {
      readonly kind: "constant";
      readonly from: number | undefined;
      readonly to: number | undefined;
      readonly label: string;
      readonly rangeNums: readonly number[];
    }
  | {
      readonly kind: "varying";
      readonly hasFrom: boolean;
      readonly hasTo: boolean;
      readonly fromValues: ReadonlyArray<number | null>;
      readonly toValues: ReadonlyArray<number | null>;
      readonly label: string;
      readonly rangeNums: readonly number[];
    };

export function toFiniteNumber(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "string" && raw.trim() === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/**
 * Resolves a ChartBlock `band` (constant values or per-row query columns, with either end optional)
 * into either a constant `markArea` band or a per-row varying band, collecting all numeric bounds
 * for Y-axis scaling.
 */
export function resolveBand(
  band: ChartBandSpec | undefined,
  rows: readonly QueryRow[],
): ResolvedBand {
  if (band === undefined) return { kind: "none", rangeNums: [] };
  const hasFrom = band.from_value !== undefined || band.from_column !== undefined;
  const hasTo = band.to_value !== undefined || band.to_column !== undefined;
  if (!hasFrom && !hasTo) return { kind: "none", rangeNums: [] };

  const label = band.label ?? "";
  const rangeNums: number[] = [];
  const fromValues: (number | null)[] = [];
  const toValues: (number | null)[] = [];

  const constFromVal = band.from_value !== undefined ? toFiniteNumber(band.from_value) : null;
  const constToVal = band.to_value !== undefined ? toFiniteNumber(band.to_value) : null;

  if (rows.length === 0) {
    if (constFromVal !== null) rangeNums.push(constFromVal);
    if (constToVal !== null) rangeNums.push(constToVal);
    if (constFromVal !== null || constToVal !== null) {
      return {
        kind: "constant",
        from: constFromVal ?? undefined,
        to: constToVal ?? undefined,
        label,
        rangeNums,
      };
    }
    return { kind: "none", rangeNums: [] };
  }

  for (const r of rows) {
    const f =
      band.from_value !== undefined
        ? constFromVal
        : band.from_column !== undefined
          ? toFiniteNumber(r[band.from_column])
          : null;
    const t =
      band.to_value !== undefined
        ? constToVal
        : band.to_column !== undefined
          ? toFiniteNumber(r[band.to_column])
          : null;
    fromValues.push(f);
    toValues.push(t);
    if (f !== null) rangeNums.push(f);
    if (t !== null) rangeNums.push(t);
  }

  if (rangeNums.length === 0) return { kind: "none", rangeNums: [] };

  const uniqueFrom = new Set(fromValues.filter((v): v is number => v !== null));
  const uniqueTo = new Set(toValues.filter((v): v is number => v !== null));
  const fromHasNullGap = hasFrom && fromValues.some((v) => v === null);
  const toHasNullGap = hasTo && toValues.some((v) => v === null);

  if (uniqueFrom.size <= 1 && uniqueTo.size <= 1 && !fromHasNullGap && !toHasNullGap) {
    const from = uniqueFrom.size === 1 ? [...uniqueFrom][0] : undefined;
    const to = uniqueTo.size === 1 ? [...uniqueTo][0] : undefined;
    return { kind: "constant", from, to, label, rangeNums };
  }

  return { kind: "varying", hasFrom, hasTo, fromValues, toValues, label, rangeNums };
}
