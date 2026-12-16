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
  makeValueAxisFormatter,
  type ViewerLocale,
} from "../i18n.ts";
import {
  buildEChartsTheme,
  computeNiceYAxis,
  echarts,
  escapeRichText,
  highlightColor,
  makeAreaGradient,
  otherColor,
  paletteColor,
  resolveBand,
  surfaceBgColor,
  type ThemeMode,
} from "./echarts-setup.ts";
import type { CellValue, QueryRow } from "./outcome.ts";

type ChartBlockType = Extract<Block, { type: "chart" }>;
type ChartYItem = ChartBlockType["y"][number];

function normalizeYSpec(y: ChartYItem): { column: string; label: string } {
  return typeof y === "string"
    ? { column: y, label: y }
    : { column: y.column, label: y.label || y.column };
}

function isTimeColumnType(t: ArtifactColumn["type"] | undefined): boolean {
  return t === "date" || t === "zoned_datetime";
}

function parseTimeMs(raw: CellValue | undefined, colType?: ArtifactColumn["type"]): number {
  if (typeof raw !== "string") return Number.NaN;
  const trimmed = raw.trim();
  if (trimmed === "") return Number.NaN;
  if (colType === "date" || /^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const dt = new Date(`${trimmed.slice(0, 10)}T00:00:00`);
    return dt.getTime();
  }
  return Date.parse(trimmed);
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
  readonly colMap: ReadonlyMap<string, ArtifactColumn>;
  readonly truncated: boolean;
  readonly mode: ThemeMode;
  readonly locale: ViewerLocale;
}) {
  const s = getStrings(locale);
  const firstY = block.y[0];
  const ySpec = firstY !== undefined ? normalizeYSpec(firstY) : { column: "", label: "" };
  const valMeta = colMap.get(ySpec.column);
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
      valid.push({ name: String(r[block.x] ?? s.untitled), value: num });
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
  }, [rows, block.x, ySpec.column, mode, s]);

  useLayoutEffect(() => {
    if (truncated || items.length === 0) return;
    const el = ref.current;
    if (el === null) return;
    const themeName = `ss-editorial-${mode}`;
    echarts.registerTheme(themeName, buildEChartsTheme(mode));
    const chart = echarts.init(el, themeName, { renderer: "canvas" });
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

function CartesianChartBox({
  block,
  rows,
  colMap,
  mode,
  locale,
}: {
  readonly block: ChartBlockType;
  readonly rows: readonly QueryRow[];
  readonly colMap: ReadonlyMap<string, ArtifactColumn>;
  readonly mode: ThemeMode;
  readonly locale: ViewerLocale;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);
  const lastSizeRef = useRef<{ w: number; h: number }>({ w: 0, h: 0 });
  const [isNarrow, setIsNarrow] = useState(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (el === null) return;
    const syncSize = () => {
      const w = Math.round(el.clientWidth);
      const h = Math.round(el.clientHeight);
      if (w > 0) {
        const nextNarrow = w < 440;
        setIsNarrow((prev) => (prev === nextNarrow ? prev : nextNarrow));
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
  }, []);

  useLayoutEffect(() => {
    const el = ref.current;
    if (el === null) return;
    const themeName = `ss-editorial-${mode}`;
    echarts.registerTheme(themeName, buildEChartsTheme(mode));
    const chart = echarts.init(el, themeName, { renderer: "canvas" });
    chartRef.current = chart;
    lastSizeRef.current = { w: Math.round(el.clientWidth), h: Math.round(el.clientHeight) };
    return () => {
      if (chartRef.current === chart) chartRef.current = null;
      chart.dispose();
    };
  }, [mode]);

  useLayoutEffect(() => {
    const chart = chartRef.current;
    const el = ref.current;
    if (chart === null || el === null) return;
    const narrow = el.clientWidth > 0 ? el.clientWidth < 440 : isNarrow;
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
    const bandLabelColor = mode === "dark" ? "#8E8D88" : "#6B6A66";
    const resolvedBand = resolveBand(block.band, rows);

    const constantMarkArea =
      resolvedBand.kind === "constant"
        ? {
            silent: true,
            itemStyle: { color: bandFill },
            label: {
              show: resolvedBand.label !== "",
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

    let option: Record<string, unknown> = {};

    if (kind === "scatter") {
      const isTimeX =
        isTimeColumnType(xMeta?.type) ||
        (xMeta === undefined &&
          rows.some((r) => {
            const rawX = r[block.x];
            return typeof rawX === "string" && /^\d{4}-\d{2}-\d{2}/.test(rawX);
          }));
      const includeYear =
        isTimeX &&
        hasCrossYearDates(
          rows.map((r) => r[block.x]),
          xMeta?.type,
        );

      const allYNums: number[] = [...resolvedBand.rangeNums];
      const allXNums: number[] = [];
      for (const r of rows) {
        const rawX = r[block.x];
        if (!isTimeX && rawX !== null && rawX !== undefined) {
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
        for (const r of rows) {
          const rawX = r[block.x] ?? null;
          const rawY = r[ys.column] ?? null;
          if (rawX === null || rawY === null) continue;
          const xCoord = isTimeX ? parseTimeMs(rawX, xMeta?.type) : Number(rawX);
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
            const xCoord = isTimeX ? parseTimeMs(rawX, xMeta?.type) : Number(rawX);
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
            ...(showLabel && resolvedBand.label !== ""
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
        xAxis: isTimeX
          ? {
              type: "time",
              scale: true,
              axisLabel: {
                hideOverlap: true,
                margin: 10,
                formatter: (v: number) =>
                  escapeRichText(
                    formatAxisTimestamp(v, xMeta?.type ?? "date", locale, includeYear),
                  ),
              },
            }
          : {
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
      const isTimeX =
        isTimeColumnType(xMeta?.type) ||
        (xMeta === undefined &&
          rows.length > 0 &&
          rows.every((r) => {
            const rawX = r[block.x];
            return typeof rawX === "string" && /^\d{4}-\d{2}-\d{2}/.test(rawX);
          }));
      const includeYear =
        isTimeX &&
        hasCrossYearDates(
          rows.map((r) => r[block.x]),
          xMeta?.type,
        );

      const xLabels = rows.map((r) => {
        const raw = r[block.x];
        if (isTimeX) {
          return formatAxisDate(raw, xMeta?.type, locale, includeYear);
        }
        return formatValue(raw, xMeta, { compact: true, locale, includeYear });
      });

      const allNums: number[] = [];
      let maxStackedOrSingle = 0;
      for (const r of rows) {
        let stackSum = 0;
        for (const ys of ySpecs) {
          const v = r[ys.column];
          if (v !== null && v !== undefined && v !== "" && !Number.isNaN(Number(v))) {
            const num = Number(v);
            allNums.push(num);
            if (kind === "stacked_bar") stackSum += Math.max(0, num);
            else maxStackedOrSingle = Math.max(maxStackedOrSingle, Math.abs(num));
          }
        }
        if (kind === "stacked_bar") maxStackedOrSingle = Math.max(maxStackedOrSingle, stackSum);
      }
      for (const bn of resolvedBand.rangeNums) {
        maxStackedOrSingle = Math.max(maxStackedOrSingle, Math.abs(bn));
      }

      let niceY: { min: number; max: number; interval: number } | null = null;
      if (isLineOrArea) {
        const rangeNums = [...allNums, ...resolvedBand.rangeNums];
        if (rangeNums.length > 0) {
          niceY = computeNiceYAxis(Math.min(...rangeNums), Math.max(...rangeNums));
        }
      }

      const axisMax = Math.max(
        maxStackedOrSingle,
        niceY !== null ? Math.max(Math.abs(niceY.max), Math.abs(niceY.min)) : 0,
      );
      const yAxisFmt = makeValueAxisFormatter(axisMax, primaryColMeta, locale);

      const forceAllCats = !isTimeX && xLabels.length > 0 && xLabels.length <= 7;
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
            : { barMaxWidth: 28 }),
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
          data: rows.map((r) => {
            const raw = r[ys.column];
            if (raw === null || raw === undefined || raw === "") return null;
            const val = Number(raw);
            if (!Number.isFinite(val)) return null;
            if (highlightCol !== undefined && idx === 0 && r[highlightCol]) {
              return {
                value: val,
                ...(isLineOrArea ? { symbol: "circle", symbolSize: 8 } : {}),
                itemStyle: isLineOrArea
                  ? { color: hlColor, borderColor: surfaceBg, borderWidth: 1.5 }
                  : { color: hlColor },
              };
            }
            return val;
          }),
        };
      });

      // Per-row varying column-based reference band.
      const bandSeries: Record<string, unknown>[] = [];
      if (resolvedBand.kind === "varying") {
        const bandEndLabel =
          resolvedBand.label !== ""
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
            const first = list.find(
              (it) =>
                typeof it === "object" &&
                it !== null &&
                typeof (it as { seriesName?: unknown }).seriesName === "string" &&
                !(it as { seriesName: string }).seriesName.startsWith("__ss_band_"),
            ) as { dataIndex?: number } | undefined;
            const idx = first?.dataIndex;
            if (idx === undefined) return "";
            const row = rows[idx];
            if (row === undefined) return "";
            const header = formatValue(row[block.x], xMeta, {
              compact: false,
              locale,
              includeYear,
            });
            const lines: string[] = [escapeRichText(header)];
            for (const ys of ySpecs) {
              const valText = formatValue(row[ys.column], colMap.get(ys.column), {
                compact: false,
                locale,
              });
              lines.push(escapeRichText(`${ys.label}${sep}${valText}`));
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
        xAxis: {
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
        series: [...bandSeries, ...dataSeries],
      };
    }

    chart.setOption(option, true);
  }, [block, rows, colMap, isNarrow, mode, locale]);

  const minHeight = isNarrow && block.y.length > 1 ? 255 : 228;
  return <div ref={ref} className="ss-chart-box" style={{ minHeight }} />;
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
  readonly colMap: ReadonlyMap<string, ArtifactColumn>;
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
  return (
    <CartesianChartBox block={block} rows={rows} colMap={colMap} mode={mode} locale={locale} />
  );
}
