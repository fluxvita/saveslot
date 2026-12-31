// Native React/CSS data block views: table, cards, list, timeline, goals, calendar, board, spans.
// Every user string renders as plain React text; responsive down to 390px with zero overflow.

import type { Block } from "@fluxvita/saveslot-artifact";
import {
  type CSSProperties,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  formatDifference,
  formatFullDate,
  formatValue,
  getStrings,
  hasCrossYearDates,
  hoverText,
  instantHover,
  knownTimeZone,
  labelText,
  type ShownColumn,
  toLocalDateKey,
  type ViewerLocale,
} from "../i18n.ts";
import {
  ArrivedText,
  Tint,
  useChangedKeys,
  useMoving,
  useRows,
  ValueTint,
} from "./ArrivalMarks.tsx";
import { type ArrivingRow, RowMark, useArrivingRows, WaitingRows } from "./ArrivingRows.tsx";
import { paletteColor, type ThemeMode } from "./chart-theme.ts";
import { type GoalProgress, goalKind, goalProgress } from "./goal-progress.ts";
import { useOpened } from "./opened.ts";
import { type QueryRow, rowKey, sortTimelineRows } from "./StateParts.tsx";
import {
  brokenLabelWidth,
  type ColumnSize,
  labelWidth,
  PHONE,
  phoneWidths,
} from "./table-widths.ts";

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

/** Text, which may take two lines on a phone; a number, a date and the like may not. */
const wraps = (c: ShownColumn | undefined) =>
  c === undefined || c.type === "text" || c.type === "enum" || c.type === "unknown";

/** The widths of the lines `el`'s text is laid out on. */
function lineWidths(el: Element): number[] {
  const range = document.createRange();
  range.selectNodeContents(el);
  const lines = new Map<number, { left: number; right: number }>();
  for (const { top, left, right } of range.getClientRects()) {
    const line = lines.get(Math.round(top));
    lines.set(Math.round(top), {
      left: Math.min(left, line?.left ?? left),
      right: Math.max(right, line?.right ?? right),
    });
  }
  return [...lines.values()].map((l) => l.right - l.left);
}

/** What each label asks for, with it broken as the browser breaks it. */
function labelWidths(table: HTMLTableElement): Map<Element, number> {
  const labels = [...table.querySelectorAll<HTMLElement>("th > .ss-trunc")];
  const whole = labels.map((l) => l.getBoundingClientRect().width);
  // All are written before any is read, so that the page is laid out once.
  for (const [i, l] of labels.entries()) l.style.width = `${labelWidth(whole[i] as number)}px`;
  table.classList.add("is-breaking");
  const widths = new Map(
    labels.map((l, i) => [l, brokenLabelWidth(whole[i] as number, lineWidths(l))]),
  );
  table.classList.remove("is-breaking");
  for (const l of labels) l.style.width = "";
  return widths;
}

