// Lazy-loaded ECharts 6 Canvas chart blocks: `bar`, `stacked_bar`, `line`, `area`, `scatter`, `donut`.
// Strictly honors CSP (`style-src 'self'`, Canvas + richText tooltips, zero HTML tooltip strings)
// and escapes `{`, `}`, `|` before any user/data string reaches ECharts richText.

import type { Block } from "@fluxvita/saveslot-artifact";
import type { ArtifactColumn } from "@fluxvita/saveslot-contract";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  formatAxisDate,
  formatAxisTimestamp,
  formatValue,
  getStrings,
  hasCrossYearDates,
  labelText,
  makeValueAxisFormatter,
  type ShownColumn,
  type ViewerLocale,
} from "../i18n.ts";
import {
  buildEChartsTheme,
  computeCartesianYAxis,
  echarts,
  escapeRichText,
  highlightColor,
  initChart,
  makeAreaGradient,
  otherColor,
  paletteColor,
  resolveBand,
  surfaceBgColor,
  type ThemeMode,
} from "./echarts-setup.ts";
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

type ChartBlockType = Extract<Block, { type: "chart" }>;
type ChartYItem = ChartBlockType["y"][number];

function normalizeYSpec(y: ChartYItem): { column: string; label: string } {
  return typeof y === "string"
    ? { column: y, label: y }
    : { column: y.column, label: y.label || y.column };
}

function hasInlineUnit(col: ArtifactColumn | undefined): boolean {
  return col?.unit === "CNY" || col?.unit === "%" || col?.unit === "min";
}

function DonutBlockView({
  block,
  rows,
  colMap,
  truncated,
  mode,
  locale,
}: {
  readonly block: ChartBlockType;
  readonly rows: readonly QueryRow[];
  readonly colMap: ReadonlyMap<string, ShownColumn>;
  readonly truncated: boolean;
  readonly mode: ThemeMode;
  readonly locale: ViewerLocale;
}) {
  const s = getStrings(locale);
  const firstY = block.y[0];
  const ySpec = firstY !== undefined ? normalizeYSpec(firstY) : { column: "", label: "" };
  const valMeta = colMap.get(ySpec.column);
  const xMeta = colMap.get(block.x);
  const ref = useRef<HTMLDivElement>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);
  const sep = locale === "en" ? ": " : "：";

  const { items, total } = useMemo(() => {
    const valid: Array<{ name: string; value: number }> = [];
    for (const r of rows) {
      const raw = r[ySpec.column];
      if (raw === null || raw === undefined) continue;
      if (typeof raw === "string" && raw.trim() === "") continue;
      const num = Number(raw);
      if (!Number.isFinite(num) || num < 0) continue;
      valid.push({ name: labelText(r[block.x], xMeta, s.untitled, locale), value: num });
    }
    valid.sort((a, b) => b.value - a.value);

    const top = valid.slice(0, 6).map((x, idx) => ({
      ...x,
      key: `${x.name}:${idx}`,
      color: paletteColor(mode, idx),
    }));
    if (valid.length > 6) {
      top.push({
        key: "__other__",
        name: s.otherN(valid.length - 6),
        value: valid.slice(6).reduce((sum, x) => sum + x.value, 0),
        color: otherColor(mode),
      });
    }
    return { items: top, total: top.reduce((sum, x) => sum + x.value, 0) };
  }, [rows, block.x, xMeta, ySpec.column, mode, s, locale]);

  useLayoutEffect(() => {
    if (truncated || items.length === 0) return;
    const el = ref.current;
    if (el === null) return;
    const themeName = `ss-editorial-${mode}`;
    echarts.registerTheme(themeName, buildEChartsTheme(mode));
    const chart = initChart(el, themeName);
    chartRef.current = chart;
    const ro = new ResizeObserver(() => chart.resize());
    ro.observe(el);
    return () => {
      ro.disconnect();
      if (chartRef.current === chart) chartRef.current = null;
      chart.dispose();
    };
  }, [mode, truncated, items.length]);

  useLayoutEffect(() => {
    if (truncated || items.length === 0) return;
    const chart = chartRef.current;
    if (chart === null) return;
    chart.setOption(
      {
        animation: false,
        tooltip: {
          trigger: "item",
          renderMode: "richText",
          formatter: (p: { name?: string; value?: unknown; percent?: number }) => {
            const pct = Math.round(p.percent ?? 0);
            const numVal = typeof p.value === "number" || typeof p.value === "string" ? p.value : 0;
            const formatted = formatValue(numVal, valMeta, { compact: false, locale });
            return escapeRichText(`${p.name ?? ""}${sep}${formatted} (${pct}%)`);
          },
        },
        series: [
          {
            type: "pie",
            radius: ["68%", "86%"],
            center: ["50%", "50%"],
            padAngle: 2,
            itemStyle: { borderRadius: 4 },
            label: { show: false },
            emphasis: { scale: true, scaleSize: 3 },
            data: items.map((x) => ({
              name: x.name,
              value: x.value,
              itemStyle: { color: x.color },
            })),
          },
        ],
      },
      true,
    );
  }, [items, valMeta, locale, sep, truncated]);

  if (truncated) {
    return <div className="ss-empty-compact">{s.donutTruncated}</div>;
  }

  if (items.length === 0) {
    return <div className="ss-empty-compact">{s.noRecords}</div>;
  }

  return (
    <div className="ss-donut-wrap">
      <div className="ss-donut-canvas">
        <div ref={ref} className="ss-donut-canvas-inner" />
        <div className="ss-donut-center">
          <div className="ss-donut-total num">{formatValue(total, valMeta, { locale })}</div>
          <div className="ss-donut-sub">{s.totalLabel}</div>
        </div>
      </div>
      <div className="ss-donut-list">
        {items.map((it) => {
          const pct = total > 0 ? Math.round((it.value / total) * 100) : 0;
          return (
            <div key={it.key} className="ss-donut-row">
              <span className="ss-donut-name">
                <span className="ss-donut-swatch" style={{ background: it.color }} />
                <span className="ss-trunc" title={it.name}>
                  {it.name}
                </span>
              </span>
              <span className="ss-donut-val num">
                {formatValue(it.value, valMeta, { compact: false, locale })}
              </span>
              <span className="ss-donut-pct num">{pct}%</span>
            </div>
          );
        })}
      </div>
    </div>
  );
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

