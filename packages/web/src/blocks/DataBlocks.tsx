// Native React/CSS data block views: table, cards, list, timeline, goals, calendar, board, spans.
// Every user string renders as plain React text; responsive down to 390px with zero overflow.

import type { Block } from "@fluxvita/saveslot-artifact";
import type { ArtifactColumn } from "@fluxvita/saveslot-contract";
import { type CSSProperties, useLayoutEffect, useRef, useState } from "react";
import { formatValue, getStrings, type ViewerLocale } from "../i18n.ts";
import { paletteColor, type ThemeMode } from "./echarts-setup.ts";
import { type QueryRow, rowKey } from "./StateParts.tsx";

type TableBlock = Extract<Block, { type: "table" }>;
type CardsBlock = Extract<Block, { type: "cards" }>;
type ListBlock = Extract<Block, { type: "list" }>;
type TimelineBlock = Extract<Block, { type: "timeline" }>;
type GoalsBlock = Extract<Block, { type: "goals" }>;
type CalendarBlock = Extract<Block, { type: "calendar" }>;
type BoardBlock = Extract<Block, { type: "board" }>;
type SpansBlock = Extract<Block, { type: "spans" }>;

function estimateTextWidthPx(text: string, fontPx = 10.5): number {
  let units = 0;
  for (const ch of text) {
    units += /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/.test(ch) ? 1.05 : 0.6;
  }
  return units * fontPx;
}

