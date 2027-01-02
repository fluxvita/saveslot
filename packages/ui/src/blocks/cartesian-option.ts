// What ECharts draws a chart with axes from (`line`, `area`, `bar`, `stacked_bar`, `scatter`): its option,
// from the block and the rows. Every text of a user or the data that reaches ECharts' rich text is
// escaped.

import type { Block } from "@fluxvita/saveslot-artifact";
import type { ArtifactColumn } from "@fluxvita/saveslot-contract";
import {
  formatAxisDate,
  formatAxisMonth,
  formatAxisTimestamp,
  formatValue,
  hasCrossYearDates,
  makeValueAxisFormatter,
  type ShownColumn,
  type ViewerLocale,
} from "../i18n.ts";
import {
  computeCartesianYAxis,
  escapeRichText,
  highlightColor,
  makeAreaGradient,
  paletteColor,
  resolveBand,
  surfaceBgColor,
  type ThemeMode,
  toFiniteNumber,
} from "./chart-theme.ts";
import { isOfNames } from "./names-axis.ts";
import type { CellValue, QueryRow } from "./outcome.ts";
import {
  inOrderOfTime,
  instantTicks,
  NARROWEST_BAR,
  standsAlone,
  type TimedRows,
  type TimeKind,
  timeKind,
  timeRange,
  withRoom,
} from "./time-axis.ts";

export type ChartBlockType = Extract<Block, { type: "chart" }>;
type ChartYItem = ChartBlockType["y"][number];

export function normalizeYSpec(y: ChartYItem): { column: string; label: string } {
  return typeof y === "string"
    ? { column: y, label: y }
    : { column: y.column, label: y.label || y.column };
}

function hasInlineUnit(col: ArtifactColumn | undefined): boolean {
  return col?.unit === "CNY" || col?.unit === "%" || col?.unit === "min";
}

/** The rows of a chart as it draws them: over time, in its order and without those that have none. */
export interface Plotted {
  readonly rows: readonly QueryRow[];
  readonly time: (TimedRows & { readonly kind: TimeKind }) | undefined;
}

export function plotted(
  block: ChartBlockType,
  rows: readonly QueryRow[],
  colMap: ReadonlyMap<string, ShownColumn>,
): Plotted {
  const kind = timeKind(
    colMap.get(block.x),
    rows.map((r) => r[block.x]),
  );
  if (kind === undefined) return { rows, time: undefined };
  const timed = inOrderOfTime(rows, block.x, kind);
  return { rows: timed.rows, time: { ...timed, kind } };
}

export function isDateless(
  block: ChartBlockType,
  rows: readonly QueryRow[],
  colMap: ReadonlyMap<string, ShownColumn>,
): boolean {
  const { rows: drawn, time } = plotted(block, rows, colMap);
  return time !== undefined && drawn.length === 0;
}

/**
 * The rows of a `line` or an `area` that has no line to draw, as no series has two points with a
 * value: those with a value. `undefined` where the chart is drawn.
 */
export function tooFewPoints(block: ChartBlockType, plot: Plotted): readonly number[] | undefined {
  if (block.kind !== "line" && block.kind !== "area") return undefined;
  const columns = block.y.map((y) => normalizeYSpec(y).column);
  const has = (r: QueryRow, column: string) => toFiniteNumber(r[column]) !== null;
  if (columns.some((c) => plot.rows.filter((r) => has(r, c)).length > 1)) return undefined;
  return plot.rows.flatMap((r, i) => (columns.some((c) => has(r, c)) ? [i] : []));
}

export const bandColors = (mode: ThemeMode) =>
  mode === "dark"
    ? { fill: "rgba(111,183,157,0.12)", stroke: "rgba(111,183,157,0.52)" }
    : { fill: "rgba(82,139,119,0.10)", stroke: "rgba(82,139,119,0.48)" };

/** About what the labels of the vertical axis take of a chart's width, in pixels. */
const AXIS_ROOM = 60;
/** About how wide a label of the horizontal axis is, in pixels. */
export const textWidth = (text: string): number =>
  [...text].reduce((sum, c) => sum + (c > "\u2e7f" ? 12 : 7), 0);