function isDateless(
  block: ChartBlockType,
  rows: readonly QueryRow[],
  colMap: ReadonlyMap<string, ShownColumn>,
): boolean {
  const { rows: drawn, time } = plotted(block, rows, colMap);
  return time !== undefined && drawn.length === 0;
}

/** About what the labels of the vertical axis take of a chart's width, in pixels. */
const AXIS_ROOM = 60;
/** About how wide a label of the horizontal axis is, in pixels. */
const textWidth = (text: string): number =>
  [...text].reduce((sum, c) => sum + (c > "\u2e7f" ? 12 : 7), 0);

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

  const bandFill = mode === "dark" ? "rgba(111,183,157,0.12)" : "rgba(82,139,119,0.10)";
  const bandStroke = mode === "dark" ? "rgba(111,183,157,0.52)" : "rgba(82,139,119,0.48)";
  const bandLabelColor = mode === "dark" ? "#9DA2AE" : "#525666";
  const resolvedBand = resolveBand(block.band, rows);
  // By real distance the lines go to the end of the axis, over a name written there: the band's name
  // is then a series of its own above them.
  const nameAbove = time !== undefined && !even && resolvedBand.kind !== "none";

  const constantMarkArea =
    resolvedBand.kind === "constant"
      ? {
          silent: true,
          itemStyle: { color: bandFill },
          label: {
            show: resolvedBand.label !== "" && !nameAbove,
            position: "insideTopRight",
            fontSize: 10.5,
            color: bandLabelColor,
            formatter: () => escapeRichText(resolvedBand.label),
          },
          data: [
            [
              {
                ...(resolvedBand.from !== undefined ? { yAxis: resolvedBand.from } : {}),
                name: escapeRichText(resolvedBand.label),
              },
              {
                ...(resolvedBand.to !== undefined ? { yAxis: resolvedBand.to } : {}),
              },
            ],
          ],
        }
      : undefined;

  const nameSeries: Record<string, unknown>[] = [];
  if (nameAbove && resolvedBand.kind !== "none" && resolvedBand.label !== "") {
    const label = {
      show: true,
      color: bandLabelColor,
      fontSize: 10.5,
      textBorderColor: surfaceBg,
      textBorderWidth: 3,
      formatter: () => escapeRichText(resolvedBand.label),
    };
    const top =
      resolvedBand.kind === "varying"
        ? resolvedBand.hasTo
          ? resolvedBand.toValues
          : resolvedBand.fromValues
        : [];
    nameSeries.push({
      name: "__ss_band_name__",
      type: "line",
      silent: true,
      symbol: "none",
      tooltip: { show: false },
      lineStyle: { opacity: 0 },
      z: 5,
      data: top.map((v, i) => [time?.places[i] ?? null, v]),
      ...(constantMarkArea !== undefined
        ? {
            markArea: {
              ...constantMarkArea,
              z: 5,
              itemStyle: { color: "transparent" },
              label: { ...label, position: "insideTopRight" },
            },
          }
        : { endLabel: { ...label, align: "right", verticalAlign: "bottom", distance: 0 } }),
    });
  }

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
  /** The horizontal axis by real distance. */
  const timeAxis = () => {
    if (time === undefined) return undefined;
    const ticks = time.kind === "instant" ? instantTicks(time.places, xMeta?.timeZone) : [];
    const midnights = new Set(ticks.filter((k) => k.midnight).map((k) => k.at));
    const label = (at: number) =>
      time.kind === "date"
        ? formatAxisDate(new Date(at).toISOString().slice(0, 10), "date", locale, includeYear)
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
        showLabel = false,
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
          ...(showLabel && resolvedBand.label !== "" && !nameAbove
            ? {
                endLabel: {
                  show: true,
                  color: bandLabelColor,
                  fontSize: 10.5,
                  formatter: () => escapeRichText(resolvedBand.label),
                },
              }
            : {}),
          data: pts,
        };
      };

      if (resolvedBand.hasFrom && !resolvedBand.hasTo) {
        scatterSeries.push(
          buildScatterBandLine("__ss_band_from__", resolvedBand.fromValues, "end", true),
        );
      } else if (!resolvedBand.hasFrom && resolvedBand.hasTo) {
        scatterSeries.push(
          buildScatterBandLine("__ss_band_to__", resolvedBand.toValues, "start", true),
        );
      } else {
        scatterSeries.push(
          buildScatterBandLine("__ss_band_from__", resolvedBand.fromValues, undefined, false),
        );
        scatterSeries.push(
          buildScatterBandLine("__ss_band_to__", resolvedBand.toValues, undefined, true),
        );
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
      series: [...scatterSeries, ...nameSeries],
    };
  } else {
    const isLineOrArea = kind === "line" || kind === "area";
    const overTime = even ? undefined : timeAxis();
    /** A value at its row's place: by the time, or by the row. */
    const at = (i: number, value: number | null) =>
      overTime !== undefined ? [time?.places[i] ?? null, value] : value;

    const xLabels = rows.map((r) => {
      const raw = r[block.x];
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

    const forceAllCats = time === undefined && xLabels.length > 0 && xLabels.length <= 7;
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
      const bandEndLabel =
        resolvedBand.label !== "" && !nameAbove
          ? {
              endLabel: {
                show: true,
                color: bandLabelColor,
                fontSize: 10.5,
                formatter: () => escapeRichText(resolvedBand.label),
              },
            }
          : {};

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
          ...bandEndLabel,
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
          ...bandEndLabel,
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
              ...bandEndLabel,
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
              ...bandEndLabel,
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
        bottom: forceAllCats && narrow ? 34 : 22,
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
              margin: 10,
              lineHeight: 14,
              formatter: (v: string) =>
                escapeRichText(narrow && v.length > 3 ? `${v.slice(0, 3)}\n${v.slice(3)}` : v),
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
        ...nameSeries,
      ],
    };
  }
  return option;
}

