// A chart of the page drawn once more for a picture, out of sight, by the same rules (./../blocks/
// cartesian-option.ts). It is laid out as wide as on a phone and drawn `scale` times as large, so its text
// is as large as a picture needs.

import {
  type ChartBlockType,
  cartesianOption,
  normalizeYSpec,
  plotted,
} from "../blocks/cartesian-option.ts";
import { buildEChartsTheme, type ThemeMode, toFiniteNumber } from "../blocks/chart-theme.ts";
import { type echarts as ECharts, echarts, initChart } from "../blocks/echarts-setup.ts";
import { NARROWEST_BAR } from "../blocks/time-axis.ts";
import { formatValue, type ViewerLocale } from "../i18n.ts";
import { legendLines, type PictureChart } from "./content.ts";

/** How high the value written beside a point is, in pixels of the page. */
export const NAMED = 12;

export interface ChartImage {
  readonly canvas: HTMLCanvasElement;
  /** The value to write beside the point that stands out: its upper left corner, in pixels of the picture. */
  readonly named?: { readonly text: string; readonly x: number; readonly y: number };
}

type Datum = number | null | readonly unknown[] | { readonly value: unknown };
interface Series {
  readonly name?: string;
  readonly type?: string;
  data: Datum[];
}

/** Nobody can point at a picture: the largest bar, or the last point of a line, stands out and has its value written. */
function outstanding(option: Record<string, unknown>, chart: PictureChart, most: string) {
  const { block, colMap } = chart;
  if (block.y.length !== 1 || block.kind === "scatter" || block.highlight_column !== undefined)
    return;
  const column = normalizeYSpec(block.y[0] as ChartBlockType["y"][number]).column;
  const { rows } = plotted(block, chart.rows, colMap);
  const values = rows.map((r) => toFiniteNumber(r[column]));
  const bars = block.kind === "bar" || block.kind === "stacked_bar";
  const largest = Math.max(...values.map((v) => v ?? Number.NEGATIVE_INFINITY));
  const i = bars ? values.indexOf(largest) : values.findLastIndex((v) => v !== null);
  const all = option["series"] as Series[];
  const seriesIndex = all.findIndex(
    (x) => x.type === (bars ? "bar" : "line") && !x.name?.startsWith("__ss_"),
  );
  const series = all[seriesIndex];
  if (series === undefined || (values[i] ?? null) === null) return;
  const places = series.data.map((d) =>
    typeof d === "object" && d !== null && "value" in d ? d.value : d,
  );
  const old = series.data[i];
  const as = typeof old === "object" && old !== null && "value" in old ? old : { value: old };
  series.data = series.data.with(i, {
    ...as,
    ...(bars ? {} : { symbol: "circle", symbolSize: 8 }),
    itemStyle: { color: most },
  } as Datum);
  return { i, bars, seriesIndex, places, raw: rows[i]?.[column] ?? null, meta: colMap.get(column) };
}

type Point = readonly [number, number];
/** Whether the way from `a` to `b` goes through a box. */
function through(a: Point, b: Point, x0: number, y0: number, x1: number, y1: number): boolean {
  let [from, to] = [0, 1];
  for (const [p, d, low, high] of [
    [a[0], b[0] - a[0], x0, x1],
    [a[1], b[1] - a[1], y0, y1],
  ] as const) {
    if (d === 0) {
      if (p < low || p > high) return false;
      continue;
    }
    const [s, e] = [(low - p) / d, (high - p) / d];
    from = Math.max(from, Math.min(s, e));
    to = Math.min(to, Math.max(s, e));
  }
  return from <= to;
}

