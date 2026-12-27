// Lazy-loaded ECharts 6 Canvas chart blocks: `bar`, `stacked_bar`, `line`, `area`, `scatter`, `donut`.
// Strictly honors CSP (`style-src 'self'`, Canvas + richText tooltips, zero HTML tooltip strings)
// and escapes `{`, `}`, `|` before any user/data string reaches ECharts richText.

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  formatValue,
  getStrings,
  labelText,
  type ShownColumn,
  type ViewerLocale,
} from "../i18n.ts";
import {
  bandColors,
  type ChartBlockType,
  cartesianOption,
  isDateless,
  normalizeYSpec,
  plotted,
} from "./cartesian-option.ts";
import {
  buildEChartsTheme,
  echarts,
  escapeRichText,
  initChart,
  otherColor,
  paletteColor,
  resolveBand,
  type ThemeMode,
} from "./echarts-setup.ts";
import type { QueryRow } from "./outcome.ts";
import { NARROWEST_BAR, type TimedRows } from "./time-axis.ts";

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
  const resolved = resolveBand(block.band, plot.rows);
  const bandName = resolved.kind === "none" ? "" : resolved.label.trim();
  const band = bandColors(mode);
  const minHeight = isNarrow && block.y.length > 1 ? 255 : 228;
  const notes = [
    ...(plot.time !== undefined && plot.time.undated > 0
      ? [s.chartUndatedRows(plot.time.undated)]
      : []),
    ...(even !== undefined ? [s.chartEvenBars(even)] : []),
  ];
  return (
    <>
      {/* The band's name is above the chart, where no value can be under it. Not in the chart's own
          legend, which makes no room for a long name and lets a click turn an entry off. */}
      {bandName !== "" && (
        <div className={`ss-chart-band ${isNarrow ? "is-narrow" : ""}`}>
          <span
            className="ss-chart-band-key"
            style={{ background: band.fill, borderColor: band.stroke }}
          />
          <span>{bandName}</span>
        </div>
      )}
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