/** How many pixels the two dates nearest to each other are apart, as the chart is drawn. */
function barRoom(chart: echarts.ECharts, time: TimedRows): number {
  const from = time.places[0] ?? 0;
  const x = (at: number) => Number(chart.convertToPixel({ xAxisIndex: 0 }, at));
  return Math.abs(x(from + time.smallestGap) - x(from));
}

function CartesianChartBox({
  block,
  rows,
  colMap,
  mode,
  locale,
}: {
  readonly block: ChartBlockType;
  readonly rows: readonly QueryRow[];
  readonly colMap: ReadonlyMap<string, ShownColumn>;
  readonly mode: ThemeMode;
  readonly locale: ViewerLocale;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);
  const lastSizeRef = useRef<{ w: number; h: number }>({ w: 0, h: 0 });
  const [isNarrow, setIsNarrow] = useState(false);
  const plot = useMemo(() => plotted(block, rows, colMap), [block, rows, colMap]);
  /** Why bars over dates are evenly spaced. */
  const [even, setEven] = useState<"same_date" | "tight">();
  /** The width a chart over time was last drawn for. */
  const [timedWidth, setTimedWidth] = useState(0);
  const timed = plot.time !== undefined;

  useLayoutEffect(() => {
    const el = ref.current;
    if (el === null) return;
    const syncSize = () => {
      const w = Math.round(el.clientWidth);
      const h = Math.round(el.clientHeight);
      if (w > 0) {
        const nextNarrow = w < 440;
        setIsNarrow((prev) => (prev === nextNarrow ? prev : nextNarrow));
        if (timed) setTimedWidth(w);
      }
      if (w > 0 && h > 0 && (w !== lastSizeRef.current.w || h !== lastSizeRef.current.h)) {
        lastSizeRef.current = { w, h };
        chartRef.current?.resize();
      }
    };
    syncSize();
    const ro = new ResizeObserver(syncSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [timed]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (el === null) return;
    const themeName = `ss-editorial-${mode}`;
    echarts.registerTheme(themeName, buildEChartsTheme(mode));
    const chart = initChart(el, themeName);
    chartRef.current = chart;
    lastSizeRef.current = { w: Math.round(el.clientWidth), h: Math.round(el.clientHeight) };
    return () => {
      if (chartRef.current === chart) chartRef.current = null;
      chart.dispose();
    };
  }, [mode]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: timedWidth is not read: at another width the ticks are chosen and the bars judged anew.
  useLayoutEffect(() => {
    const chart = chartRef.current;
    const el = ref.current;
    if (chart === null || el === null) return;
    const narrow = el.clientWidth > 0 ? el.clientWidth < 440 : isNarrow;
    const draw = (even: boolean, snug = false) =>
      chart.setOption(
        cartesianOption({
          block,
          plot,
          colMap,
          mode,
          locale,
          width: el.clientWidth,
          narrow,
          even,
          snug,
        }),
        true,
      );
    const { time } = plot;
    if (time === undefined || !(block.kind === "bar" || block.kind === "stacked_bar")) {
      draw(false);
      setEven(undefined);
      return;
    }
    // Bars a few minutes apart would be too thin to see: over instants they are evenly spaced.
    if (time.kind === "instant" || time.sameTime) {
      draw(true);
      setEven(time.sameTime && time.kind === "date" ? "same_date" : undefined);
      return;
    }
    draw(false);
    const beside = block.kind === "bar" ? block.y.length : 1;
    const room = time.smallestGap > 0 ? barRoom(chart, time) : Number.POSITIVE_INFINITY;
    const tight = room < NARROWEST_BAR * beside;
    if (tight) draw(true);
    // Near the limit there is no room to leave between the bars of a date.
    else if (beside > 1 && room < 2 * NARROWEST_BAR * beside) draw(false, true);
    setEven(tight && !time.regular ? "tight" : undefined);
  }, [block, plot, colMap, isNarrow, mode, locale, timedWidth]);

  const s = getStrings(locale);
  const minHeight = isNarrow && block.y.length > 1 ? 255 : 228;
  const notes = [
    ...(plot.time !== undefined && plot.time.undated > 0
      ? [s.chartUndatedRows(plot.time.undated)]
      : []),
    ...(even !== undefined ? [s.chartEvenBars(even)] : []),
  ];
  return (
    <>
      <div ref={ref} className="ss-chart-box" style={{ minHeight }} />
      {notes.map((note) => (
        <p key={note} className="ss-note-foot">
          {note}
        </p>
      ))}
    </>
  );
}

export default function EChartsBlockView({
  block,
  rows,
  colMap,
  truncated,
  mode,
  locale,
}: {
  readonly block: ChartBlockType;
  readonly rows: readonly QueryRow[];
  readonly colMap: ReadonlyMap<string, ShownColumn>;
  readonly truncated: boolean;
  readonly mode: ThemeMode;
  readonly locale: ViewerLocale;
}) {
  if (block.kind === "donut") {
    return (
      <DonutBlockView
        block={block}
        rows={rows}
        colMap={colMap}
        truncated={truncated}
        mode={mode}
        locale={locale}
      />
    );
  }
  // Every row is without a date: there is no place to draw one at.
  if (rows.length > 0 && isDateless(block, rows, colMap))
    return <div className="ss-empty-compact">{getStrings(locale).noRecords}</div>;
  return (
    <CartesianChartBox block={block} rows={rows} colMap={colMap} mode={mode} locale={locale} />
  );
}