/** The names of bars that stand for one each; `undefined` where the horizontal axis is of something else. */
export function barNames(
  block: ChartBlockType,
  plot: Plotted,
  colMap: ReadonlyMap<string, ShownColumn>,
  locale: ViewerLocale,
): readonly string[] | undefined {
  if (plot.time !== undefined || (block.kind !== "bar" && block.kind !== "stacked_bar"))
    return undefined;
  const meta = colMap.get(block.x);
  const names = plot.rows.map((r) => formatValue(r[block.x], meta, { compact: true, locale }));
  const present = names.filter((_, i) => (plot.rows[i]?.[block.x] ?? null) !== null);
  return isOfNames(meta, present) ? names : undefined;
}

/**
 * How far the bar of each row reaches from zero: its first number, or all that is stacked, up and down,
 * without their signs.
 */
export function barSizes(block: ChartBlockType, rows: readonly QueryRow[]): (number | null)[] {
  const columns = block.y.map((y) => normalizeYSpec(y).column);
  return rows.map((r) => {
    const parts = (block.kind === "stacked_bar" ? columns : columns.slice(0, 1))
      .map((c) => toFiniteNumber(r[c]))
      .filter((n) => n !== null);
    return parts.length === 0 ? null : parts.reduce((sum, n) => sum + Math.abs(n), 0);
  });
}