/** The width of each column, its label on two lines and on one. */
function columnSizes(table: HTMLTableElement, wrapping: readonly boolean[]): ColumnSize[] {
  table.classList.add("is-measured");
  const labels = labelWidths(table);
  const sizes = wrapping.map((w) => ({ width: 0, whole: 0, wraps: w }));
  for (const row of table.rows)
    for (const [i, cell] of [...row.cells].entries()) {
      const held = cell.lastElementChild;
      const content = held?.getBoundingClientRect().width ?? 0;
      const { paddingLeft, paddingRight } = getComputedStyle(cell);
      const padding = Number.parseFloat(paddingLeft) + Number.parseFloat(paddingRight);
      const width = (held && labels.get(held)) ?? content;
      const size = sizes[i];
      if (size === undefined) continue;
      size.width = Math.max(size.width, Math.ceil(width + padding));
      size.whole = Math.max(size.whole, Math.ceil(content + padding));
    }
  table.classList.remove("is-measured");
  return sizes;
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
  readonly colMap: ReadonlyMap<string, ShownColumn>;
  readonly truncated: boolean;
  readonly locale: ViewerLocale;
}) {
  const s = getStrings(locale);
  const [expanded, setExpanded] = useOpened(block.id);
  const wrapRef = useRef<HTMLDivElement>(null);
  const tableRef = useRef<HTMLTableElement>(null);
  /** The columns' widths in a narrow block, where they do not all fit on one line. */
  const [widths, setWidths] = useState<readonly number[]>();
  /** The cells, `<column>:<the row's ID>`, whose text is longer than its two lines, and those opened. */
  const [cut, setCut] = useState<ReadonlySet<string>>(new Set());
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const [scrollState, setScrollState] = useState<{
    readonly scrollableX: boolean;
    readonly scrolledLeft: boolean;
    readonly scrollableRight: boolean;
  }>({ scrollableX: false, scrolledLeft: false, scrollableRight: false });
  const defaultLimit = 10;
  const visibleRows = expanded ? rows : rows.slice(0, defaultLimit);
  const hiddenCount = Math.max(0, rows.length - visibleRows.length);
  const arriving = useArrivingRows(visibleRows, rows.slice(visibleRows.length), block);
  const moving = useMoving();
  /** The rows with a changed cell out of sight to a side: marked in their first cell too. */
  const [aside, setAside] = useState<ReadonlySet<number>>(new Set());

  const syncScrollState = useCallback(() => {
    const el = wrapRef.current;
    if (el === null) return;
    const scrollableX = el.scrollWidth > el.clientWidth + 1;
    const scrolledLeft = scrollableX && el.scrollLeft > 1;
    const scrollableRight = scrollableX && el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setScrollState((prev) =>
      prev.scrollableX === scrollableX &&
      prev.scrolledLeft === scrolledLeft &&
      prev.scrollableRight === scrollableRight
        ? prev
        : { scrollableX, scrolledLeft, scrollableRight },
    );
  }, []);

  const wrapping = block.columns.map((c) => wraps(colMap.get(c.column)));
  const layOut = () => {
    const [el, table] = [wrapRef.current, tableRef.current];
    if (el === null || table === null || el.clientWidth === 0) return;
    const next =
      el.clientWidth <= PHONE
        ? phoneWidths(columnSizes(table, wrapping), el.clientWidth)
        : undefined;
    setWidths((prev) => (String(prev) === String(next) ? prev : next));
  };
  const layOutNow = useRef(layOut);
  // After every render: the rows, their number, the language or the columns may be others.
  useLayoutEffect(() => {
    layOutNow.current = layOut;
    layOut();
    const now = new Set<string>();
    for (const row of tableRef.current?.tBodies[0]?.rows ?? [])
      for (const [c, cell] of [...row.cells].entries()) {
        const text = cell.querySelector(".ss-trunc");
        if (widths === undefined || wrapping[c] !== true || text === null) continue;
        const key = `${c}:${row.dataset["row"]}`;
        if (opened.has(key) || text.scrollHeight > text.clientHeight + 1) now.add(key);
      }
    setCut((prev) => (String([...prev]) === String([...now]) ? prev : now));
  });

  useEffect(() => {
    syncScrollState();
    const el = wrapRef.current;
    if (el === null) return;
    const onResize = () => {
      layOutNow.current();
      syncScrollState();
    };
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(onResize);
      ro.observe(el);
      if (el.firstElementChild !== null) ro.observe(el.firstElementChild);
      return () => ro.disconnect();
    }
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [syncScrollState]);

  const marked = arriving.items.filter((i) => i.at !== undefined && i.was !== undefined);
  // biome-ignore lint/correctness/useExhaustiveDependencies: looked at once for each change
  useLayoutEffect(() => {
    const wrap = wrapRef.current?.getBoundingClientRect();
    const rowsAside = new Set<number>();
    for (const { id, row, was } of marked) {
      const cells = tableRef.current?.querySelector<HTMLTableRowElement>(
        `[data-row="${id}"]`,
      )?.cells;
      if (wrap === undefined || cells === undefined) continue;
      const changed = block.columns.flatMap((c, i) => (was?.[c.column] === row[c.column] ? [] : i));
      // The first column stays in sight, and what scrolled under it does not.
      const from = Math.max(wrap.left, cells[0]?.getBoundingClientRect().right ?? 0);
      const inSight = (i: number) => {
        const r = cells[i]?.getBoundingClientRect();
        return i === 0 || (r !== undefined && r.right > from && r.left < wrap.right);
      };
      if (!changed.some(inSight)) rowsAside.add(id);
    }
    setAside((prev) => (String([...prev]) === String([...rowsAside]) ? prev : rowsAside));
  }, [marked.map((i) => `${i.id}:${i.at}`).join()]);

  const barCol = block.bar_column;
  const hasBarCol = barCol !== undefined;
  const maxBarVal =
    barCol !== undefined
      ? Math.max(
          0,
          ...rows.map((r) => {
            const v = Number(r[barCol]);
            return Number.isFinite(v) && v > 0 ? v : 0;
          }),
        )
      : 0;

  const isWide = block.columns.length > 3;
  const outerClasses = [
    "ss-tbl-outer",
    scrollState.scrollableX ? "is-scrollable-x" : "",
    scrollState.scrolledLeft ? "is-scrolled-left" : "",
    scrollState.scrollableRight ? "is-scrollable-right" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <>
      <WaitingRows rows={arriving} locale={locale} />
      <div ref={arriving.box} className={outerClasses}>
        <div ref={wrapRef} className="ss-tbl-wrap" onScroll={syncScrollState}>
          <table
            ref={tableRef}
            className={widths === undefined ? "ss-tbl" : "ss-tbl is-fitted"}
            style={widths && { width: widths.reduce((a, b) => a + b, 0) }}
          >
            {widths && (
              <colgroup>
                {block.columns.map((c, ci) => (
                  <col key={`${c.column}:${c.label}`} style={{ width: widths[ci] }} />
                ))}
              </colgroup>
            )}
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
                      title={c.label}
                    >
                      <span className="ss-trunc">{c.label}</span>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {arriving.items.map((item) => {
                const { id, row } = item;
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
                  <tr key={id} data-row={id}>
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
                      const isBarCol = ci === 0 && hasBarCol;
                      // An enum value, and a colored text (02-blocks «Core blocks»), not empty and with no bar behind it.
                      const isTag =
                        meta?.type === "enum" ||
                        (meta?.type === "text" &&
                          tone !== "" &&
                          !isBarCol &&
                          String(raw ?? "").trim() !== "");
                      const shown = isTag ? (
                        <span className={`ss-pill ${tone !== "" ? `is-${tone}` : ""}`}>
                          <span className="ss-trunc">{text}</span>
                        </span>
                      ) : (
                        <span className="ss-trunc">{text}</span>
                      );
                      const at = `${ci}:${id}`;
                      const open = opened.has(at);
                      return (
                        <td
                          key={`${c.column}:${c.label}`}
                          className={`${ci === 0 ? "sticky-col td-main" : ""} ${wrapping[ci] ? "wraps" : ""} ${open ? "is-open" : ""} ${isNum ? "r num" : ""} ${raw === null || raw === undefined ? "td-null" : ""} ${!isTag && tone !== "" ? `td-${tone}` : ""} ${isBarCol ? "ss-bar-col" : ""} ${isBarCol && barPct > 0 ? "ss-bar-cell" : ""}`}
                          title={hoverText(raw, meta, text, locale)}
                        >
                          {ci === 0 && aside.has(id) ? (
                            <RowMark item={item} />
                          ) : (
                            <RowMark item={item} column={c.column} edge={ci === 0} />
                          )}
                          {isBarCol && barPct > 0 && (
                            <span
                              className={`ss-bar-bg ${moving ? "is-moving" : ""}`}
                              style={{ width: `${barPct}%` }}
                            />
                          )}
                          {cut.has(at) ? (
                            <button
                              type="button"
                              className="ss-cell-btn"
                              aria-expanded={open}
                              onClick={() =>
                                setOpened((prev) => {
                                  const next = new Set(prev);
                                  if (!next.delete(at)) next.add(at);
                                  return next;
                                })
                              }
                            >
                              {shown}
                            </button>
                          ) : (
                            shown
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
          <Total of={rows.length} under={arriving.under}>
            {truncated ? s.showingFirstTruncated(rows.length) : s.totalItems(rows.length)}
          </Total>
          {isWide && (
            <span className="ss-mobile-hint">{s.swipeColsHint(block.columns.length)}</span>
          )}
        </span>
        {rows.length > defaultLimit && (
          <button type="button" className="ss-fold-btn" onClick={() => setExpanded((e) => !e)}>
            {expanded ? s.collapseRows(defaultLimit) : s.expandRows(hiddenCount)}
          </button>
        )}
      </div>
    </>
  );
}

/** How many rows there are, marked when that changed or what changed is behind the fold. */
function Total({
  of,
  under,
  children,
}: {
  readonly of: number;
  readonly under: boolean;
  readonly children: ReactNode;
}) {
  return (
    <span className="ss-total">
      {under ? <Tint on={true} /> : <ValueTint of={of} />}
      {children}
    </span>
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
  readonly colMap: ReadonlyMap<string, ShownColumn>;
  readonly locale: ViewerLocale;
}) {
  const s = getStrings(locale);
  const [expanded, setExpanded] = useOpened(block.id);
  const defaultLimit = 12;
  const visible = expanded ? rows : rows.slice(0, defaultLimit);
  const arriving = useArrivingRows(visible, rows.slice(visible.length), block);
  const hiddenCount = Math.max(0, rows.length - visible.length);

  return (
    <>
      <WaitingRows rows={arriving} locale={locale} />
      <div ref={arriving.box} className="ss-cards-grid">
        {arriving.items.map((item) => {
          const { id, row } = item;
          return (
            <div key={id} data-row={id} className="ss-item-card">
              <RowMark item={item} />
              <div
                className="ss-item-card-title"
                title={instantHover(
                  row[block.title_column],
                  colMap.get(block.title_column),
                  locale,
                )}
              >
                {formatValue(row[block.title_column], colMap.get(block.title_column), { locale })}
              </div>
              {block.subtitle_column !== undefined && (
                <div
                  className="ss-note-foot"
                  title={instantHover(
                    row[block.subtitle_column],
                    colMap.get(block.subtitle_column),
                    locale,
                  )}
                >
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
                      <strong
                        className="num ss-item-field-val"
                        title={instantHover(row[f.column], colMap.get(f.column), locale)}
                      >
                        {formatValue(row[f.column], colMap.get(f.column), {
                          compact: false,
                          locale,
                        })}
                      </strong>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {rows.length > defaultLimit && (
        <div className="ss-tbl-foot">
          <span className="ss-note-foot ss-note-foot-flush">
            <Total of={rows.length} under={arriving.under}>
              {s.totalItems(rows.length)}
            </Total>
          </span>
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
  readonly colMap: ReadonlyMap<string, ShownColumn>;
  readonly locale: ViewerLocale;
}) {
  const s = getStrings(locale);
  const [expanded, setExpanded] = useOpened(block.id);
  const defaultLimit = 20;
  const visible = expanded ? rows : rows.slice(0, defaultLimit);
  const arriving = useArrivingRows(visible, rows.slice(visible.length), block);
  const hiddenCount = Math.max(0, rows.length - visible.length);

  return (
    <>
      <WaitingRows rows={arriving} locale={locale} />
      <div ref={arriving.box} className="ss-list">
        {arriving.items.map((item) => {
          const { id, row } = item;
          return (
            <div key={id} data-row={id} className="ss-list-row">
              <RowMark item={item} />
              <span
                className="ss-list-main ss-trunc"
                title={instantHover(row[block.column], colMap.get(block.column), locale)}
              >
                {formatValue(row[block.column], colMap.get(block.column), { locale })}
              </span>
              {block.secondary_column !== undefined && (
                <span
                  className="ss-list-sec num"
                  title={instantHover(
                    row[block.secondary_column],
                    colMap.get(block.secondary_column),
                    locale,
                  )}
                >
                  {formatValue(row[block.secondary_column], colMap.get(block.secondary_column), {
                    locale,
                  })}
                </span>
              )}
            </div>
          );
        })}
      </div>
      {rows.length > defaultLimit && (
        <div className="ss-tbl-foot">
          <span className="ss-note-foot ss-note-foot-flush">
            <Total of={rows.length} under={arriving.under}>
              {s.totalItems(rows.length)}
            </Total>
          </span>
          <button type="button" className="ss-fold-btn" onClick={() => setExpanded((e) => !e)}>
            {expanded ? s.collapseCards(defaultLimit) : s.expandCards(hiddenCount)}
          </button>
        </div>
      )}
    </>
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
  readonly colMap: ReadonlyMap<string, ShownColumn>;
  readonly truncated: boolean;
  readonly isFullWidth: boolean;
  readonly locale: ViewerLocale;
}) {
  const s = getStrings(locale);
  const [expanded, setExpanded] = useOpened(block.id);
  const defaultLimit = 30;
  const timeMeta = colMap.get(block.time_column);

  const sortedRows = useMemo(
    () => sortTimelineRows(rows, block.time_column),
    [rows, block.time_column],
  );
  const includeYear = useMemo(
    () =>
      hasCrossYearDates(
        sortedRows.map((r) => r[block.time_column]),
        timeMeta?.type,
        timeMeta?.timeZone,
      ),
    [sortedRows, block.time_column, timeMeta?.type, timeMeta?.timeZone],
  );

  const visible = expanded ? sortedRows : sortedRows.slice(0, defaultLimit);
  const hiddenCount = Math.max(0, sortedRows.length - visible.length);

  const arriving = useArrivingRows(visible, sortedRows.slice(visible.length), block);
  const grouped = new Map<string, ArrivingRow[]>();
  for (const item of arriving.items) {
    const r = item.row;
    const day =
      toLocalDateKey(r[block.time_column], timeMeta?.type, timeMeta?.timeZone) ?? s.unknownDate;
    const list = grouped.get(day);
    if (list !== undefined) list.push(item);
    else grouped.set(day, [item]);
  }
  const useTwoCol = isFullWidth && visible.length >= 6;

  return (
    <div>
      <WaitingRows rows={arriving} locale={locale} />
      <div ref={arriving.box} className={useTwoCol ? "ss-tl-two-col" : undefined}>
        {[...grouped.entries()].map(([day, items]) => (
          <div key={day} className="ss-tl-group">
            <div className="ss-tl-day num">
              {s.timelineCount(
                day === s.unknownDate
                  ? day
                  : formatValue(
                      day,
                      { name: block.time_column, type: "date" },
                      {
                        locale,
                        includeYear,
                      },
                    ),
                items.length,
              )}
            </div>
            <div className="ss-tl-items">
              {items.map((item) => {
                const { id, row: it } = item;
                return (
                  <div key={id} data-row={id} className="ss-tl-item">
                    <RowMark item={item} />
                    <div
                      className="ss-tl-title"
                      title={instantHover(
                        it[block.title_column],
                        colMap.get(block.title_column),
                        locale,
                      )}
                    >
                      {formatValue(it[block.title_column], colMap.get(block.title_column), {
                        locale,
                      })}
                    </div>
                    {block.detail_column !== undefined && (
                      <div
                        className="ss-tl-desc"
                        title={instantHover(
                          it[block.detail_column],
                          colMap.get(block.detail_column),
                          locale,
                        )}
                      >
                        {formatValue(it[block.detail_column], colMap.get(block.detail_column), {
                          locale,
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      {(truncated || sortedRows.length > defaultLimit) && (
        <div className="ss-tbl-foot">
          <span className="ss-note-foot ss-note-foot-flush">
            <Total of={sortedRows.length} under={arriving.under}>
              {truncated
                ? s.showingFirstTruncated(sortedRows.length)
                : s.totalItems(sortedRows.length)}
            </Total>
          </span>
          {sortedRows.length > defaultLimit && (
            <button type="button" className="ss-fold-btn" onClick={() => setExpanded((e) => !e)}>
              {expanded ? s.collapseCards(defaultLimit) : s.expandCards(hiddenCount)}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** What the text beside a goal's name says (./goal-progress.ts). */
function goalText(
  progress: GoalProgress,
  col: ShownColumn | undefined,
  locale: ViewerLocale,
): string {
  const s = getStrings(locale);
  const { text } = progress;
  if (text.kind === "share") return `${text.percent}%`;
  if (text.kind === "reached") return s.goalReached;
  const amount = formatDifference(text.amount, col, locale);
  return text.kind === "over" ? s.goalOver(amount) : s.goalLeft(amount);
}

export function GoalsBlockView({
  block,
  rows,
  colMap,
  locale,
}: {
  readonly block: GoalsBlock;
  readonly rows: readonly QueryRow[];
  readonly colMap: ReadonlyMap<string, ShownColumn>;
  readonly locale: ViewerLocale;
}) {
  const s = getStrings(locale);
  const curMeta = colMap.get(block.current_column);
  const tgtMeta = colMap.get(block.target_column);
  const keyed = useRows(rows);
  const moving = useMoving();

  return (
    <div className="ss-goals">
      {keyed.map(({ id, row: r, fresh }) => {
        const cur = r[block.current_column];
        const rawTgtVal = r[block.target_column];
        const isCurNull = cur === null || cur === undefined;
        const isTgtNull = rawTgtVal === null || rawTgtVal === undefined;
        const progress = goalProgress(
          cur,
          rawTgtVal,
          block.start_column !== undefined ? r[block.start_column] : undefined,
          goalKind(
            block.polarity_column !== undefined ? (r[block.polarity_column] ?? null) : undefined,
          ),
        );

        return (
          <div key={id} className="ss-goal-item">
            <Tint on={fresh} />
            <div className="ss-goal-top">
              <span className="ss-goal-name">
                {labelText(r[block.label_column], colMap.get(block.label_column), "", locale)}
              </span>
              {progress !== undefined && (
                <span className={`num ss-goal-status-${progress.tone}`}>
                  {goalText(progress, curMeta, locale)}
                </span>
              )}
            </div>
            {progress?.bar !== undefined && (
              <div className="ss-goal-track">
                <div
                  className={`ss-goal-fill ${moving ? "is-moving" : ""} ${progress.tone === "bad" ? "is-over" : progress.tone === "good" ? "is-mint" : ""}`}
                  style={{ width: `${progress.bar}%` }}
                />
              </div>
            )}
            <div className="ss-goal-sub num">
              {isCurNull ? (
                <span className="td-null">{s.noRecords}</span>
              ) : (
                <strong>
                  <ArrivedText raw={cur} format={(v) => formatValue(v, curMeta, { locale })} />
                </strong>
              )}
              <span> / </span>
              {isTgtNull ? (
                <span className="td-null">{s.noRecords}</span>
              ) : (
                <span>{formatValue(rawTgtVal, tgtMeta ?? curMeta, { locale })}</span>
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
  readonly colMap: ReadonlyMap<string, ShownColumn>;
  readonly locale: ViewerLocale;
}) {
  const s = getStrings(locale);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [wrapWidth, setWrapWidth] = useState(640);
  /** On which sides there are weeks out of sight. */
  const [more, setMore] = useState({ before: false, after: false });

  const valMeta = colMap.get(block.value_column);
  const vals = rows
    .map((r) => Number(r[block.value_column] ?? 0))
    .filter((v) => Number.isFinite(v) && v > 0)
    .sort((a, b) => a - b);
  const allEqualPos = vals.length > 0 && vals[0] === vals[vals.length - 1];
  const q25 = vals[Math.floor(vals.length * 0.25)] ?? 1;
  const q50 = vals[Math.floor(vals.length * 0.5)] ?? 2;
  const q80 = vals[Math.floor(vals.length * 0.8)] ?? 3;

  const dateMeta = colMap.get(block.date_column);
  const byDate = new Map<string, QueryRow>();
  const parsedDates: Date[] = [];
  for (const r of rows) {
    const ds = toLocalDateKey(r[block.date_column], dateMeta?.type, dateMeta?.timeZone);
    if (ds !== null) {
      byDate.set(ds, r);
      parsedDates.push(new Date(`${ds}T00:00:00`));
    }
  }

  const changed = useChangedKeys(
    [...byDate].map(([day, r]) => [day, r[block.value_column] ?? null]),
  );

  const weeks: CalendarWeek[] = [];
  const days = [...byDate.keys()].sort();
  const [firstDay, lastDay] = [days[0], days.at(-1)];
  if (parsedDates.length > 0) {
    parsedDates.sort((a, b) => a.getTime() - b.getTime());
    const last = parsedDates[parsedDates.length - 1];
    const earliest = parsedDates[0];
    if (last !== undefined && earliest !== undefined) {
      const first = earliest;

      const start = new Date(first);
      const firstDow = (start.getDay() + 6) % 7;
      start.setDate(start.getDate() - firstDow);

      const end = new Date(last);
      const lastDow = (end.getDay() + 6) % 7;
      end.setDate(end.getDate() + (6 - lastDow));

      let prevMonth = -1;
      for (const cur = new Date(start); cur <= end; cur.setDate(cur.getDate() + 7)) {
        const weekKey = `${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, "0")}-${String(cur.getDate()).padStart(2, "0")}`;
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
            const hasVal =
              rawVal !== null &&
              rawVal !== undefined &&
              (typeof rawVal === "number" || (typeof rawVal === "string" && rawVal.trim() !== ""));
            const vNum = hasVal ? Number(rawVal) : Number.NaN;
            let lv = "lv-miss";
            if (Number.isFinite(vNum) && vNum === 0) lv = "lv-0";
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
    /** Where it is to be: at the latest week, until the reader scrolls; then where they left it. */
    let atEnd = true;
    let place = 0;
    /** Where it was when last looked at. */
    let seen = 0;
    const look = () => {
      const before = el.scrollLeft > 1;
      const after = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      setMore((m) => (m.before === before && m.after === after ? m : { before, after }));
    };
    const sync = () => {
      if (el.clientWidth > 0) setWrapWidth(Math.round(el.clientWidth));
      el.scrollLeft = atEnd ? el.scrollWidth : place;
      seen = el.scrollLeft;
      if (atEnd) place = seen;
      look();
    };
    const onScroll = () => {
      // A wider box moves it back by itself, as far as it still goes: that is not the reader. It may
      // be told of only once the box is narrow again, and is then where it was last seen.
      const furthest = el.scrollWidth - el.clientWidth;
      const moved = el.scrollLeft !== seen;
      seen = el.scrollLeft;
      if (moved && Math.abs(seen - Math.min(place, furthest)) > 1) {
        place = seen;
        atEnd = place >= furthest - 1;
      }
      look();
    };
    sync();
    const raf = requestAnimationFrame(sync);
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      el.removeEventListener("scroll", onScroll);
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
          "--ssui-cal-cell-h": `${cellPx}px`,
          "--ssui-cal-gap": `${gapPx}px`,
        } as CSSProperties
      }
    >
      <div className="ss-cal-legend">
        {firstDay !== undefined && lastDay !== undefined && (
          <span className="ss-cal-range num">
            {firstDay === lastDay
              ? formatFullDate(firstDay, locale)
              : `${formatFullDate(firstDay, locale)} – ${formatFullDate(lastDay, locale)}`}
          </span>
        )}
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
        <div
          className={`ss-cal-view ${more.before ? "has-before" : ""} ${more.after ? "has-after" : ""}`}
        >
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
                      <div key={d.key} className={`ss-cal-cell ${d.lv}`} title={d.tip}>
                        <Tint on={changed.has(d.dateStr)} />
                      </div>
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
  readonly colMap: ReadonlyMap<string, ShownColumn>;
  readonly locale: ViewerLocale;
}) {
  const s = getStrings(locale);
  /** A card's title or meta: the value as it is, an instant as a time. */
  const cardText = (r: QueryRow, column: string, none: string): string =>
    labelText(r[column], colMap.get(column), none, locale);
  const groupText = (group: string): string =>
    labelText(group, colMap.get(block.group_column), "", locale);
  const cardHover = (r: QueryRow, column: string | undefined, shown: string): string =>
    column === undefined ? shown : hoverText(r[column], colMap.get(column), shown, locale);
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
  const [expandedCols, setExpandedCols] = useState<Record<string, boolean>>({});
  const effectiveActive = groups.includes(activeGroup) ? activeGroup : (groups[0] ?? "");
  const defaultPerCol = 3;
  const groupOf = (r: QueryRow) => String(r[block.group_column] ?? s.ungrouped);
  const [inSight, folded]: [QueryRow[], QueryRow[]] = [[], []];
  for (const g of groups)
    for (const [i, r] of rows.filter((x) => groupOf(x) === g).entries())
      (expandedCols[g] === true || i < defaultPerCol ? inSight : folded).push(r);
  const arriving = useArrivingRows(inSight, folded, block);

  return (
    <div>
      <div className="ss-board-tabs">
        {groups.map((g) => {
          const cnt = rows.filter((r) => groupOf(r) === g).length;
          return (
            <button
              key={g}
              type="button"
              className={effectiveActive === g ? "active" : ""}
              onClick={() => setActiveGroup(g)}
            >
              {groupText(g)} ({cnt})
            </button>
          );
        })}
      </div>
      <WaitingRows rows={arriving} locale={locale} />
      <div
        ref={arriving.box}
        className="ss-board-cols"
        style={
          {
            "--ssui-board-cols": Math.max(1, Math.min(groups.length, 5)),
          } as CSSProperties
        }
      >
        {groups.map((g) => {
          const list = rows.filter((r) => groupOf(r) === g);
          const isExpanded = expandedCols[g] === true;
          const visible = arriving.items.filter((i) => groupOf(i.row) === g);
          return (
            <div key={g} className={`ss-board-col ${effectiveActive !== g ? "m-hidden" : ""}`}>
              <div className="ss-board-col-head">
                <span>{groupText(g)}</span>
                <span className="ss-board-cnt num">
                  <Total of={list.length} under={false}>
                    {list.length}
                  </Total>
                </span>
              </div>
              {list.length === 0 && visible.length === 0 ? (
                <div className="ss-empty-compact is-centered">{s.noRecords}</div>
              ) : (
                visible.map((item) => {
                  const { id, row: r } = item;
                  const titleText = cardText(r, block.title_column, "—");
                  const valText =
                    block.value_column !== undefined
                      ? formatValue(r[block.value_column], colMap.get(block.value_column), {
                          locale,
                        })
                      : "";
                  const metaText =
                    block.meta_column !== undefined ? cardText(r, block.meta_column, "") : "";
                  const hasVal = valText !== "";
                  const hasMeta = metaText !== "";

                  return (
                    <div key={id} data-row={id} className="ss-board-card">
                      <RowMark item={item} />
                      <div
                        className="ss-board-card-title"
                        title={cardHover(r, block.title_column, titleText)}
                      >
                        {titleText}
                      </div>
                      {(hasVal || hasMeta) && (
                        <div className="ss-board-card-meta">
                          {hasVal && (
                            <span
                              className="ss-board-card-val num"
                              title={cardHover(r, block.value_column, valText)}
                            >
                              {valText}
                            </span>
                          )}
                          {hasMeta && (
                            <span
                              className="ss-board-card-meta-text"
                              title={cardHover(r, block.meta_column, metaText)}
                            >
                              {metaText}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
              {list.length > defaultPerCol && (
                <button
                  type="button"
                  className="ss-fold-btn ss-board-more-btn"
                  onClick={() => setExpandedCols((prev) => ({ ...prev, [g]: !isExpanded }))}
                >
                  {isExpanded
                    ? s.collapseCards(defaultPerCol)
                    : s.expandCards(list.length - defaultPerCol)}
                </button>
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
  colMap,
  evaluationAt,
  timeZone,
  mode,
  locale,
}: {
  readonly block: SpansBlock;
  readonly rows: readonly QueryRow[];
  readonly colMap: ReadonlyMap<string, ShownColumn>;
  readonly evaluationAt: string;
  /** The slot's time zone: the day an open span reaches today. */
  readonly timeZone?: string;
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

  const zone = knownTimeZone(timeZone);
  const fallbackDate =
    (evaluationAt !== "" ? toLocalDateKey(evaluationAt, "zoned_datetime", zone) : null) ??
    toLocalDateKey(new Date().toISOString(), "zoned_datetime", zone) ??
    "";
  /** The day of a span's end, an instant's in the slot's time zone; `null` when it has none. */
  const dayOf = (row: QueryRow, column: string): string | null => {
    const raw = row[column];
    if (raw === null || raw === undefined) return null;
    const meta = colMap.get(column);
    return toLocalDateKey(raw, meta?.type, meta?.timeZone) ?? String(raw);
  };
  /** What a span's end says in the hover text: its day, or the whole of an instant. */
  const endText = (row: QueryRow, column: string): string =>
    hoverText(row[column], colMap.get(column), dayOf(row, column) ?? "", locale);
  const stageText = (stage: string): string =>
    labelText(stage, colMap.get(block.stage_column), "", locale);
  const parseTs = (day: string | null, fallback?: string): number => {
    const ts = new Date(`${day ?? fallback ?? ""}T00:00:00Z`).getTime();
    return Number.isFinite(ts) ? ts : Number.NaN;
  };

  const validTimes: number[] = [];
  for (const r of rows) {
    const st = parseTs(dayOf(r, block.start_column));
    const et = parseTs(dayOf(r, block.end_column), fallbackDate);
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
  const changed = useChangedKeys(
    [...byLabel].map(([key, segs]) => [
      key,
      segs.map((g) => [g[block.start_column], g[block.end_column], g[block.stage_column]]),
    ]),
  );

  return (
    <div ref={containerRef} className={`ss-spans ${isNarrow ? "is-narrow" : ""}`}>
      {stageColors.size > 0 && (
        <div className="ss-spans-legend">
          {[...stageColors.entries()].map(([stage, color]) => (
            <span key={stage} className="ss-spans-legend-item">
              <span className="ss-donut-swatch" style={{ background: color }} />
              <span>{stageText(stage)}</span>
            </span>
          ))}
        </div>
      )}

      {[...byLabel.entries()].map(([key, segs]) => {
        const lbl = labelText(key, colMap.get(block.label_column), "", locale);
        const isOpen = expandedLabel === key;
        return (
          <div key={key} className="ss-span-group">
            <button
              type="button"
              className={`ss-span-row ${isNarrow ? "is-stacked" : ""}`}
              aria-expanded={isOpen}
              onClick={() => setExpandedLabel((prev) => (prev === key ? null : key))}
            >
              <Tint on={changed.has(key)} />
              <span
                className={isNarrow ? "ss-span-lbl-full td-main" : "ss-trunc td-main"}
                title={lbl}
              >
                {lbl}
              </span>
              <div className="ss-span-track">
                {segs.map((seg, si) => {
                  const stage = String(seg[block.stage_column] ?? "");
                  const stageName = stageText(stage);
                  const startDay = dayOf(seg, block.start_column);
                  const endDay = dayOf(seg, block.end_column);
                  const sT = parseTs(startDay);
                  const eT = parseTs(endDay, fallbackDate);
                  if (!Number.isFinite(sT) || !Number.isFinite(eT)) return null;
                  const left = ((sT - minT) / (maxT - minT)) * 100;
                  const rawW = ((eT - sT) / (maxT - minT)) * 100;
                  const w = Math.max(4, rawW);
                  const segPx = (w / 100) * trackWidth;
                  const neededPx = estimateTextWidthPx(stageName, 10.5) + 12;
                  const showInnerLabel = segPx >= neededPx;
                  const color = stageColors.get(stage) ?? paletteColor(mode, si);
                  return (
                    <div
                      key={rowKey(seg)}
                      className="ss-span-seg"
                      style={{
                        left: `${Math.min(96, Math.max(0, left)).toFixed(1)}%`,
                        width: `${Math.min(100 - left, w).toFixed(1)}%`,
                        background: color,
                      }}
                      title={`${lbl} · ${stageName} (${endText(seg, block.start_column)} ~ ${endText(seg, block.end_column) || s.spansOngoing})`}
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
                    const stage = String(seg[block.stage_column] ?? "");
                    const color = stageColors.get(stage) ?? paletteColor(mode, si);
                    const startDay = dayOf(seg, block.start_column) ?? "";
                    const endDay = dayOf(seg, block.end_column);
                    const sT = parseTs(startDay);
                    const eT = parseTs(endDay, fallbackDate);
                    const days =
                      Number.isFinite(sT) && Number.isFinite(eT)
                        ? Math.max(1, Math.round((eT - sT) / 86_400_000) + 1)
                        : 1;
                    const sFmt = formatValue(startDay, { name: "s", type: "date" }, { locale });
                    const eFmt =
                      endDay !== null
                        ? formatValue(endDay, { name: "e", type: "date" }, { locale })
                        : s.spansOngoing;
                    return (
                      <div key={rowKey(seg)} className="ss-span-detail-item">
                        <span className="ss-span-detail-stage">
                          <span className="ss-donut-swatch" style={{ background: color }} />
                          <span>{stageText(stage)}</span>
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
