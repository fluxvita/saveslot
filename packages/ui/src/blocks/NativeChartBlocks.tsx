// Crisp native editorial chart blocks (`hbar` and `funnel`).
// Contains ZERO ECharts imports so pages without Cartesian/Donut charts stay lightweight.

import type { Block } from "@fluxvita/saveslot-artifact";
import type { ArtifactColumn } from "@fluxvita/saveslot-contract";
import { useMemo } from "react";
import { formatValue, getStrings, labelText, type ViewerLocale } from "../i18n.ts";
import {
  type ArtifactStyle,
  highlightColor,
  otherColor,
  rankedBarColor,
  type ThemeMode,
} from "./chart-theme.ts";
import { type CellValue, type QueryRow, rowKey } from "./StateParts.tsx";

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

interface HbarEntry {
  readonly key: string;
  readonly label: string;
  readonly rawValue: CellValue;
  readonly numValue: number | null;
  readonly highlighted: boolean;
  readonly isOther: boolean;
}

export function HbarBlockView({
  block,
  rows,
  colMap,
  mode,
  artifactStyle = "default",
  locale,
}: {
  readonly block: ChartBlockType;
  readonly rows: readonly QueryRow[];
  readonly colMap: ReadonlyMap<string, ArtifactColumn>;
  readonly mode: ThemeMode;
  readonly artifactStyle?: ArtifactStyle;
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

  const entries = useMemo(() => {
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

    const seen = new Map<string, number>();
    const makeKey = (label: string, suffix: string) => {
      const base = `${label}:${suffix}`;
      const n = (seen.get(base) ?? 0) + 1;
      seen.set(base, n);
      return `${base}:${n}`;
    };

    const capped: HbarEntry[] = withNum.slice(0, 6).map((item) => {
      const label = labelText(item.row[block.x], xMeta, s.untitled, locale);
      return {
        key: makeKey(label, "row"),
        label,
        rawValue: item.rawValue,
        numValue: item.numValue,
        highlighted: highlightCol !== undefined && Boolean(item.row[highlightCol]),
        isOther: false,
      };
    });

    if (withNum.length > 6) {
      const rest = withNum.slice(6);
      const numericRest = rest.map((item) => item.numValue).filter((n): n is number => n !== null);
      const otherNum = numericRest.length > 0 ? numericRest.reduce((sum, n) => sum + n, 0) : null;
      const label = s.otherN(rest.length);
      capped.push({
        key: makeKey(label, "other"),
        label,
        rawValue: otherNum,
        numValue: otherNum,
        highlighted: false,
        isOther: true,
      });
    }
    return capped;
  }, [rows, block.x, xMeta, yKey, highlightCol, s, locale]);

  const maxVal = Math.max(
    0,
    ...entries.map((e) => (e.numValue !== null && e.numValue > 0 ? e.numValue : 0)),
  );
  const hlColor = highlightColor(mode, artifactStyle);
  const mutedOther = otherColor(mode, artifactStyle);

  return (
    <div className="ss-hbar-list">
      {entries.map((entry, idx) => {
        // Clamp ONLY the visual bar width; format the original value (keeping negatives and null).
        const pct =
          entry.numValue !== null && entry.numValue > 0 && maxVal > 0
            ? Math.max(3, Math.min(100, Math.round((entry.numValue / maxVal) * 100)))
            : 0;
        const fillColor = entry.highlighted
          ? hlColor
          : entry.isOther
            ? mutedOther
            : rankedBarColor(mode, idx, artifactStyle);
        const isNull = entry.rawValue === null || entry.rawValue === undefined;
        const valText = formatValue(entry.rawValue, valMeta, { compact: false, locale });
        return (
          <div key={entry.key} className="ss-hbar-row" title={`${entry.label}${sep}${valText}`}>
            <div className="ss-hbar-meta">
              <span className="ss-hbar-name">{entry.label}</span>
              <span
                className={`ss-hbar-val num ${entry.highlighted ? "is-highlight" : ""} ${entry.isOther ? "is-other" : ""} ${isNull ? "td-null" : ""}`}
              >
                {valText}
              </span>
            </div>
            <div className="ss-hbar-track">
              {pct > 0 && (
                <div className="ss-hbar-fill" style={{ width: `${pct}%`, background: fillColor }} />
              )}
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
  artifactStyle = "default",
  locale,
}: {
  readonly block: FunnelBlockType;
  readonly rows: readonly QueryRow[];
  readonly colMap: ReadonlyMap<string, ArtifactColumn>;
  readonly mode: ThemeMode;
  readonly artifactStyle?: ArtifactStyle;
  readonly locale: ViewerLocale;
}) {
  const valMeta = colMap.get(block.value_column);
  const stageMeta = colMap.get(block.stage_column);
  const nums = rows.map((r) => toFiniteOrNull(r[block.value_column]));
  const maxVal = Math.max(1, ...nums.filter((n): n is number => n !== null && n > 0));
  const sep = locale === "en" ? ": " : "：";
  const lastPosIdx = nums.reduce<number>((acc, n, idx) => (n !== null && n > 0 ? idx : acc), -1);

  return (
    <div className="ss-funnel">
      {rows.map((r, i) => {
        const name = labelText(r[block.stage_column], stageMeta, "", locale);
        const rawVal = r[block.value_column] ?? null;
        const realVal = toFiniteOrNull(rawVal);
        const isNonPos = realVal === null || realVal <= 0;
        const valText = formatValue(rawVal, valMeta, { compact: false, locale });

        if (isNonPos) {
          return (
            <div key={rowKey(r)} className="ss-funnel-row" title={`${name}${sep}${valText}`}>
              <span className="ss-funnel-lbl" title={name}>
                {name}
              </span>
              <div className="ss-funnel-track is-empty" />
              <span className={`ss-funnel-val num ${rawVal === null ? "td-null" : ""}`}>
                {valText}
              </span>
            </div>
          );
        }

        const pct = Math.max(6, Math.min(100, Math.round((realVal / maxVal) * 100)));
        const isTerminal = rows.length > 1 && i === lastPosIdx;
        const color = isTerminal
          ? highlightColor(mode, artifactStyle)
          : rankedBarColor(mode, i, artifactStyle);

        return (
          <div key={rowKey(r)} className="ss-funnel-row" title={`${name}${sep}${valText}`}>
            <span className="ss-funnel-lbl" title={name}>
              {name}
            </span>
            <div className="ss-funnel-track">
              <div className="ss-funnel-fill" style={{ width: `${pct}%`, background: color }} />
            </div>
            <span className={`ss-funnel-val num ${isTerminal ? "is-terminal" : ""}`}>
              {valText}
            </span>
          </div>
        );
      })}
    </div>
  );
}