/** What ECharts draws a chart from. `even`: over time, one step for each row instead of the real distances. */
export function cartesianOption({
  block,
  plot,
  colMap,
  mode,
  locale,
  width,
  narrow,
  even,
  snug = false,
  names,
  nameSize,
}: {
  readonly block: ChartBlockType;
  readonly plot: Plotted;
  readonly colMap: ReadonlyMap<string, ShownColumn>;
  readonly mode: ThemeMode;
  readonly locale: ViewerLocale;
  /** Of the chart, in pixels. */
  readonly width: number;
  readonly narrow: boolean;
  readonly even: boolean;
  /** Bars side by side without room between them, where they would take more than the smallest gap. */
  readonly snug?: boolean;
  /** What is written under each bar, on an axis of names. */
  readonly names?: readonly string[] | undefined;
  /** Of these, in pixels. */
  readonly nameSize?: number | undefined;
}): Record<string, unknown> {
  const { rows, time } = plot;
  const surfaceBg = surfaceBgColor(mode);
  const hlColor = highlightColor(mode);
  const kind = block.kind;
  const ySpecs = block.y.map(normalizeYSpec);
  const primaryCol = ySpecs[0]?.column ?? "";
  const primaryColMeta = primaryCol !== "" ? colMap.get(primaryCol) : undefined;
  const primaryUnit = primaryColMeta?.unit ?? "";
  const xMeta = colMap.get(block.x);
  const highlightCol = block.highlight_column;
  const sep = locale === "en" ? ": " : "：";

  const { fill: bandFill, stroke: bandStroke } = bandColors(mode);
  const resolvedBand = resolveBand(block.band, rows);
  const constantMarkArea =
    resolvedBand.kind === "constant"
      ? {
          silent: true,
          itemStyle: { color: bandFill },
          data: [
            [
              resolvedBand.from !== undefined ? { yAxis: resolvedBand.from } : {},
              resolvedBand.to !== undefined ? { yAxis: resolvedBand.to } : {},
            ],
          ],
        }
      : undefined;

  const hasLegend = ySpecs.length > 1;
  const legendConfig = hasLegend
    ? {
        show: true,
        type: "plain",
        top: 0,
        ...(narrow ? { left: 0, itemGap: 10 } : { right: 0 }),
        data: ySpecs.map((ys) => ys.label),
        formatter: (name: string) => escapeRichText(name),
      }
    : { show: false };

  const includeYear =
    time !== undefined &&
    hasCrossYearDates(
      rows.map((r) => r[block.x]),
      xMeta?.type,
      xMeta?.timeZone,
    );
  /** A date on the axis. */
  const dateLabel = (day: string) =>
    time?.monthly
      ? formatAxisMonth(day, locale, includeYear)
      : formatAxisDate(day, "date", locale, includeYear);
  /** The horizontal axis by real distance. */
  const timeAxis = () => {
    if (time === undefined) return undefined;
    const ticks = time.kind === "instant" ? instantTicks(time.places, xMeta?.timeZone) : [];
    const midnights = new Set(ticks.filter((k) => k.midnight).map((k) => k.at));
    const label = (at: number) =>
      time.kind === "date"
        ? dateLabel(new Date(at).toISOString().slice(0, 10))
        : formatAxisTimestamp(
            at,
            // At a midnight, the day that begins.
            midnights.has(at) ? "date" : "zoned_datetime",
            locale,
            includeYear,
            xMeta?.timeZone,
          );
    const range = timeRange(time, kind === "bar" || kind === "stacked_bar");
    const perPixel = (range.max - range.min) / Math.max(1, width - AXIS_ROOM);
    return {
      type: "time",
      ...range,
      axisLabel: {
        customValues: withRoom(
          time.kind === "date" ? time.places : ticks.map((k) => k.at),
          (at) => (textWidth(label(at)) + 8) * perPixel,
        ),
        margin: 10,
        formatter: (at: number) => escapeRichText(label(at)),
      },
    };
  };

  let option: Record<string, unknown> = {};

  if (kind === "scatter") {
    const allYNums: number[] = [...resolvedBand.rangeNums];
    const allXNums: number[] = [];
    for (const r of rows) {
      const rawX = r[block.x];
      if (time === undefined && rawX !== null && rawX !== undefined) {
        const xn = Number(rawX);
        if (Number.isFinite(xn)) allXNums.push(Math.abs(xn));
      }
      for (const ys of ySpecs) {
        const rawY = r[ys.column];
        if (rawY !== null && rawY !== undefined && rawY !== "") {
          const yn = Number(rawY);
          if (Number.isFinite(yn)) allYNums.push(Math.abs(yn));
        }
      }
    }

    const maxY = Math.max(0, ...allYNums);
    const maxX = Math.max(0, ...allXNums);
    const yAxisFmt = makeValueAxisFormatter(maxY, primaryColMeta, locale);
    const xAxisNumFmt = makeValueAxisFormatter(maxX, xMeta, locale);

    const scatterSeries: Record<string, unknown>[] = ySpecs.map((ys, idx) => {
      const color = paletteColor(mode, idx);
      const points: Record<string, unknown>[] = [];
      for (const [i, r] of rows.entries()) {
        const rawX = r[block.x] ?? null;
        const rawY = r[ys.column] ?? null;
        if (rawX === null || rawY === null) continue;
        const xCoord = time !== undefined ? (time.places[i] ?? Number.NaN) : Number(rawX);
        const yNum = Number(rawY);
        if (!Number.isFinite(xCoord) || !Number.isFinite(yNum)) continue;
        points.push({
          value: [xCoord, yNum],
          rawX,
          rawY,
          ...(highlightCol !== undefined && idx === 0 && r[highlightCol]
            ? { itemStyle: { color: hlColor } }
            : {}),
        });
      }
      return {
        name: ys.label,
        type: "scatter",
        symbolSize: 8,
        itemStyle: { color },
        ...(idx === 0 && constantMarkArea !== undefined ? { markArea: constantMarkArea } : {}),
        data: points,
      };
    });

    // Per-row varying column band on scatter (boundary line + one-sided area fill when applicable).
    if (resolvedBand.kind === "varying") {
      const buildScatterBandLine = (
        name: string,
        vals: ReadonlyArray<number | null>,
        origin?: "start" | "end",
      ) => {
        const pts: Array<[number, number] | null> = [];
        for (let i = 0; i < rows.length; i++) {
          const r = rows[i];
          const yVal = vals[i];
          if (r === undefined || yVal === null || yVal === undefined) {
            pts.push(null);
            continue;
          }
          const rawX = r[block.x] ?? null;
          const xCoord = time !== undefined ? (time.places[i] ?? Number.NaN) : Number(rawX);
          if (!Number.isFinite(xCoord)) {
            pts.push(null);
            continue;
          }
          pts.push([xCoord, yVal]);
        }
        return {
          name,
          type: "line",
          silent: true,
          symbol: "none",
          connectNulls: false,
          tooltip: { show: false },
          lineStyle: { width: 1, type: "dashed", color: bandStroke },
          ...(origin !== undefined ? { areaStyle: { color: bandFill, origin } } : {}),
          data: pts,
        };
      };

      if (resolvedBand.hasFrom && !resolvedBand.hasTo) {
        scatterSeries.push(
          buildScatterBandLine("__ss_band_from__", resolvedBand.fromValues, "end"),
        );
      } else if (!resolvedBand.hasFrom && resolvedBand.hasTo) {
        scatterSeries.push(buildScatterBandLine("__ss_band_to__", resolvedBand.toValues, "start"));
      } else {
        scatterSeries.push(buildScatterBandLine("__ss_band_from__", resolvedBand.fromValues));
        scatterSeries.push(buildScatterBandLine("__ss_band_to__", resolvedBand.toValues));
      }
    }

    option = {
      animation: false,
      legend: legendConfig,
      grid: {
        top: hasLegend ? (narrow ? 54 : 38) : 28,
        right: 14,
        bottom: 24,
        left: 6,
        containLabel: true,
      },
      tooltip: {
        trigger: "item",
        renderMode: "richText",
        formatter: (p: unknown) => {
          const item = p as {
            seriesIndex?: number;
            data?: { rawX?: CellValue; rawY?: CellValue };
          };
          const ys = ySpecs[item.seriesIndex ?? 0];
          if (ys === undefined || item.data === undefined) return "";
          const yMeta = colMap.get(ys.column);
          const xText = formatValue(item.data.rawX ?? null, xMeta, {
            compact: false,
            locale,
            includeYear,
          });
          const yText = formatValue(item.data.rawY ?? null, yMeta, {
            compact: false,
            locale,
          });
          const labelPrefix = ySpecs.length > 1 ? `${ys.label}${sep}` : "";
          return escapeRichText(`${xText}\n${labelPrefix}${yText}`);
        },
      },
      xAxis: timeAxis() ?? {
        type: "value",
        scale: true,
        name: hasInlineUnit(xMeta) ? "" : escapeRichText(xMeta?.unit ?? ""),
        axisLabel: {
          hideOverlap: true,
          margin: 10,
          formatter: (v: number) => escapeRichText(xAxisNumFmt(v)),
        },
      },
      yAxis: {
        type: "value",
        scale: true,
        name: hasInlineUnit(primaryColMeta) ? "" : escapeRichText(primaryUnit),
        nameTextStyle: { align: "left", padding: [0, 0, 6, 0] },
        axisLabel: { formatter: (v: number) => escapeRichText(yAxisFmt(v)) },
      },
      series: scatterSeries,
    };
  } else {
    const isLineOrArea = kind === "line" || kind === "area";
    const overTime = even ? undefined : timeAxis();
    /** A value at its row's place: by the time, or by the row. */
    const at = (i: number, value: number | null) =>
      overTime !== undefined ? [time?.places[i] ?? null, value] : value;

    const xLabels = rows.map((r, i) => {
      const name = names?.[i];
      if (name !== undefined) return name;
      const raw = r[block.x];
      if (time?.kind === "date") return dateLabel(String(raw).trim().slice(0, 10));
      if (time !== undefined) {
        return formatAxisDate(raw, xMeta?.type, locale, includeYear, xMeta?.timeZone);
      }
      return formatValue(raw, xMeta, { compact: true, locale, includeYear });
    });

    const cartesianKind =
      kind === "line" || kind === "area" || kind === "stacked_bar" ? kind : "bar";
    const { niceY, axisMax } = computeCartesianYAxis(
      cartesianKind,
      rows,
      ySpecs.map((ys) => ys.column),
      resolvedBand.rangeNums,
    );
    const yAxisFmt = makeValueAxisFormatter(axisMax, primaryColMeta, locale);

    const forceAllCats =
      names !== undefined || (time === undefined && xLabels.length > 0 && xLabels.length <= 7);
    const showDots = isLineOrArea && rows.length <= 60;

    const dataSeries: Record<string, unknown>[] = ySpecs.map((ys, idx) => {
      const seriesColor = paletteColor(mode, idx);
      return {
        name: ys.label,
        type: isLineOrArea ? "line" : "bar",
        ...(kind === "stacked_bar" ? { stack: "total" } : {}),
        connectNulls: false,
        ...(isLineOrArea
          ? {
              smooth: 0.18,
              symbol: "circle",
              showSymbol: showDots,
              showAllSymbol: showDots,
              symbolSize: 5,
              lineStyle: { width: 2, color: seriesColor },
            }
          : {
              barMaxWidth: 28,
              ...(overTime !== undefined ? { barMinWidth: NARROWEST_BAR } : {}),
              ...(snug ? { barGap: 0, barCategoryGap: 0 } : {}),
            }),
        // Only `area` draws a gradient fill; single-series `line` stays a crisp unshaded line.
        ...(kind === "area" ? { areaStyle: { color: makeAreaGradient(seriesColor, mode) } } : {}),
        itemStyle: !isLineOrArea
          ? {
              borderRadius: kind === "stacked_bar" ? [2, 2, 0, 0] : [4, 4, 0, 0],
              color: seriesColor,
            }
          : {
              color: surfaceBg,
              borderColor: seriesColor,
              borderWidth: 1.8,
            },
        ...(idx === 0 && constantMarkArea !== undefined ? { markArea: constantMarkArea } : {}),
        data: rows.map((r, i) => {
          const raw = r[ys.column];
          if (raw === null || raw === undefined || raw === "") return at(i, null);
          const val = Number(raw);
          if (!Number.isFinite(val)) return at(i, null);
          if (highlightCol !== undefined && idx === 0 && r[highlightCol]) {
            return {
              value: at(i, val),
              ...(isLineOrArea ? { symbol: "circle", symbolSize: 8 } : {}),
              itemStyle: isLineOrArea
                ? { color: hlColor, borderColor: surfaceBg, borderWidth: 1.5 }
                : { color: hlColor },
            };
          }
          return at(i, val);
        }),
      };
    });

    // Of a long line over time only the points highlighted and those no line reaches are drawn: as
    // series of their own, since a line shows all of its points or none.
    const pointSeries: Record<string, unknown>[] =
      isLineOrArea && !showDots && overTime !== undefined
        ? dataSeries.map((series, idx) => {
            const column = rows.map((r) => r[ySpecs[idx]?.column ?? ""]);
            const shown = (i: number) =>
              standsAlone(column, i) ||
              (highlightCol !== undefined && idx === 0 && Boolean(rows[i]?.[highlightCol]));
            return {
              name: `__ss_points_${idx}__`,
              type: "line",
              silent: true,
              tooltip: { show: false },
              symbol: "circle",
              symbolSize: 5,
              showAllSymbol: true,
              lineStyle: { width: 0 },
              itemStyle: series["itemStyle"],
              z: 3,
              data: (series["data"] as unknown[]).filter((_, i) => shown(i)),
            };
          })
        : [];

    // Per-row varying column-based reference band.
    const bandSeries: Record<string, unknown>[] = [];
    if (resolvedBand.kind === "varying") {
      if (resolvedBand.hasFrom && !resolvedBand.hasTo) {
        bandSeries.push({
          name: "__ss_band_from__",
          type: "line",
          silent: true,
          symbol: "none",
          connectNulls: false,
          z: 1,
          tooltip: { show: false },
          lineStyle: { width: 1, type: "dashed", color: bandStroke },
          areaStyle: { color: bandFill, origin: "end" },
          data: resolvedBand.fromValues,
        });
      } else if (!resolvedBand.hasFrom && resolvedBand.hasTo) {
        bandSeries.push({
          name: "__ss_band_to__",
          type: "line",
          silent: true,
          symbol: "none",
          connectNulls: false,
          z: 1,
          tooltip: { show: false },
          lineStyle: { width: 1, type: "dashed", color: bandStroke },
          areaStyle: { color: bandFill, origin: "start" },
          data: resolvedBand.toValues,
        });
      } else {
        // Both `from` and `to` vary across rows.
        let canStack = true;
        const baseData: (number | null)[] = [];
        const spanData: (number | null)[] = [];
        for (let i = 0; i < rows.length; i++) {
          const f = resolvedBand.fromValues[i] ?? null;
          const t = resolvedBand.toValues[i] ?? null;
          if (f === null || t === null) {
            baseData.push(null);
            spanData.push(null);
            continue;
          }
          const lo = Math.min(f, t);
          const hi = Math.max(f, t);
          if (lo < 0) canStack = false;
          baseData.push(lo);
          spanData.push(hi - lo);
        }

        if (canStack) {
          bandSeries.push(
            {
              name: "__ss_band_base__",
              type: "line",
              stack: "__ss_band__",
              silent: true,
              symbol: "none",
              connectNulls: false,
              z: 1,
              tooltip: { show: false },
              lineStyle: { width: 1, type: "dashed", color: bandStroke },
              data: baseData,
            },
            {
              name: "__ss_band_span__",
              type: "line",
              stack: "__ss_band__",
              silent: true,
              symbol: "none",
              connectNulls: false,
              z: 1,
              tooltip: { show: false },
              lineStyle: { width: 1, type: "dashed", color: bandStroke },
              areaStyle: { color: bandFill },
              data: spanData,
            },
          );
        } else {
          bandSeries.push(
            {
              name: "__ss_band_from__",
              type: "line",
              silent: true,
              symbol: "none",
              connectNulls: false,
              z: 1,
              tooltip: { show: false },
              lineStyle: { width: 1, type: "dashed", color: bandStroke },
              data: resolvedBand.fromValues,
            },
            {
              name: "__ss_band_to__",
              type: "line",
              silent: true,
              symbol: "none",
              connectNulls: false,
              z: 1,
              tooltip: { show: false },
              lineStyle: { width: 1, type: "dashed", color: bandStroke },
              data: resolvedBand.toValues,
            },
          );
        }
      }
    }

    option = {
      animation: false,
      tooltip: {
        trigger: "axis",
        renderMode: "richText",
        formatter: (params: unknown) => {
          const list = Array.isArray(params) ? params : [params];
          // Every row of that time: more than one where rows share it.
          const hit = new Set<number>();
          for (const it of list as { seriesName?: unknown; dataIndex?: unknown }[]) {
            if (typeof it?.seriesName !== "string" || it.seriesName.startsWith("__ss_")) continue;
            if (typeof it.dataIndex === "number") hit.add(it.dataIndex);
          }
          const lines: string[] = [];
          for (const idx of [...hit].sort((a, b) => a - b)) {
            const row = rows[idx];
            if (row === undefined) continue;
            const header = escapeRichText(
              formatValue(row[block.x], xMeta, { compact: false, locale, includeYear }),
            );
            if (!lines.includes(header)) lines.push(header);
            for (const ys of ySpecs) {
              const valText = formatValue(row[ys.column], colMap.get(ys.column), {
                compact: false,
                locale,
              });
              lines.push(escapeRichText(`${ys.label}${sep}${valText}`));
            }
          }
          return lines.join("\n");
        },
      },
      legend: legendConfig,
      grid: {
        top: hasLegend ? (narrow ? 54 : 38) : 28,
        right: 12,
        bottom: forceAllCats && narrow && names === undefined ? 34 : 22,
        left: 6,
        containLabel: true,
      },
      xAxis: overTime ?? {
        type: "category",
        data: xLabels,
        axisLabel: forceAllCats
          ? {
              interval: 0,
              hideOverlap: false,
              ...(nameSize !== undefined ? { fontSize: nameSize } : {}),
              margin: 10,
              lineHeight: 14,
              formatter: (v: string) =>
                escapeRichText(
                  names === undefined && narrow && v.length > 3
                    ? `${v.slice(0, 3)}\n${v.slice(3)}`
                    : v,
                ),
            }
          : {
              hideOverlap: true,
              margin: 10,
              formatter: (v: string) => escapeRichText(v),
            },
      },
      yAxis: {
        type: "value",
        scale: false,
        ...(niceY !== null
          ? { min: niceY.min, max: niceY.max, interval: niceY.interval }
          : { splitNumber: 4 }),
        name: hasInlineUnit(primaryColMeta) ? "" : escapeRichText(primaryUnit),
        nameTextStyle: { align: "left", padding: [0, 0, 6, 0] },
        axisLabel: { formatter: (v: number) => escapeRichText(yAxisFmt(v)) },
      },
      series: [
        ...bandSeries.map((band) => ({
          ...band,
          data: (band["data"] as (number | null)[]).map((v, i) => at(i, v)),
        })),
        ...dataSeries,
        ...pointSeries,
      ],
    };
  }
  return option;
}