export function TableBlockView({
  block,
  rows,
  colMap,
  truncated,
  locale,
}: {
  readonly block: TableBlock;
  readonly rows: readonly QueryRow[];
  readonly colMap: ReadonlyMap<string, ArtifactColumn>;
  readonly truncated: boolean;
  readonly locale: ViewerLocale;
}) {
  const s = getStrings(locale);
  const [expanded, setExpanded] = useState(false);
  const capped = rows.slice(0, 50);
  const defaultLimit = 10;
  const visibleRows = expanded ? capped : capped.slice(0, defaultLimit);
  const hiddenCount = Math.max(0, capped.length - visibleRows.length);

  const barCol = block.bar_column;
  const hasBarCol = barCol !== undefined;
  const maxBarVal =
    barCol !== undefined
      ? Math.max(
          0,
          ...capped.map((r) => {
            const v = Number(r[barCol]);
            return Number.isFinite(v) && v > 0 ? v : 0;
          }),
        )
      : 0;

  const isWide = block.columns.length > 3;

  return (
    <>
      <div className={`ss-tbl-outer ${isWide ? "has-scroll-hint" : ""}`}>
        <div className="ss-tbl-wrap">
          <table className={`ss-tbl ${isWide ? "is-wide" : ""}`}>
            <thead>
              <tr>
                {block.columns.map((c, ci) => {
                  const meta = colMap.get(c.column);
                  const isNum =
                    meta !== undefined &&
                    (meta.type === "integer" ||
                      meta.type === "decimal" ||
                      meta.type === "quantity");
                  return (
                    <th
                      key={`${c.column}:${c.label}`}
                      className={`${ci === 0 ? "sticky-col" : ""} ${ci === 0 && hasBarCol ? "ss-bar-col" : ""} ${isNum ? "r" : ""}`}
                    >
                      {c.label}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((row) => {
                const barRaw = barCol !== undefined ? row[barCol] : null;
                const barNum =
                  barRaw !== null && barRaw !== undefined ? Number(barRaw) : Number.NaN;
                const rawBarPct =
                  barCol !== undefined && maxBarVal > 0 && Number.isFinite(barNum) && barNum > 0
                    ? (barNum / maxBarVal) * 100
                    : 0;
                const barPct =
                  rawBarPct >= 2 ? Math.min(100, Math.max(4, Math.round(rawBarPct))) : 0;

                return (
                  <tr key={rowKey(row)}>
                    {block.columns.map((c, ci) => {
                      const meta = colMap.get(c.column);
                      const isNum =
                        meta !== undefined &&
                        (meta.type === "integer" ||
                          meta.type === "decimal" ||
                          meta.type === "quantity");
                      const raw = row[c.column];
                      const text = formatValue(raw, meta, { compact: false, locale });
                      const rawTone = c.tone_column !== undefined ? row[c.tone_column] : null;
                      const tone =
                        rawTone === "good" || rawTone === "warn" || rawTone === "bad"
                          ? rawTone
                          : "";
                      const isEnum = meta?.type === "enum";
                      const isBarCol = ci === 0 && hasBarCol;
                      return (
                        <td
                          key={`${c.column}:${c.label}`}
                          className={`${ci === 0 ? "sticky-col td-main" : ""} ${isNum ? "r num" : ""} ${raw === null || raw === undefined ? "td-null" : ""} ${!isEnum && tone !== "" ? `td-${tone}` : ""} ${isBarCol ? "ss-bar-col" : ""} ${isBarCol && barPct > 0 ? "ss-bar-cell" : ""}`}
                          title={text}
                        >
                          {isBarCol && barPct > 0 && (
                            <span className="ss-bar-bg" style={{ width: `${barPct}%` }} />
                          )}
                          {isEnum ? (
                            <span className={`ss-pill ${tone !== "" ? `is-${tone}` : ""}`}>
                              {text}
                            </span>
                          ) : (
                            <span className="ss-trunc">{text}</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div className="ss-tbl-foot">
        <span className="ss-note-foot ss-note-foot-flush">
          {truncated || rows.length > 50
            ? s.showingFirstTruncated(capped.length)
            : s.totalItems(rows.length)}
          {isWide && (
            <span className="ss-mobile-hint">{s.swipeColsHint(block.columns.length)}</span>
          )}
        </span>
        {capped.length > defaultLimit && (
          <button type="button" className="ss-fold-btn" onClick={() => setExpanded((e) => !e)}>
            {expanded ? s.collapseRows(defaultLimit) : s.expandRows(hiddenCount)}
          </button>
        )}
      </div>
    </>
  );
}

export function CardsBlockView({
  block,
  rows,
  colMap,
  locale,
}: {
  readonly block: CardsBlock;
  readonly rows: readonly QueryRow[];
  readonly colMap: ReadonlyMap<string, ArtifactColumn>;
  readonly locale: ViewerLocale;
}) {
  const s = getStrings(locale);
  const [expanded, setExpanded] = useState(false);
  const defaultLimit = 12;
  const visible = expanded ? rows : rows.slice(0, defaultLimit);
  const hiddenCount = Math.max(0, rows.length - visible.length);

  return (
    <>
      <div className="ss-cards-grid">
        {visible.map((row) => (
          <div key={rowKey(row)} className="ss-item-card">
            <div className="ss-item-card-title">
              {formatValue(row[block.title_column], colMap.get(block.title_column), { locale })}
            </div>
            {block.subtitle_column !== undefined && (
              <div className="ss-note-foot">
                {formatValue(row[block.subtitle_column], colMap.get(block.subtitle_column), {
                  locale,
                })}
              </div>
            )}
            {block.fields !== undefined && block.fields.length > 0 && (
              <div className="ss-item-fields">
                {block.fields.slice(0, 4).map((f) => (
                  <div key={f.column} className="ss-item-field">
                    <span className="ss-item-field-lbl">{f.label}</span>
                    <strong className="num ss-item-field-val">
                      {formatValue(row[f.column], colMap.get(f.column), { compact: false, locale })}
                    </strong>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
      {rows.length > defaultLimit && (
        <div className="ss-tbl-foot">
          <span className="ss-note-foot ss-note-foot-flush">{s.totalItems(rows.length)}</span>
          <button type="button" className="ss-fold-btn" onClick={() => setExpanded((e) => !e)}>
            {expanded ? s.collapseCards(defaultLimit) : s.expandCards(hiddenCount)}
          </button>
        </div>
      )}
    </>
  );
}

export function ListBlockView({
  block,
  rows,
  colMap,
  locale,
}: {
  readonly block: ListBlock;
  readonly rows: readonly QueryRow[];
  readonly colMap: ReadonlyMap<string, ArtifactColumn>;
  readonly locale: ViewerLocale;
}) {
  return (
    <div className="ss-list">
      {rows.slice(0, 20).map((row) => (
        <div key={rowKey(row)} className="ss-list-row">
          <span className="ss-trunc">
            {formatValue(row[block.column], colMap.get(block.column), { locale })}
          </span>
          {block.secondary_column !== undefined && (
            <span className="ss-list-sec num">
              {formatValue(row[block.secondary_column], colMap.get(block.secondary_column), {
                locale,
              })}
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

export function TimelineBlockView({
  block,
  rows,
  colMap,
  truncated,
  isFullWidth,
  locale,
}: {
  readonly block: TimelineBlock;
  readonly rows: readonly QueryRow[];
  readonly colMap: ReadonlyMap<string, ArtifactColumn>;
  readonly truncated: boolean;
  readonly isFullWidth: boolean;
  readonly locale: ViewerLocale;
}) {
  const s = getStrings(locale);
  const capped = rows.slice(0, 30);
  const grouped = new Map<string, QueryRow[]>();
  for (const r of capped) {
    const day = String(r[block.time_column] ?? s.unknownDate).slice(0, 10);
    const list = grouped.get(day);
    if (list !== undefined) list.push(r);
    else grouped.set(day, [r]);
  }
  const useTwoCol = isFullWidth && capped.length >= 6;
  return (
    <div>
      <div className={useTwoCol ? "ss-tl-two-col" : undefined}>
        {[...grouped.entries()].map(([day, items]) => (
          <div key={day} className="ss-tl-group">
            <div className="ss-tl-day num">
              {s.timelineCount(
                formatValue(day, { name: block.time_column, type: "date" }, { locale }),
                items.length,
              )}
            </div>
            <div className="ss-tl-items">
              {items.map((it) => (
                <div key={rowKey(it)} className="ss-tl-item">
                  <div className="ss-tl-title">
                    {formatValue(it[block.title_column], colMap.get(block.title_column), {
                      locale,
                    })}
                  </div>
                  {block.detail_column !== undefined && (
                    <div className="ss-tl-desc">
                      {formatValue(it[block.detail_column], colMap.get(block.detail_column), {
                        locale,
                      })}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
      {(truncated || rows.length > 30) && (
        <div className="ss-note-foot">{s.showingLatestTimeline(30)}</div>
      )}
    </div>
  );
}

export function GoalsBlockView({
  block,
  rows,
  colMap,
  locale,
}: {
  readonly block: GoalsBlock;
  readonly rows: readonly QueryRow[];
  readonly colMap: ReadonlyMap<string, ArtifactColumn>;
  readonly locale: ViewerLocale;
}) {
  const s = getStrings(locale);
  const curMeta = colMap.get(block.current_column);
  const tgtMeta = colMap.get(block.target_column);

  return (
    <div className="ss-goals">
      {rows.map((r) => {
        const cur = r[block.current_column];
        const rawTgt = Number(r[block.target_column] ?? 1);
        const tgt = Number.isFinite(rawTgt) && rawTgt !== 0 ? rawTgt : 1;
        const isNull = cur === null || cur === undefined;
        const rawPol = block.polarity_column !== undefined ? r[block.polarity_column] : "up_good";
        const polarity =
          rawPol === "up_good" || rawPol === "down_good" || rawPol === "neutral"
            ? rawPol
            : "neutral";
        const pct = isNull ? 0 : Math.round((Number(cur) / tgt) * 100);
        const over = !isNull && pct > 100;
        const isBad = over && polarity === "down_good";
        const isGood =
          !isNull && ((over && polarity === "up_good") || (!over && polarity === "down_good"));
        const isCny = curMeta?.unit === "CNY" || tgtMeta?.unit === "CNY";
        const gapVal = isNull ? 0 : Math.abs(Number(cur) - tgt);
        const statusLabel = isBad
          ? isCny
            ? s.goalOver(pct)
            : s.goalGap(formatValue(Number(gapVal.toFixed(2)), curMeta, { locale }))
          : polarity === "down_good"
            ? isCny
              ? s.goalMetPct(pct)
              : s.goalMet
            : `${pct}%`;
        const statusCls = isBad
          ? "ss-goal-status-bad"
          : isGood
            ? "ss-goal-status-good"
            : "ss-goal-status-flat";

        return (
          <div key={rowKey(r)} className="ss-goal-item">
            <div className="ss-goal-top">
              <span className="ss-goal-name">{String(r[block.label_column] ?? "")}</span>
              {!isNull && <span className={`num ${statusCls}`}>{statusLabel}</span>}
            </div>
            <div className="ss-goal-track">
              <div
                className={`ss-goal-fill ${isBad ? "is-over" : isGood ? "is-mint" : ""}`}
                style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
              />
            </div>
            <div className="ss-goal-sub num">
              {isNull ? (
                <span className="td-null">{s.noRecords}</span>
              ) : (
                <>
                  <strong>{formatValue(cur, curMeta, { locale })}</strong>
                  <span> / {formatValue(tgt, tgtMeta ?? curMeta, { locale })}</span>
                </>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

interface CalendarDayCell {
  readonly key: string;
  readonly dateStr: string;
  readonly lv: string;
  readonly tip: string;
  readonly isPad: boolean;
}

interface CalendarWeek {
  readonly key: string;
  monthLabel: string;
  readonly days: readonly CalendarDayCell[];
}

export function CalendarBlockView({
  block,
  rows,
  colMap,
  locale,
}: {
  readonly block: CalendarBlock;
  readonly rows: readonly QueryRow[];
  readonly colMap: ReadonlyMap<string, ArtifactColumn>;
  readonly locale: ViewerLocale;
}) {
  const s = getStrings(locale);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [wrapWidth, setWrapWidth] = useState(640);

  const valMeta = colMap.get(block.value_column);
  const vals = rows
    .map((r) => Number(r[block.value_column] ?? 0))
    .filter((v) => Number.isFinite(v) && v > 0)
    .sort((a, b) => a - b);
  const allEqualPos = vals.length > 0 && vals[0] === vals[vals.length - 1];
  const q25 = vals[Math.floor(vals.length * 0.25)] ?? 1;
  const q50 = vals[Math.floor(vals.length * 0.5)] ?? 2;
  const q80 = vals[Math.floor(vals.length * 0.8)] ?? 3;

  const byDate = new Map<string, QueryRow>();
  const parsedDates: Date[] = [];
  for (const r of rows) {
    const ds = String(r[block.date_column] ?? "").slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(ds)) {
      byDate.set(ds, r);
      parsedDates.push(new Date(`${ds}T00:00:00`));
    }
  }

  const weeks: CalendarWeek[] = [];
  if (parsedDates.length > 0) {
    parsedDates.sort((a, b) => a.getTime() - b.getTime());
    const last = parsedDates[parsedDates.length - 1];
    const earliest = parsedDates[0];
    if (last !== undefined && earliest !== undefined) {
      const minAllowed = new Date(last);
      minAllowed.setDate(minAllowed.getDate() - 370);
      const first = earliest < minAllowed ? minAllowed : earliest;

      const start = new Date(first);
      const firstDow = (start.getDay() + 6) % 7;
      start.setDate(start.getDate() - firstDow);

      const end = new Date(last);
      const lastDow = (end.getDay() + 6) % 7;
      end.setDate(end.getDate() + (6 - lastDow));

      let prevMonth = -1;
      for (const cur = new Date(start); cur <= end; cur.setDate(cur.getDate() + 7)) {
        const weekKey = cur.toISOString().slice(0, 10);
        const days: CalendarDayCell[] = [];
        let monthLabel = "";
        for (let d = 0; d < 7; d++) {
          const dt = new Date(cur);
          dt.setDate(cur.getDate() + d);
          const y = dt.getFullYear();
          const m = dt.getMonth() + 1;
          const dayNum = dt.getDate();
          const dateStr = `${y}-${String(m).padStart(2, "0")}-${String(dayNum).padStart(2, "0")}`;
          if (dt < first || dt > last) {
            days.push({ key: `pad-${dateStr}`, dateStr, lv: "lv-pad", tip: "", isPad: true });
          } else {
            if (m !== prevMonth && monthLabel === "") {
              monthLabel = s.calMonth(m);
              prevMonth = m;
            }
            const row = byDate.get(dateStr);
            const rawVal = row !== undefined ? row[block.value_column] : null;
            const vNum = rawVal !== null && rawVal !== undefined ? Number(rawVal) : Number.NaN;
            let lv = "lv-miss";
            if (rawVal === 0 || rawVal === "0") lv = "lv-0";
            else if (Number.isFinite(vNum) && vNum > 0) {
              lv = allEqualPos
                ? "lv-3"
                : vNum >= q80
                  ? "lv-4"
                  : vNum >= q50
                    ? "lv-3"
                    : vNum >= q25
                      ? "lv-2"
                      : "lv-1";
            }
            const tip = `${dateStr} · ${formatValue(rawVal, valMeta, { locale })}`;
            days.push({ key: dateStr, dateStr, lv, tip, isPad: false });
          }
        }
        weeks.push({ key: weekKey, monthLabel, days });
      }
      const labelled = weeks.map((w, i) => (w.monthLabel !== "" ? i : -1)).filter((i) => i >= 0);
      labelled.forEach((i, k) => {
        const next = k + 1 < labelled.length ? (labelled[k + 1] ?? weeks.length) : weeks.length;
        const wk = weeks[i];
        if (next - i < 2 && wk !== undefined) wk.monthLabel = "";
      });
    }
  }

  const weekCount = weeks.length;
  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (el === null || weekCount === 0) return;
    const sync = () => {
      if (el.clientWidth > 0) setWrapWidth(Math.round(el.clientWidth));
      el.scrollLeft = el.scrollWidth;
    };
    sync();
    const raf = requestAnimationFrame(sync);
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [weekCount]);

  const nWeeks = Math.max(weeks.length, 1);
  const gapPx = nWeeks > 35 ? 2 : 3;
  const fitCell = Math.floor((wrapWidth - (nWeeks - 1) * gapPx) / nWeeks);
  const cellPx = Math.max(10, Math.min(18, Number.isFinite(fitCell) && fitCell > 0 ? fitCell : 14));
  const colStyle: CSSProperties = {
    gridTemplateColumns: `repeat(${nWeeks}, ${cellPx}px)`,
  };
  const [wMon, wWed, wFri, wSun] = s.calWeekdays;

  return (
    <div
      className="ss-cal-outer"
      style={
        {
          "--ss-cal-cell-h": `${cellPx}px`,
          "--ss-cal-gap": `${gapPx}px`,
        } as CSSProperties
      }
    >
      <div className="ss-cal-legend">
        <span>{s.calLess}</span>
        <span className="ss-cal-swatch lv-0" />
        <span className="ss-cal-swatch lv-1" />
        <span className="ss-cal-swatch lv-2" />
        <span className="ss-cal-swatch lv-3" />
        <span className="ss-cal-swatch lv-4" />
        <span>{s.calMore}</span>
      </div>
      <div className="ss-cal-body">
        <div className="ss-cal-wdays">
          <span className="ss-cal-wday">{wMon}</span>
          <span className="ss-cal-wday" />
          <span className="ss-cal-wday">{wWed}</span>
          <span className="ss-cal-wday" />
          <span className="ss-cal-wday">{wFri}</span>
          <span className="ss-cal-wday" />
          <span className="ss-cal-wday">{wSun}</span>
        </div>
        <div ref={wrapRef} className="ss-cal-cols-wrap">
          <div className="ss-cal-months" style={colStyle}>
            {weeks.map((w) => (
              <span key={w.key} className="ss-cal-month-lbl">
                {w.monthLabel}
              </span>
            ))}
          </div>
          <div className="ss-cal-weeks" style={colStyle}>
            {weeks.map((w) => (
              <div key={w.key} className="ss-cal-week-col">
                {w.days.map((d) =>
                  !d.isPad ? (
                    <div key={d.key} className={`ss-cal-cell ${d.lv}`} title={d.tip} />
                  ) : (
                    <div key={d.key} className="ss-cal-cell lv-pad" />
                  ),
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export function BoardBlockView({
  block,
  rows,
  colMap,
  locale,
}: {
  readonly block: BoardBlock;
  readonly rows: readonly QueryRow[];
  readonly colMap: ReadonlyMap<string, ArtifactColumn>;
  readonly locale: ViewerLocale;
}) {
  const s = getStrings(locale);
  const declared = Array.isArray(block.groups) ? block.groups : [];
  const seen = new Set<string>(declared);
  const groups = [...declared];
  for (const r of rows) {
    const val = String(r[block.group_column] ?? s.ungrouped);
    if (!seen.has(val)) {
      seen.add(val);
      groups.push(val);
    }
  }
  const [activeGroup, setActiveGroup] = useState(groups[0] ?? "");
  const effectiveActive = groups.includes(activeGroup) ? activeGroup : (groups[0] ?? "");

  return (
    <div>
      <div className="ss-board-tabs">
        {groups.map((g) => {
          const cnt = rows.filter((r) => String(r[block.group_column] ?? s.ungrouped) === g).length;
          return (
            <button
              key={g}
              type="button"
              className={effectiveActive === g ? "active" : ""}
              onClick={() => setActiveGroup(g)}
            >
              {g} ({cnt})
            </button>
          );
        })}
      </div>
      <div
        className="ss-board-cols"
        style={
          {
            "--ss-board-cols": Math.max(1, Math.min(groups.length, 5)),
          } as CSSProperties
        }
      >
        {groups.map((g) => {
          const list = rows.filter((r) => String(r[block.group_column] ?? s.ungrouped) === g);
          return (
            <div key={g} className={`ss-board-col ${effectiveActive !== g ? "m-hidden" : ""}`}>
              <div className="ss-board-col-head">
                <span>{g}</span>
                <span className="ss-board-cnt num">{list.length}</span>
              </div>
              {list.length === 0 ? (
                <div className="ss-empty-compact is-centered">{s.noRecords}</div>
              ) : (
                list.slice(0, 3).map((r) => (
                  <div key={rowKey(r)} className="ss-board-card">
                    <div
                      className="ss-board-card-title"
                      title={String(r[block.title_column] ?? "")}
                    >
                      {String(r[block.title_column] ?? "—")}
                    </div>
                    <div className="ss-board-card-meta">
                      <span className="num">
                        {block.value_column !== undefined
                          ? formatValue(r[block.value_column], colMap.get(block.value_column), {
                              locale,
                            })
                          : ""}
                      </span>
                      <span>
                        {block.meta_column !== undefined ? String(r[block.meta_column] ?? "") : ""}
                      </span>
                    </div>
                  </div>
                ))
              )}
              {list.length > 3 && (
                <div className="ss-note-foot ss-board-more">{s.moreItems(list.length - 3)}</div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function SpansBlockView({
  block,
  rows,
  evaluationAt,
  mode,
  locale,
}: {
  readonly block: SpansBlock;
  readonly rows: readonly QueryRow[];
  readonly evaluationAt: string;
  readonly mode: ThemeMode;
  readonly locale: ViewerLocale;
}) {
  const s = getStrings(locale);
  const containerRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(640);
  const [expandedLabel, setExpandedLabel] = useState<string | null>(null);

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (el === null) return;
    if (el.clientWidth > 0) setContainerWidth(Math.round(el.clientWidth));
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w !== undefined && w > 0) setContainerWidth(Math.round(w));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fallbackDate = evaluationAt
    ? evaluationAt.slice(0, 10)
    : new Date().toISOString().slice(0, 10);
  const parseTs = (raw: unknown, fallback?: string): number => {
    const str = raw !== null && raw !== undefined ? String(raw).slice(0, 10) : (fallback ?? "");
    const ts = new Date(`${str}T00:00:00Z`).getTime();
    return Number.isFinite(ts) ? ts : Number.NaN;
  };

  const validTimes: number[] = [];
  for (const r of rows) {
    const st = parseTs(r[block.start_column]);
    const et = parseTs(r[block.end_column], fallbackDate);
    if (Number.isFinite(st)) validTimes.push(st);
    if (Number.isFinite(et)) validTimes.push(et);
  }
  const minT = validTimes.length > 0 ? Math.min(...validTimes) : 0;
  const maxRawT = validTimes.length > 0 ? Math.max(...validTimes) : 1;
  const maxT = maxRawT > minT ? maxRawT : minT + 86_400_000;

  const byLabel = new Map<string, QueryRow[]>();
  const stageColors = new Map<string, string>();
  for (const r of rows) {
    const k = String(r[block.label_column] ?? "");
    const list = byLabel.get(k);
    if (list !== undefined) list.push(r);
    else byLabel.set(k, [r]);
    const stg = String(r[block.stage_column] ?? "");
    if (stg !== "" && !stageColors.has(stg)) {
      stageColors.set(stg, paletteColor(mode, stageColors.size));
    }
  }

  const isNarrow = containerWidth < 460;
  const trackWidth = isNarrow ? containerWidth : Math.max(120, containerWidth - 178);
  const minDateStr = validTimes.length > 0 ? new Date(minT).toISOString().slice(0, 10) : "";
  const maxDateStr = validTimes.length > 0 ? new Date(maxT).toISOString().slice(0, 10) : "";

  return (
    <div ref={containerRef} className={`ss-spans ${isNarrow ? "is-narrow" : ""}`}>
      {stageColors.size > 0 && (
        <div className="ss-spans-legend">
          {[...stageColors.entries()].map(([stage, color]) => (
            <span key={stage} className="ss-spans-legend-item">
              <span className="ss-donut-swatch" style={{ background: color }} />
              <span>{stage}</span>
            </span>
          ))}
        </div>
      )}

      {[...byLabel.entries()].map(([lbl, segs]) => {
        const isOpen = expandedLabel === lbl;
        return (
          <div key={lbl} className="ss-span-group">
            <button
              type="button"
              className={`ss-span-row ${isNarrow ? "is-stacked" : ""}`}
              aria-expanded={isOpen}
              onClick={() => setExpandedLabel((prev) => (prev === lbl ? null : lbl))}
            >
              <span
                className={isNarrow ? "ss-span-lbl-full td-main" : "ss-trunc td-main"}
                title={lbl}
              >
                {lbl}
              </span>
              <div className="ss-span-track">
                {segs.map((seg, si) => {
                  const stageName = String(seg[block.stage_column] ?? "");
                  const sT = parseTs(seg[block.start_column]);
                  const eT = parseTs(seg[block.end_column], fallbackDate);
                  if (!Number.isFinite(sT) || !Number.isFinite(eT)) return null;
                  const left = ((sT - minT) / (maxT - minT)) * 100;
                  const rawW = ((eT - sT) / (maxT - minT)) * 100;
                  const w = Math.max(4, rawW);
                  const segPx = (w / 100) * trackWidth;
                  const neededPx = estimateTextWidthPx(stageName, 10.5) + 12;
                  const showInnerLabel = segPx >= neededPx;
                  const color = stageColors.get(stageName) ?? paletteColor(mode, si);
                  const startStr = String(seg[block.start_column] ?? "");
                  const endRaw = seg[block.end_column];
                  const endStr =
                    endRaw !== null && endRaw !== undefined ? String(endRaw) : s.spansOngoing;
                  return (
                    <div
                      key={rowKey(seg)}
                      className="ss-span-seg"
                      style={{
                        left: `${Math.min(96, Math.max(0, left)).toFixed(1)}%`,
                        width: `${Math.min(100 - left, w).toFixed(1)}%`,
                        background: color,
                      }}
                      title={`${lbl} · ${stageName} (${startStr} ~ ${endStr})`}
                    >
                      {showInnerLabel ? stageName : ""}
                    </div>
                  );
                })}
              </div>
            </button>

            {isOpen && (
              <div className="ss-span-detail">
                <div className="ss-span-detail-title">{lbl}</div>
                <div className="ss-span-detail-list">
                  {segs.map((seg, si) => {
                    const stageName = String(seg[block.stage_column] ?? "");
                    const color = stageColors.get(stageName) ?? paletteColor(mode, si);
                    const sRaw = String(seg[block.start_column] ?? "");
                    const endRaw = seg[block.end_column];
                    const eRaw = endRaw !== null && endRaw !== undefined ? String(endRaw) : null;
                    const sT = parseTs(sRaw);
                    const eT = parseTs(eRaw, fallbackDate);
                    const days =
                      Number.isFinite(sT) && Number.isFinite(eT)
                        ? Math.max(1, Math.round((eT - sT) / 86_400_000) + 1)
                        : 1;
                    const sFmt = formatValue(
                      sRaw.slice(0, 10),
                      { name: "s", type: "date" },
                      { locale },
                    );
                    const eFmt =
                      eRaw !== null
                        ? formatValue(eRaw.slice(0, 10), { name: "e", type: "date" }, { locale })
                        : s.spansOngoing;
                    return (
                      <div key={rowKey(seg)} className="ss-span-detail-item">
                        <span className="ss-span-detail-stage">
                          <span className="ss-donut-swatch" style={{ background: color }} />
                          <span>{stageName}</span>
                        </span>
                        <span className="ss-span-detail-dates num">
                          {sFmt} — {eFmt} · {s.daysDuration(days)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        );
      })}

      {minDateStr !== "" && maxDateStr !== "" && (
        <div className="ss-spans-axis num">
          <span>{formatValue(minDateStr, { name: "min", type: "date" }, { locale })}</span>
          <span>{formatValue(maxDateStr, { name: "max", type: "date" }, { locale })}</span>
        </div>
      )}
    </div>
  );
}
