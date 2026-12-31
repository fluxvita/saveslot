// Crisp native editorial chart blocks (`hbar` and `funnel`).
// Contains ZERO ECharts imports so pages without Cartesian/Donut charts stay lightweight.

import type { Block } from "@fluxvita/saveslot-artifact";
import type { ArtifactColumn } from "@fluxvita/saveslot-contract";
import { useMemo } from "react";
import { formatValue, getStrings, labelText, type ViewerLocale } from "../i18n.ts";
import { Tint, useChangedRanks, useMoving, useRows } from "./ArrivalMarks.tsx";
import { keysOf } from "./arrival.ts";
import { highlightColor, rankedBarColor, type ThemeMode } from "./chart-theme.ts";
import type { CellValue, QueryRow } from "./StateParts.tsx";

type ChartBlockType = Extract<Block, { type: "chart" }>;
type FunnelBlockType = Extract<Block, { type: "funnel" }>;
type ChartYItem = ChartBlockType["y"][number];

function normalizeYSpec(y: ChartYItem): { column: string; label: string } {
  return typeof y === "string"
    ? { column: y, label: y }
    : { column: y.column, label: y.label || y.column };
}

function toFiniteOrNull(raw: CellValue | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "string" && raw.trim() === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/** As many as are drawn; the rest are counted and never added up (02-blocks «Too many categories»). */
const HBAR_MAX = 6;

interface HbarEntry {
  readonly key: string;
  readonly label: string;
  readonly rawValue: CellValue;
  readonly numValue: number | null;
  readonly highlighted: boolean;
}

export function HbarBlockView({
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
  const xMeta = colMap.get(block.x);
  const highlightCol = block.highlight_column;
  const sep = locale === "en" ? ": " : "：";

  const { entries, all } = useMemo(() => {
    const withNum = rows.map((r, index) => ({
      row: r,
      index,
      rawValue: r[yKey] ?? null,
      numValue: toFiniteOrNull(r[yKey]),
    }));
    // Descending by numeric value, NULLS LAST (02-blocks §3 & §7).
    withNum.sort((a, b) => {
      if (a.numValue !== null && b.numValue !== null) {
        if (b.numValue !== a.numValue) return b.numValue - a.numValue;
        return a.index - b.index;
      }
      if (a.numValue !== null) return -1;
      if (b.numValue !== null) return 1;
      return a.index - b.index;
    });

    const nameOf = (r: QueryRow) => labelText(r[block.x], xMeta, s.untitled, locale);
    const keys = keysOf(withNum.map((item) => nameOf(item.row)));
    // All of them, not only those drawn: one that came up among the largest is not new.
    const all = withNum.map((item, i) => [keys[i] ?? "", item.rawValue] as const);
    const largest = withNum.slice(0, HBAR_MAX).map((item, i): HbarEntry => {
      return {
        key: keys[i] ?? "",
        label: nameOf(item.row),
        rawValue: item.rawValue,
        numValue: item.numValue,
        highlighted: highlightCol !== undefined && Boolean(item.row[highlightCol]),
      };
    });
    return { entries: largest, all };
  }, [rows, block.x, xMeta, yKey, highlightCol, s, locale]);

  const maxVal = Math.max(
    0,
    ...entries.map((e) => (e.numValue !== null && e.numValue > 0 ? e.numValue : 0)),
  );
  const hlColor = highlightColor(mode);
  const changed = useChangedRanks(all, HBAR_MAX).items;
  const moving = useMoving();

  return (
    <>
      <div className="ss-hbar-list">
        {entries.map((entry, idx) => {
          // Clamp ONLY the visual bar width; format the original value (keeping negatives and null).
          const pct =
            entry.numValue !== null && entry.numValue > 0 && maxVal > 0
              ? Math.max(3, Math.min(100, Math.round((entry.numValue / maxVal) * 100)))
              : 0;
          const fillColor = entry.highlighted ? hlColor : rankedBarColor(mode, idx);
          const isNull = entry.rawValue === null || entry.rawValue === undefined;
          const valText = formatValue(entry.rawValue, valMeta, { compact: false, locale });
          return (
            <div key={entry.key} className="ss-hbar-row" title={`${entry.label}${sep}${valText}`}>
              <div className="ss-hbar-meta">
                <span className="ss-hbar-name">{entry.label}</span>
                <span
                  className={`ss-hbar-val num ${entry.highlighted ? "is-highlight" : ""} ${isNull ? "td-null" : ""}`}
                >
                  <Tint on={changed.has(entry.key)} />
                  {valText}
                </span>
              </div>
              <div className="ss-hbar-track">
                {pct > 0 && (
                  <div
                    className={`ss-hbar-fill ${moving ? "is-moving" : ""}`}
                    style={{ width: `${pct}%`, background: fillColor }}
                  />
                )}
              </div>
            </div>
          );
        })}
      </div>
      {rows.length > HBAR_MAX && (
        <div className="ss-note-foot">{s.chartLargestBars(HBAR_MAX, rows.length)}</div>
      )}
    </>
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
  const stageMeta = colMap.get(block.stage_column);
  const nums = rows.map((r) => toFiniteOrNull(r[block.value_column]));
  const maxVal = Math.max(1, ...nums.filter((n): n is number => n !== null && n > 0));
  const sep = locale === "en" ? ": " : "：";
  const keyed = useRows(rows);
  const moving = useMoving();
  const lastPosIdx = nums.reduce<number>((acc, n, idx) => (n !== null && n > 0 ? idx : acc), -1);

  return (
    <div className="ss-funnel">
      {keyed.map(({ id, row: r, fresh }, i) => {
        const name = labelText(r[block.stage_column], stageMeta, "", locale);
        const rawVal = r[block.value_column] ?? null;
        const realVal = toFiniteOrNull(rawVal);
        const isNonPos = realVal === null || realVal <= 0;
        const valText = formatValue(rawVal, valMeta, { compact: false, locale });

        if (isNonPos) {
          return (
            <div key={id} className="ss-funnel-row" title={`${name}${sep}${valText}`}>
              <span className="ss-funnel-lbl" title={name}>
                {name}
              </span>
              <div className="ss-funnel-track is-empty" />
              <span className={`ss-funnel-val num ${rawVal === null ? "td-null" : ""}`}>
                <Tint on={fresh} />
                {valText}
              </span>
            </div>
          );
        }

        const pct = Math.max(6, Math.min(100, Math.round((realVal / maxVal) * 100)));
        const isTerminal = rows.length > 1 && i === lastPosIdx;
        const color = isTerminal
          ? mode === "dark"
            ? "#f2b33d"
            : "#d9951a"
          : rankedBarColor(mode, i);

        return (
          <div key={id} className="ss-funnel-row" title={`${name}${sep}${valText}`}>
            <span className="ss-funnel-lbl" title={name}>
              {name}
            </span>
            <div className="ss-funnel-track">
              <div
                className={`ss-funnel-fill ${moving ? "is-moving" : ""}`}
                style={{ width: `${pct}%`, background: color }}
              />
            </div>
            <span className={`ss-funnel-val num ${isTerminal ? "is-terminal" : ""}`}>
              <Tint on={fresh} />
              {valText}
            </span>
          </div>
        );
      })}
    </div>
  );
}