/** Where a value beside its point is on no line and in the chart; nowhere, and it is not written. */
function roomFor(
  points: readonly (Point | undefined)[],
  i: number,
  bars: boolean,
  w: number,
  size: { readonly width: number; readonly height: number },
): Point | undefined {
  const at = points[i];
  if (at === undefined) return;
  const [height, clear] = [NAMED, 4];
  const first = points.find((p) => p !== undefined) ?? at;
  const inside = (x: number) => Math.min(Math.max(x, first[0] - 8), size.width - 2 - w);
  const middle = inside(at[0] - w / 2);
  for (const [x, y] of [
    [middle, at[1] - 7 - height],
    [middle, at[1] + 9],
    [middle, at[1] - 16 - height],
    [middle, at[1] + 18],
  ] as const) {
    if (y < 0 || y + height > size.height - 24) continue;
    const hit = points.some((p, k) => {
      const next = points[k + 1];
      return (
        p !== undefined &&
        next !== undefined &&
        through(p, next, x - clear, y - clear, x + w + clear, y + height + clear)
      );
    });
    if (bars || !hit) return [x, y];
  }
  return;
}

/** Less room around the chart than on a page, and few enough lines of the scale for a low one. */
function fit(option: Record<string, unknown>, height: number, legend: number) {
  const grid = option["grid"] as Record<string, unknown>;
  const scale = option["yAxis"] as Record<string, unknown>;
  const top = legend > 0 ? 14 + legend * 20 : 26;
  option["grid"] = { ...grid, top, bottom: 4 };
  const interval = Number(scale["interval"]);
  const [min, max] = [Number(scale["min"] ?? 0), Number(scale["max"])];
  const lines = (max - min) / interval;
  const most = Math.max(2, Math.floor((height - top - 24) / 22));
  if (lines > most) scale["interval"] = interval * Math.ceil(lines / most);
}

export function chartImage(
  chart: PictureChart,
  {
    width,
    height,
    scale,
    mode,
    locale,
    most,
    measure,
  }: {
    /** In pixels of the picture. */
    readonly width: number;
    readonly height: number;
    readonly scale: number;
    readonly mode: ThemeMode;
    readonly locale: ViewerLocale;
    /** The color of what stands out. */
    readonly most: string;
    /** How wide a value of that height is, in pixels of the page. */
    readonly measure: (text: string, size: number) => number;
  },
): ChartImage {
  const theme = `ss-editorial-${mode}`;
  echarts.registerTheme(theme, buildEChartsTheme(mode));
  const size = { width: Math.round(width / scale), height: Math.round(height / scale) };
  const drawn: ECharts.ECharts = initChart(document.createElement("div"), theme, {
    ...size,
    devicePixelRatio: scale,
  });
  try {
    const { block, colMap } = chart;
    const plot = plotted(block, chart.rows, colMap);
    let out: ReturnType<typeof outstanding>;
    const draw = (even: boolean) => {
      const option = cartesianOption({
        block,
        plot,
        colMap,
        mode,
        locale,
        width: size.width,
        narrow: size.width < 440,
        even,
      });
      out = outstanding(option, chart, most);
      fit(option, size.height, legendLines(block, size.width));
      drawn.setOption(option, true);
    };
    const { time } = plot;
    const bars = block.kind === "bar" || block.kind === "stacked_bar";
    draw(bars && time !== undefined && (time.kind === "instant" || time.sameTime));
    if (bars && time?.kind === "date" && time.smallestGap > 0) {
      const x = (at: number) => Number(drawn.convertToPixel({ xAxisIndex: 0 }, at));
      const from = time.places[0] ?? 0;
      const beside = block.kind === "bar" ? block.y.length : 1;
      if (Math.abs(x(from + time.smallestGap) - x(from)) < NARROWEST_BAR * beside) draw(true);
    }
    const canvas = drawn.renderToCanvas({ pixelRatio: scale, backgroundColor: "transparent" });
    if (out === undefined) return { canvas };
    const { seriesIndex, places } = out;
    const points = places.map((value, i) => {
      const [x, y] = Array.isArray(value) ? value : [i, value];
      if (y === null || y === undefined) return undefined;
      const at = drawn.convertToPixel({ seriesIndex }, [x, y]);
      return [at[0], at[1]] as Point;
    });
    const text = formatValue(out.raw, out.meta, { locale });
    const at = roomFor(points, out.i, out.bars, measure(text, NAMED), size);
    return {
      canvas,
      ...(at !== undefined ? { named: { text, x: at[0] * scale, y: at[1] * scale } } : {}),
    };
  } finally {
    drawn.dispose();
  }
}
