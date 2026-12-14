// Chart & Funnel block views:
// - `bar`, `stacked_bar`, `line`, `area`, `scatter`, `donut` powered by tree-shaken ECharts 6 Canvas + richText tooltips
// - `hbar` & `funnel` rendered as crisp native editorial rows (zero label clipping at 390px)
// Strictly honors CSP (`style-src 'self'`, CSSOM styles only, no HTML tooltip strings).

import type { Block } from "@fluxvita/saveslot-artifact";
import type { ArtifactColumn } from "@fluxvita/saveslot-contract";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { formatValue, getStrings, makeAxisFormatter, type ViewerLocale } from "../i18n.ts";
import {
  buildEChartsTheme,
  computeNiceYAxis,
  echarts,
  highlightColor,
  makeAreaGradient,
  otherColor,
  paletteColor,
  rankedBarColor,
  surfaceBgColor,
  type ThemeMode,
} from "./echarts-setup.ts";
import { type QueryRow, rowKey } from "./StateParts.tsx";

type ChartBlockType = Extract<Block, { type: "chart" }>;
type FunnelBlockType = Extract<Block, { type: "funnel" }>;
type ChartYItem = ChartBlockType["y"][number];

function normalizeYSpec(y: ChartYItem): { column: string; label: string } {
  return typeof y === "string"
    ? { column: y, label: y }
    : { column: y.column, label: y.label || y.column };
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
    const sorted = [...rows]
      .map((r) => ({
        name: String(r[block.x] ?? s.untitled),
        value: Math.max(0, Number(r[ySpec.column] ?? 0)),
      }))
      .filter((x) => Number.isFinite(x.value))
      .sort((a, b) => b.value - a.value);

    const top = sorted.slice(0, 6).map((x, idx) => ({
      ...x,
      key: `${x.name}:${idx}`,
      color: paletteColor(mode, idx),
    }));
    if (sorted.length > 6) {
      top.push({
        key: "__other__",
        name: s.otherN(sorted.length - 6),
        value: sorted.slice(6).reduce((sum, x) => sum + x.value, 0),
        color: otherColor(mode),
      });
    }
    return { items: top, total: top.reduce((sum, x) => sum + x.value, 0) };
  }, [rows, block.x, ySpec.column, mode, s]);

  useLayoutEffect(() => {
    if (truncated) return;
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
  }, [mode, truncated]);

  useLayoutEffect(() => {
    if (truncated) return;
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
            return `${p.name ?? ""}${sep}${formatValue(numVal, valMeta, { compact: false, locale })} (${pct}%)`;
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

interface HbarEntry {
  readonly key: string;
  readonly label: string;
  readonly value: number;
  readonly highlighted: boolean;
  readonly isOther: boolean;
}

function HbarBlockView({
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
  const s = getStrings(locale);
  const firstY = block.y[0];
  const ySpec = firstY !== undefined ? normalizeYSpec(firstY) : { column: "", label: "" };
  const yKey = ySpec.column;
  const valMeta = colMap.get(yKey);
  const highlightCol = block.highlight_column;
  const sep = locale === "en" ? ": " : "：";

  const entries = useMemo(() => {
    const sorted = [...rows].sort((a, b) => Number(b[yKey] ?? 0) - Number(a[yKey] ?? 0));
    const seen = new Map<string, number>();
    const makeKey = (label: string, suffix: string) => {
      const base = `${label}:${suffix}`;
      const n = (seen.get(base) ?? 0) + 1;
      seen.set(base, n);
      return `${base}:${n}`;
    };
    const capped: HbarEntry[] = sorted.slice(0, 6).map((r) => {
      const label = String(r[block.x] ?? s.untitled);
      return {
        key: makeKey(label, "row"),
        label,
        value: Math.max(0, Number(r[yKey] ?? 0)),
        highlighted: highlightCol !== undefined && Boolean(r[highlightCol]),
        isOther: false,
      };
    });
    if (sorted.length > 6) {
      const label = s.otherN(sorted.length - 6);
      capped.push({
        key: makeKey(label, "other"),
        label,
        value: sorted.slice(6).reduce((sum, r) => sum + Math.max(0, Number(r[yKey] ?? 0)), 0),
        highlighted: false,
        isOther: true,
      });
    }
    return capped;
  }, [rows, block.x, yKey, highlightCol, s]);

  const maxVal = Math.max(1, ...entries.map((e) => (Number.isFinite(e.value) ? e.value : 0)));
  const hlColor = highlightColor(mode);
  const mutedOther = otherColor(mode);

  return (
    <div className="ss-hbar-list">
      {entries.map((entry, idx) => {
        const pct = Math.max(3, Math.min(100, Math.round((entry.value / maxVal) * 100)));
        const fillColor = entry.highlighted
          ? hlColor
          : entry.isOther
            ? mutedOther
            : rankedBarColor(mode, idx);
        const valText = formatValue(entry.value, valMeta, { compact: false, locale });
        return (
          <div key={entry.key} className="ss-hbar-row" title={`${entry.label}${sep}${valText}`}>
            <div className="ss-hbar-meta">
              <span className="ss-hbar-name">{entry.label}</span>
              <span
                className={`ss-hbar-val num ${entry.highlighted ? "is-highlight" : ""} ${entry.isOther ? "is-other" : ""}`}
              >
                {valText}
              </span>
            </div>
            <div className="ss-hbar-track">
              <div className="ss-hbar-fill" style={{ width: `${pct}%`, background: fillColor }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function FunnelBlockView({
  block,
  rows,
  colMap,
  mode,
  locale,
}: {
  readonly block: FunnelBlockType;
  readonly rows: readonly QueryRow[];
  readonly colMap: ReadonlyMap<string, ArtifactColumn>;
  readonly mode: ThemeMode;
  readonly locale: ViewerLocale;
}) {
  const valMeta = colMap.get(block.value_column);
  const nums = rows.map((r) => Number(r[block.value_column] ?? 0));
  const maxVal = Math.max(1, ...nums.filter((n) => Number.isFinite(n) && n > 0));
  const sep = locale === "en" ? ": " : "：";

  return (
    <div className="ss-funnel">
      {rows.map((r, i) => {
        const name = String(r[block.stage_column] ?? "");
        const realVal = Number(r[block.value_column] ?? 0);
        const isZero = !Number.isFinite(realVal) || realVal <= 0;
        const valText = formatValue(realVal, valMeta, { compact: false, locale });

        if (isZero) {
          return (
            <div key={rowKey(r)} className="ss-funnel-zero-wrap" title={`${name}${sep}${valText}`}>
              <span className="ss-funnel-zero-bar" />
              <span className="ss-funnel-zero-lbl num">
                {name} · {valText}
              </span>
              <span className="ss-funnel-zero-bar" />
            </div>
          );
        }

        const pct = Math.max(28, Math.round((realVal / maxVal) * 100));
        const color = paletteColor(mode, i);
        return (
          <div key={rowKey(r)} className="ss-funnel-row" title={`${name}${sep}${valText}`}>
            <div className="ss-funnel-bar num" style={{ width: `${pct}%`, background: color }}>
              <span>{name}</span>
              <span className="ss-funnel-val">{valText}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function ChartBlockView({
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

  if (block.kind === "hbar") {
    return <HbarBlockView block={block} rows={rows} colMap={colMap} mode={mode} locale={locale} />;
  }

  return (
    <CartesianChartBox block={block} rows={rows} colMap={colMap} mode={mode} locale={locale} />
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
    const primaryUnit = primaryCol !== "" ? (colMap.get(primaryCol)?.unit ?? "") : "";
    const highlightCol = block.highlight_column;

    let option: Record<string, unknown> = {};

    if (kind === "scatter") {
      const maxY = Math.max(
        0,
        ...rows.map((r) => Math.abs(Number(r[primaryCol] ?? 0))).filter((n) => Number.isFinite(n)),
      );
      option = {
        animation: false,
        tooltip: { trigger: "item", renderMode: "richText" },
        xAxis: { type: "value", scale: true, name: colMap.get(block.x)?.unit ?? "" },
        yAxis: {
          type: "value",
          scale: true,
          name: primaryUnit,
          axisLabel: { formatter: makeAxisFormatter(maxY, locale) },
        },
        series: [
          {
            type: "scatter",
            symbolSize: 8,
            data: rows
              .filter((r) => r[block.x] !== null && r[primaryCol] !== null)
              .map((r) => ({
                value: [Number(r[block.x]), Number(r[primaryCol])],
                ...(highlightCol !== undefined && r[highlightCol]
                  ? { itemStyle: { color: hlColor } }
                  : {}),
              })),
          },
        ],
      };
    } else {
      const isLineOrArea = kind === "line" || kind === "area";
      const xLabels = rows.map((r) => {
        const raw = r[block.x];
        if (typeof raw === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw.slice(5);
        return String(raw ?? "");
      });

      const bandFrom =
        block.band?.from_value !== undefined
          ? Number(block.band.from_value)
          : block.band?.from_column !== undefined && rows[0]?.[block.band.from_column] != null
            ? Number(rows[0][block.band.from_column])
            : undefined;
      const bandTo =
        block.band?.to_value !== undefined
          ? Number(block.band.to_value)
          : block.band?.to_column !== undefined && rows[0]?.[block.band.to_column] != null
            ? Number(rows[0][block.band.to_column])
            : undefined;

      const allNums: number[] = [];
      let maxStackedOrSingle = 0;
      for (const r of rows) {
        let stackSum = 0;
        for (const ys of ySpecs) {
          const v = r[ys.column];
          if (v !== null && v !== undefined && !Number.isNaN(Number(v))) {
            const num = Number(v);
            allNums.push(num);
            if (kind === "stacked_bar") stackSum += Math.max(0, num);
            else maxStackedOrSingle = Math.max(maxStackedOrSingle, Math.abs(num));
          }
        }
        if (kind === "stacked_bar") maxStackedOrSingle = Math.max(maxStackedOrSingle, stackSum);
      }

      let niceY: { min: number; max: number; interval: number } | null = null;
      if (isLineOrArea) {
        const rangeNums = [...allNums];
        if (bandFrom !== undefined && !Number.isNaN(bandFrom)) rangeNums.push(bandFrom);
        if (bandTo !== undefined && !Number.isNaN(bandTo)) rangeNums.push(bandTo);
        if (rangeNums.length > 0) {
          niceY = computeNiceYAxis(Math.min(...rangeNums), Math.max(...rangeNums));
        }
      }

      const axisMax = Math.max(
        maxStackedOrSingle,
        niceY !== null ? Math.max(Math.abs(niceY.max), Math.abs(niceY.min)) : 0,
      );
      const axisFormatter = makeAxisFormatter(axisMax, locale);

      const markArea =
        bandFrom !== undefined &&
        bandTo !== undefined &&
        !Number.isNaN(bandFrom) &&
        !Number.isNaN(bandTo)
          ? {
              silent: true,
              itemStyle: {
                color: mode === "dark" ? "rgba(111,183,157,0.12)" : "rgba(82,139,119,0.10)",
              },
              label: {
                show: Boolean(block.band?.label),
                position: "insideTopRight",
                fontSize: 10.5,
              },
              data: [[{ yAxis: bandFrom, name: block.band?.label ?? "" }, { yAxis: bandTo }]],
            }
          : undefined;

      const hasLegend = ySpecs.length > 1;
      const isDateSeries =
        xLabels.length > 0 &&
        xLabels.every((lbl) => /^\d{2}-\d{2}/.test(lbl) || /^\d{4}-\d{2}/.test(lbl));
      const forceAllCats = !isDateSeries && xLabels.length > 0 && xLabels.length <= 7;
      const showDots = isLineOrArea && rows.length <= 60;

      option = {
        animation: false,
        tooltip: { trigger: "axis", renderMode: "richText" },
        legend: hasLegend
          ? narrow
            ? { show: true, type: "plain", top: 0, left: 0, itemGap: 10 }
            : { show: true, type: "plain", top: 0, right: 0 }
          : { show: false },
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
                  narrow && v.length > 3 ? `${v.slice(0, 3)}\n${v.slice(3)}` : v,
              }
            : { hideOverlap: true, margin: 10 },
        },
        yAxis: {
          type: "value",
          scale: false,
          ...(niceY !== null
            ? { min: niceY.min, max: niceY.max, interval: niceY.interval }
            : { splitNumber: 4 }),
          name: primaryUnit,
          nameTextStyle: { align: "left", padding: [0, 0, 6, 0] },
          axisLabel: { formatter: axisFormatter },
        },
        series: ySpecs.map((ys, idx) => {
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
            ...(kind === "area" || (kind === "line" && ySpecs.length === 1)
              ? { areaStyle: { color: makeAreaGradient(seriesColor, mode) } }
              : {}),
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
            ...(idx === 0 && markArea !== undefined ? { markArea } : {}),
            data: rows.map((r) => {
              const raw = r[ys.column];
              if (raw === null || raw === undefined) return null;
              const val = Number(raw);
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
        }),
      };
    }

    chart.setOption(option, true);
  }, [block, rows, colMap, isNarrow, mode, locale]);

  const minHeight = isNarrow && block.y.length > 1 ? 255 : 228;
  return <div ref={ref} className="ss-chart-box" style={{ minHeight }} />;
}
