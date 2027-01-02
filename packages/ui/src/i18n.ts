// Localization and human-readable value formatting of the Artifact components, and strict #607
// marks_summary helpers. All formatted output is plain text (never HTML or Markdown).

import type { ArtifactColumn, DateRangePreset, SqlResult } from "@fluxvita/saveslot-contract";

export type ViewerLocale = "en" | "zh-CN";

/** A column of a result, with the time zone its instants are shown in: the slot's, when it is known. */
export type ShownColumn = ArtifactColumn & { readonly timeZone?: string };

/**
 * An instant's text as `Date` reads it: a zoned date-time ends in its zone's name in brackets
 * (`2026-12-18T14:59:04+08:00[Asia/Singapore]`), which `Date` refuses.
 */
export const instantDate = (text: string): Date => new Date(text.trim().replace(/\[[^\]]*\]$/, ""));

/** The time zone by the name this browser has for it, or `undefined` when it has none. */
export function knownTimeZone(name: string | undefined): string | undefined {
  if (name === undefined || name === "") return undefined;
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: name }).resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
}

/** The time zone of the reader's device. */
export const deviceTimeZone = (): string => new Intl.DateTimeFormat().resolvedOptions().timeZone;

/**
 * The slot's time zone when the page has to name it (13-web-viewer/05-browsing «The time zone of
 * what is shown»): known, and not the device's.
 */
export function otherTimeZone(slot: string | undefined): string | undefined {
  const zone = knownTimeZone(slot);
  return zone === undefined || zone === knownTimeZone(deviceTimeZone()) ? undefined : slot;
}

export function normalizeLocale(input?: string | null): ViewerLocale {
  if (input?.toLowerCase().startsWith("zh")) return "zh-CN";
  return "en";
}

/** The date range presets' labels of `locale`, English's for one the components do not have. */
export function presetLabels(locale: ViewerLocale): Record<DateRangePreset, string> {
  return PRESET_LABELS[locale] ?? PRESET_LABELS.en;
}

export const PRESET_LABELS: Record<ViewerLocale, Record<DateRangePreset, string>> = {
  "zh-CN": {
    today: "今天",
    yesterday: "昨天",
    last_7_days: "近 7 天",
    last_30_days: "近 30 天",
    last_90_days: "近 90 天",
    this_week: "本周",
    last_week: "上周",
    this_month: "本月",
    last_month: "上月",
    this_year: "今年",
  },
  en: {
    today: "Today",
    yesterday: "Yesterday",
    last_7_days: "Last 7 days",
    last_30_days: "Last 30 days",
    last_90_days: "Last 90 days",
    this_week: "This week",
    last_week: "Last week",
    this_month: "This month",
    last_month: "Last month",
    this_year: "This year",
  },
};

const MONTHS_EN = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

/** The texts of the Artifact components, in each locale the viewer has. */
export interface UiStrings {
  loading: string;
  chartNotLoaded: string;

  // Block Renderer Strings
  noRecords: string;
  yes: string;
  no: string;
  sourceRemoved: string;
  skippedTimeout: string;
  blockUnavailable: string;
  unknownBlock: (type: string) => string;
  /** Something a newer version saved that this one cannot draw (12-artifacts/01-spec-format §7). */
  updateRequired: string;
  /** A query state or a cell encoding a newer version returns (same section). */
  valueNeedsUpdate: string;
  scalarMultiRowReason: string;
  insightDefault: string;
  agentInsight: string;
  writtenAt: (t: string) => string;
  /** The line on time zones, when the slot's is not the device's. */
  timesInZone: (slot: string) => string;
  timesInZones: (slot: string, device: string) => string;
  staleShort: string;
  basedOn: (qs: string[]) => string;
  expandInsight: string;
  collapseInsight: string;
  linkedDefault: string;
  linkedRange: string;
  linkedFiltered: string;
  truncatedBadge: string;
  truncatedResponseSize: string;
  donutTruncated: string;
  totalLabel: string;
  untitled: string;
  otherN: (n: number) => string;
  chartLargestBars: (drawn: number, all: number) => string;
  /** On a picture to share. */
  pictureAsOf: (at: string) => string;
  pictureScan: readonly [string, string];
  pictureMore: (n: number) => string;
  /** `from` and `to` as `MM-DD`; `monthly`: of whole months. */
  pictureAddedUp: (name: string, from: string, to: string, monthly: boolean) => string;
  pictureAgainst: (
    year: number,
    monthly: boolean,
    by: string | undefined,
    more: boolean,
    percent?: number,
  ) => string;
  pictureDay: (monthDay: string, monthly: boolean) => string;
  targetPrefix: (val: string) => string;
  /** By how much a ceiling is passed: the amount, with its unit. */
  goalOver: (amount: string) => string;
  /** How much is left to come down. */
  goalLeft: (amount: string) => string;
  goalReached: string;
  /** A difference of two percentages. */
  percentagePoints: (n: string) => string;
  showingFirstTruncated: (n: number) => string;
  totalItems: (n: number) => string;
  swipeColsHint: (n: number) => string;
  collapseRows: (n: number) => string;
  expandRows: (n: number) => string;
  collapseCards: (n: number) => string;
  expandCards: (n: number) => string;
  ungrouped: string;
  unknownDate: string;
  timelineCount: (dayText: string, n: number) => string;
  calLess: string;
  calMore: string;
  calWeekdays: readonly [string, string, string, string];
  calMonth: (month1to12: number) => string;
  daysDuration: (days: number) => string;
  spansOngoing: string;
  /** Rows of a chart over time that have no place on it. */
  chartUndatedRows: (n: number) => string;
  /** Under the points of a line chart that has too few of them to draw a line. */
  chartTooFew: string;
  /** A reference band without a name. */
  chartBand: string;
  /** Why bars over dates are evenly spaced. */
  chartEvenBars: (why: "same_date" | "tight") => string;
  openPendingItem: (itemId: string) => string;
  marksSummary: (total: number, parts: string[], partiallyDeletedOnly?: boolean) => string;
  /** The same where the number is not given. */
  marksUncounted: string;
  marksBreakdown: {
    disputed: (n: number) => string;
    awaiting: (n: number) => string;
    flagged: (n: number) => string;
    premiseChanged: (n: number) => string;
    possiblyAffected: (n: number) => string;
    partiallyDeleted: string;
  };
  cancel: string;
  save: string;
  saving: string;
  /** When the queries ran: not when the data was last written, nor when it was last checked. */
  dataAsOf: (time: string) => string;
  /** When the tables the page uses last changed; `linked`: linked tables are read too. */
  tablesChanged: (time: string, linked: boolean) => string;
  unchangedBadge: string;
  /** The data shown has just come in. */
  justUpdated: string;
  /** What a screen reader is told when new data came in. */
  blocksChanged: (n: number) => string;
  /** On a button: new rows wait while the person is at a row they would move. */
  rowsWaiting: (n: number) => string;
  refreshNow: string;
  paramsAria: string;
  customRange: string;
  applyRange: string;
  rangeInvalidOrder: string;
  rangeTooLong: (maxDays: number) => string;
  layoutHint: string;
  specTitleLabel: string;
  specDescLabel: string;
  blocksOrderHeading: string;
  blockWidthLabel: string;
  blockTitleLabel: string;
  blockNoteLabel: string;
  blockHide: string;
  blockShow: string;
  blockHiddenTag: string;
  moveUp: string;
  moveDown: string;
  widthLabels: Record<"full" | "two_thirds" | "half" | "third", string>;
  changeNoteLabel: string;
  changeNotePlaceholder: string;
  noLayoutChanges: string;
  reloadLatest: string;
  /** Too many changes for one save (more than 50 patch operations): save some, then the rest. */
  tooManyLayoutChanges: string;
  /** The editor is read-only: the components and the service are not the same minor version. */
  layoutReadOnly: (uiVersion: string, serviceVersion: string) => string;
}

const STRINGS: Record<ViewerLocale, UiStrings> = {
  "zh-CN": {
    loading: "加载中…",
    chartNotLoaded: "图表没有加载出来，请重新加载页面。",

    noRecords: "暂无记录",
    yes: "是",
    no: "否",
    sourceRemoved: "数据来源已删除",
    skippedTimeout: "查询超时已跳过",
    blockUnavailable: "该区块暂不可用",
    unknownBlock: (type) => `这个区块需要更新（未知类型：${type}）`,
    updateRequired: "需要更新",
    valueNeedsUpdate: "这个值需要更新才能显示",
    scalarMultiRowReason: "标量查询返回了多行",
    insightDefault: "解读",
    agentInsight: "Agent 解读",
    writtenAt: (t) => `写于 ${t}`,
    timesInZone: (slot) => `数据里的时间按 ${slot} 显示。`,
    timesInZones: (slot, device) =>
      `数据里的时间按 ${slot} 显示，其余时间按你设备的时区（${device}）显示。`,
    staleShort: "数据已更新",
    basedOn: (qs) => `依据查询：${qs.join("、")}`,
    expandInsight: "展开",
    collapseInsight: "收起",
    linkedDefault: "默认范围",
    linkedRange: "读取范围",
    linkedFiltered: "已过滤",
    truncatedBadge: "已截断",
    truncatedResponseSize: "结果过大，仅展示部分数据",
    donutTruncated: "数据过多，无法完整显示占比",
    totalLabel: "总计",
    untitled: "未命名",
    otherN: (n) => `其他（${n} 项）`,
    chartLargestBars: (drawn, all) => `只画了最大的 ${drawn} 个，共 ${all} 个`,
    pictureAsOf: (at) => `数据截至 ${at}`,
    pictureScan: ["扫码看", "最新数据"],
    pictureMore: (n) => `另有 ${n} 项`,
    pictureAddedUp: (name, from, to, monthly) =>
      monthly
        ? `${name}，${Number(from.slice(0, 2))}–${Number(to.slice(0, 2))} 月合计`
        : `${name}，${monthDay(from, "zh-CN")}至${monthDay(to, "zh-CN")}合计`,
    pictureAgainst: (year, _monthly, by, more, percent) =>
      by === undefined
        ? `和 ${year} 年同期一样`
        : `比 ${year} 年同期${more ? "多" : "少"} ${by}${percent === undefined ? "" : `（${percent > 0 ? "+" : ""}${percent}%）`}`,
    pictureDay: (day, monthly) => monthDay(day, "zh-CN", monthly),
    targetPrefix: (val) => `目标 ${val}`,
    goalOver: (amount) => `超出 ${amount}`,
    goalLeft: (amount) => `还差 ${amount}`,
    goalReached: "已达成",
    percentagePoints: (n) => `${n} 个百分点`,
    showingFirstTruncated: (n) => `仅显示前 ${n} 项（已截断）`,
    totalItems: (n) => `共 ${n} 项`,
    swipeColsHint: (n) => ` · 左右滑动查看全部 ${n} 列`,
    collapseRows: (n) => `收起至前 ${n} 行`,
    expandRows: (n) => `展开其余 ${n} 行`,
    collapseCards: (n) => `收起至前 ${n} 项`,
    expandCards: (n) => `展开其余 ${n} 项`,
    ungrouped: "未分组",
    unknownDate: "未知日期",
    timelineCount: (dayText, n) => `${dayText}（${n} 条）`,
    calLess: "少",
    calMore: "多",
    calWeekdays: ["一", "三", "五", "日"],
    calMonth: (m) => `${m}月`,
    daysDuration: (days) => `${days}天`,
    spansOngoing: "至今",
    chartTooFew: "数据还不够看趋势",
    chartBand: "参考区间",
    chartUndatedRows: (n) => `有 ${n} 行没有日期，未画出`,
    chartEvenBars: (why) =>
      why === "same_date"
        ? "有几行是同一个日期，柱按行等距排，不按日期间隔"
        : "日期太密，柱按行等距排，不按日期间隔",
    openPendingItem: (itemId) => `打开待处理事项 ${itemId}`,
    marksSummary: (total, parts, partiallyDeletedOnly) => {
      if (partiallyDeletedOnly && total <= 0) return "包含部分已删除的数据";
      return parts.length > 0
        ? `含 ${total} 条有争议或待确认的数据（${parts.join(" · ")}）`
        : `含 ${total} 条有争议或待确认的数据`;
    },
    marksUncounted: "含有争议或待确认的数据",
    marksBreakdown: {
      disputed: (n) => `${n} 冲突`,
      awaiting: (n) => `${n} 待确认`,
      flagged: (n) => `${n} 疑似重复`,
      premiseChanged: (n) => `${n} 前提已变`,
      possiblyAffected: (n) => `${n} 可能受影响`,
      partiallyDeleted: "部分已删除",
    },
    cancel: "取消",
    save: "保存布局",
    saving: "保存中…",
    dataAsOf: (time) => `查询于 ${time}`,
    tablesChanged: (time, linked) =>
      `所用的表最近变动于 ${time}${linked ? "（不含外部只读表）" : ""}`,
    unchangedBadge: "已是最新",
    justUpdated: "刚更新",
    blocksChanged: (n) => `数据已更新，${n} 个区块有变化`,
    rowsWaiting: (n) => `有 ${n} 行变化，点此显示`,
    refreshNow: "立即刷新",
    paramsAria: "页面筛选参数",
    customRange: "自定义日期",
    applyRange: "应用",
    rangeInvalidOrder: "开始日期不能晚于结束日期",
    rangeTooLong: (maxDays) => `日期跨度不能超过 ${maxDays} 天`,
    layoutHint: "这里只调整标题、顺序、卡片宽度与显隐；查询与参数由你的 Agent 负责修改。",
    specTitleLabel: "页面标题",
    specDescLabel: "页面说明（可选）",
    blocksOrderHeading: "区块顺序与展示",
    blockWidthLabel: "宽度",
    blockTitleLabel: "区块标题",
    blockNoteLabel: "底部备注",
    blockHide: "隐藏",
    blockShow: "显示",
    blockHiddenTag: "已隐藏",
    moveUp: "上移",
    moveDown: "下移",
    widthLabels: {
      full: "整行 (12/12)",
      two_thirds: "三分之二 (8/12)",
      half: "半宽 (6/12)",
      third: "三分之一 (4/12)",
    },
    changeNoteLabel: "修改说明（可选）",
    changeNotePlaceholder: "例如：调整指标卡片顺序",
    noLayoutChanges: "当前没有改动",
    reloadLatest: "加载最新版",
    tooManyLayoutChanges: "改动太多，一次保存不下。请撤回一部分改动，先保存其余的，再接着改。",
    layoutReadOnly: (ui, service) =>
      `这个页面（${ui}）与服务（${service}）的版本不同，版式只能查看、不能编辑。升级到同一版本后再编辑。`,
  },
  en: {
    loading: "Loading…",
    chartNotLoaded: "This chart did not load. Load the page again to see it.",

    noRecords: "No record yet",
    yes: "Yes",
    no: "No",
    sourceRemoved: "Source removed",
    skippedTimeout: "Skipped (timed out)",
    blockUnavailable: "Block unavailable",
    unknownBlock: (type) => `Update required (unknown block: ${type})`,
    updateRequired: "Update required",
    valueNeedsUpdate: "This value needs an update to be shown",
    scalarMultiRowReason: "Scalar query returned multiple rows",
    insightDefault: "Insight",
    agentInsight: "Agent insight",
    writtenAt: (t) => `Written ${t}`,
    timesInZone: (slot) => `Times in the data are in ${slot}.`,
    timesInZones: (slot, device) =>
      `Times in the data are in ${slot}; other times are in your device's time zone (${device}).`,
    staleShort: "Data updated",
    basedOn: (qs) => `Based on: ${qs.join(", ")}`,
    expandInsight: "Expand",
    collapseInsight: "Collapse",
    linkedDefault: "Default window",
    linkedRange: "Read window",
    linkedFiltered: "Filtered",
    truncatedBadge: "Truncated",
    truncatedResponseSize: "The result is too large; only part of it is shown",
    donutTruncated: "Too many records to show proportions accurately",
    totalLabel: "Total",
    untitled: "Untitled",
    otherN: (n) => `Other (${n})`,
    chartLargestBars: (drawn, all) => `Only the largest ${drawn} of ${all} are drawn`,
    pictureAsOf: (at) => `Data as of ${at}`,
    pictureScan: ["Scan for the", "latest data"],
    pictureMore: (n) => `${n} more`,
    pictureAddedUp: (name, from, to, monthly) =>
      `${name}, total ${monthDay(from, "en", monthly)} – ${monthDay(to, "en", monthly)}`,
    pictureAgainst: (year, monthly, by, more, percent) =>
      by === undefined
        ? `As much as ${monthly ? "in the same months" : "over the same days"} of ${year}`
        : `${by} ${more ? "more" : "less"} than ${monthly ? "in the same months" : "over the same days"} of ${year}${percent === undefined ? "" : ` (${percent > 0 ? "+" : ""}${percent}%)`}`,
    pictureDay: (day, monthly) => monthDay(day, "en", monthly),
    targetPrefix: (val) => `Target ${val}`,
    goalOver: (amount) => `Over by ${amount}`,
    goalLeft: (amount) => `${amount} to go`,
    goalReached: "Reached",
    percentagePoints: (n) => (n === "1" ? "1 percentage point" : `${n} percentage points`),
    showingFirstTruncated: (n) => `Showing first ${n} (truncated)`,
    totalItems: (n) => (n === 1 ? "1 item" : `${n} items`),
    swipeColsHint: (n) => ` · Swipe for all ${n} columns`,
    collapseRows: (n) => `Show first ${n}`,
    expandRows: (n) => `Show ${n} more`,
    collapseCards: (n) => `Show first ${n}`,
    expandCards: (n) => `Show ${n} more`,
    ungrouped: "Ungrouped",
    unknownDate: "Unknown date",
    timelineCount: (dayText, n) => `${dayText} (${n})`,
    calLess: "Less",
    calMore: "More",
    calWeekdays: ["Mon", "Wed", "Fri", "Sun"],
    calMonth: (m) => MONTHS_EN[m - 1] ?? String(m),
    daysDuration: (days) => (days === 1 ? "1d" : `${days}d`),
    spansOngoing: "Ongoing",
    chartTooFew: "Not enough data for a trend",
    chartBand: "Reference band",
    chartUndatedRows: (n) =>
      n === 1 ? "1 row has no date and is not drawn" : `${n} rows have no date and are not drawn`,
    chartEvenBars: (why) =>
      why === "same_date"
        ? "Some rows have the same date: bars are evenly spaced, not by date"
        : "The dates are too close together here: bars are evenly spaced, not by date",
    openPendingItem: (itemId) => `Open pending item ${itemId}`,
    marksSummary: (total, parts, partiallyDeletedOnly) => {
      if (partiallyDeletedOnly && total <= 0) return "Contains partly deleted data";
      const head = total === 1 ? "1 marked record" : `${total} marked records`;
      return parts.length > 0 ? `${head} (${parts.join(" · ")})` : head;
    },
    marksUncounted: "Includes disputed or unconfirmed data",
    marksBreakdown: {
      disputed: (n) => `${n} disputed`,
      awaiting: (n) => `${n} awaiting`,
      flagged: (n) => `${n} flagged`,
      premiseChanged: (n) => `${n} premise changed`,
      possiblyAffected: (n) => `${n} possibly affected`,
      partiallyDeleted: "partly deleted",
    },
    cancel: "Cancel",
    save: "Save layout",
    saving: "Saving…",
    dataAsOf: (time) => `Queried ${time}`,
    tablesChanged: (time, linked) =>
      `Tables used last changed ${time}${linked ? " (linked tables not included)" : ""}`,
    unchangedBadge: "Up to date",
    justUpdated: "Just updated",
    blocksChanged: (n) => `New data: ${n} ${n === 1 ? "block" : "blocks"} changed`,
    rowsWaiting: (n) => `Show ${n} changed ${n === 1 ? "row" : "rows"}`,
    refreshNow: "Refresh",
    paramsAria: "Artifact parameters",
    customRange: "Custom range",
    applyRange: "Apply",
    rangeInvalidOrder: "Start date must be on or before end date",
    rangeTooLong: (maxDays) => `Range cannot exceed ${maxDays} days`,
    layoutHint:
      "Only display settings (titles, block order, widths, visibility) can be changed here. Queries and parameters are edited by your agent.",
    specTitleLabel: "Page title",
    specDescLabel: "Description (optional)",
    blocksOrderHeading: "Blocks & layout",
    blockWidthLabel: "Width",
    blockTitleLabel: "Block title",
    blockNoteLabel: "Note",
    blockHide: "Hide",
    blockShow: "Show",
    blockHiddenTag: "Hidden",
    moveUp: "Up",
    moveDown: "Down",
    widthLabels: {
      full: "Full (12/12)",
      two_thirds: "Two-thirds (8/12)",
      half: "Half (6/12)",
      third: "Third (4/12)",
    },
    changeNoteLabel: "Revision note (optional)",
    changeNotePlaceholder: "e.g. Reordered KPI cards",
    noLayoutChanges: "No changes to save",
    reloadLatest: "Reload latest",
    tooManyLayoutChanges:
      "Too many changes to save at once. Undo some of them, save the rest, then make the others.",
    layoutReadOnly: (ui, service) =>
      `This page (${ui}) and the service (${service}) are different versions, so the layout can be viewed but not edited. Upgrade them to the same version to edit it.`,
  },
};

/** The texts of `locale`; one the components do not have (a host's mistake) gives English's. */
export function getStrings(locale: ViewerLocale): UiStrings {
  return STRINGS[locale] ?? STRINGS.en;
}

export function trimDecimal(n: number, digits = 1): string {
  return n.toFixed(digits).replace(/\.0+$/, "");
}

function numFmtLocale(locale: ViewerLocale): string {
  return locale === "en" ? "en-US" : "zh-CN";
}

function formatDurationMinutes(num: number, locale: ViewerLocale): string {
  const sign = num < 0 ? "-" : "";
  const abs = Math.abs(num);
  if (abs >= 60) {
    const rounded = Math.round(abs);
    const h = Math.floor(rounded / 60);
    const m = rounded % 60;
    if (locale === "en") return m > 0 ? `${sign}${h}h ${m}m` : `${sign}${h}h`;
    return m > 0 ? `${sign}${h}小时${m}分` : `${sign}${h}小时`;
  }
  const minsText = Number.isInteger(abs)
    ? abs.toLocaleString(numFmtLocale(locale))
    : trimDecimal(abs, 1);
  return locale === "en" ? `${sign}${minsText} min` : `${sign}${minsText}分`;
}

/**
 * Formats exact decimal text with grouping separators without passing huge values through IEEE-754 float.
 */
function formatDecimalTextSafe(raw: string): string {
  const trimmed = raw.trim();
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(trimmed);
  if (!match) return raw;
  const sign = match[1] ?? "";
  const intPart = match[2] ?? "0";
  const fracPart = match[3];
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  if (fracPart === undefined) return `${sign}${grouped}`;
  const cleanFrac = fracPart.replace(/0+$/, "");
  return cleanFrac === "" ? `${sign}${grouped}` : `${sign}${grouped}.${cleanFrac}`;
}

function isSafeFloatString(s: string): boolean {
  const digits = s.replace(/[^0-9]/g, "");
  return digits.length <= 15;
}

/**
 * Converts a date, datetime, or zoned_datetime value into a canonical `YYYY-MM-DD` key
 * in the local/slot time zone (never blindly slicing a UTC ISO string across midnight).
 */
export function toLocalDateKey(
  raw: string | number | boolean | null | undefined,
  colType?: ArtifactColumn["type"],
  timeZone?: string,
): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  // Zoned datetime with explicit numeric offset and no explicit target time zone keeps its zone date.
  if (
    timeZone === undefined &&
    colType === "zoned_datetime" &&
    /^(\d{4}-\d{2}-\d{2})T.*[+-]\d{2}:?\d{2}(\[[^\]]*\])?$/.test(trimmed)
  ) {
    return trimmed.slice(0, 10);
  }
  const dt = instantDate(trimmed);
  if (Number.isNaN(dt.getTime())) {
    const m = /^(\d{4}-\d{2}-\d{2})/.exec(trimmed);
    return m?.[1] ?? null;
  }
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      ...(timeZone !== undefined ? { timeZone } : {}),
    }).formatToParts(dt);
    const y = parts.find((p) => p.type === "year")?.value;
    const mo = parts.find((p) => p.type === "month")?.value;
    const d = parts.find((p) => p.type === "day")?.value;
    if (y !== undefined && mo !== undefined && d !== undefined) {
      return `${y}-${mo}-${d}`;
    }
  } catch {
    // Fallback to local Date getters below.
  }
  const y = dt.getFullYear();
  const mo = String(dt.getMonth() + 1).padStart(2, "0");
  const d = String(dt.getDate()).padStart(2, "0");
  return `${y}-${mo}-${d}`;
}

/** `MM-DD` as a day of any year. */
function monthDay(day: string, locale: ViewerLocale, month = false): string {
  return new Intl.DateTimeFormat(locale === "en" ? "en-US" : "zh-CN", {
    month: "short",
    ...(month ? {} : { day: "numeric" }),
    timeZone: "UTC",
  }).format(new Date(`2024-${day}T00:00:00Z`));
}

/** A calendar date (`YYYY-MM-DD`) written out in the reader's language, with its year. */
export function formatFullDate(dateKey: string, locale: ViewerLocale): string {
  const at = new Date(`${dateKey}T00:00:00Z`);
  if (Number.isNaN(at.getTime())) return dateKey;
  return new Intl.DateTimeFormat(locale === "en" ? "en-US" : "zh-CN", {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(at);
}

/** Returns true when a sequence of date/datetime values spans more than one calendar year. */
export function hasCrossYearDates(
  values: ReadonlyArray<string | number | boolean | null | undefined>,
  colType?: ArtifactColumn["type"],
  timeZone?: string,
): boolean {
  const years = new Set<string>();
  for (const v of values) {
    const key = toLocalDateKey(v, colType, timeZone);
    if (key !== null) {
      years.add(key.slice(0, 4));
      if (years.size > 1) return true;
    }
  }
  return false;
}

/** Formats a compact date/datetime label for chart axes, keeping the year when a series crosses years. */
export function formatAxisDate(
  raw: string | number | boolean | null | undefined,
  colType: ArtifactColumn["type"] | undefined,
  locale: ViewerLocale,
  includeYear: boolean,
  timeZone?: string,
): string {
  if (raw === null || raw === undefined) return "";
  const str = String(raw).trim();
  if (colType === "zoned_datetime" || /^\d{4}-\d{2}-\d{2}T/.test(str)) {
    const dt = instantDate(str);
    if (!Number.isNaN(dt.getTime())) {
      try {
        return new Intl.DateTimeFormat(locale === "en" ? "en-US" : "zh-CN", {
          ...(includeYear ? { year: "numeric" } : {}),
          month: "short",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
          ...(timeZone !== undefined ? { timeZone } : {}),
        }).format(dt);
      } catch {
        // Fallback below.
      }
    }
  }
  const dateKey = toLocalDateKey(str, colType, timeZone);
  if (dateKey !== null) {
    return includeYear ? dateKey : dateKey.slice(5);
  }
  return str;
}

/** Names the month of a date (`YYYY-MM-DD`) on an axis of months, with its year where the axis crosses years. */
export function formatAxisMonth(
  dateKey: string,
  locale: ViewerLocale,
  includeYear: boolean,
): string {
  return new Intl.DateTimeFormat(locale === "en" ? "en-US" : "zh-CN", {
    ...(includeYear ? { year: "numeric" } : {}),
    month: "short",
    timeZone: "UTC",
  }).format(new Date(`${dateKey}T00:00:00Z`));
}

/** Formats an epoch-ms tick on a time axis (e.g. scatter with date/datetime X). */
export function formatAxisTimestamp(
  ms: number,
  colType: ArtifactColumn["type"] | undefined,
  locale: ViewerLocale,
  includeYear: boolean,
  timeZone?: string,
): string {
  if (!Number.isFinite(ms)) return "";
  const dt = new Date(ms);
  const isInstant = colType === "zoned_datetime";
  try {
    return new Intl.DateTimeFormat(locale === "en" ? "en-US" : "zh-CN", {
      ...(includeYear ? { year: "numeric" } : {}),
      month: "short",
      day: "numeric",
      ...(isInstant ? { hour: "2-digit", minute: "2-digit", hour12: false } : {}),
      ...(timeZone !== undefined ? { timeZone } : {}),
    }).format(dt);
  } catch {
    return dt.toISOString().slice(0, 10);
  }
}

/**
 * Whether a value is an instant of a `timestamptz` column, which a result gives as `unknown` with
 * RFC 3339 instants in UTC (03-data-model/11-restricted-sql «The type of a result column»).
 */
export function isUnknownInstant(
  val: string | number | boolean | null | undefined,
  col: ArtifactColumn | undefined,
): boolean {
  return (
    col?.type === "unknown" &&
    typeof val === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(val) &&
    !Number.isNaN(Date.parse(val))
  );
}

/** Whether a value of a column is an instant: of a `zoned_datetime` column, or an `unknown` one's. */
export const isInstantValue = (
  val: string | number | boolean | null | undefined,
  col: ArtifactColumn | undefined,
): val is string =>
  isUnknownInstant(val, col) ||
  (col?.type === "zoned_datetime" &&
    typeof val === "string" &&
    !Number.isNaN(instantDate(val).getTime()));

export function formatValue(
  val: string | number | boolean | null | undefined,
  col?: ShownColumn,
  opts?: { compact?: boolean; locale?: ViewerLocale; includeYear?: boolean },
): string {
  const loc = normalizeLocale(opts?.locale);
  const s = STRINGS[loc];
  if (val === null || val === undefined) return s.noRecords;
  if (typeof val === "boolean") return val ? s.yes : s.no;
  const compact = opts?.compact ?? true;
  const includeYear = opts?.includeYear ?? false;
  const unit = col?.unit;
  const isNumericType =
    col !== undefined &&
    (col.type === "integer" || col.type === "decimal" || col.type === "quantity");

  if (typeof val === "string" && isNumericType && !isSafeFloatString(val)) {
    const text = formatDecimalTextSafe(val);
    if (unit === "CNY") return text.startsWith("-") ? `-¥${text.slice(1)}` : `¥${text}`;
    if (unit === "%") return `${text}%`;
    return unit ? `${text} ${unit}` : text;
  }

  const num = typeof val === "number" ? val : isNumericType ? Number(val) : Number.NaN;
  const numLoc = numFmtLocale(loc);

  if (!Number.isNaN(num) && (typeof val === "number" || isNumericType)) {
    if (unit === "CNY") {
      const sign = num < 0 ? "-" : "";
      const abs = Math.abs(num);
      if (compact) {
        if (loc === "en") {
          if (abs >= 1_000_000) return `${sign}¥${trimDecimal(abs / 1_000_000, 1)}M`;
          if (abs >= 10_000) return `${sign}¥${trimDecimal(abs / 1_000, 1)}k`;
        } else if (abs >= 10_000) {
          return `${sign}¥${trimDecimal(abs / 10_000, 1)}万`;
        }
      }
      return `${sign}¥${abs.toLocaleString(numLoc, { maximumFractionDigits: 2 })}`;
    }
    if (unit === "min") return formatDurationMinutes(num, loc);
    if (unit === "%") return `${num.toLocaleString(numLoc, { maximumFractionDigits: 1 })}%`;
    const formatted = num.toLocaleString(numLoc, { maximumFractionDigits: 2 });
    return unit ? `${formatted} ${unit}` : formatted;
  }

  if (col?.type === "date" && typeof val === "string" && /^\d{4}-\d{2}-\d{2}$/.test(val)) {
    const parts = val.split("-");
    const yearStr = parts[0] ?? "";
    const monthNum = Number(parts[1]);
    const dayNum = Number(parts[2]);
    if (loc === "en") {
      const md = `${MONTHS_EN[monthNum - 1] ?? parts[1]} ${dayNum}`;
      return includeYear ? `${md}, ${yearStr}` : md;
    }
    return includeYear ? `${yearStr}年${monthNum}月${dayNum}日` : `${monthNum}月${dayNum}日`;
  }

  if (col?.type === "zoned_datetime" && typeof val === "string" && val.trim() !== "") {
    return formatInstantShort(val, loc, {
      includeYear,
      ...(col?.timeZone !== undefined ? { timeZone: col.timeZone } : {}),
    });
  }

  if (isUnknownInstant(val, col))
    return formatInstantShort(String(val), loc, {
      includeYear: opts?.includeYear ?? true,
      ...(col?.timeZone !== undefined ? { timeZone: col.timeZone } : {}),
    });

  return String(val);
}

/** The whole of an instant: to the second, with the zone's offset at that instant. */
export function formatInstantFull(iso: string, given: ViewerLocale, timeZone?: string): string {
  const at = instantDate(iso);
  if (Number.isNaN(at.getTime())) return iso;
  return new Intl.DateTimeFormat(normalizeLocale(given) === "en" ? "en-US" : "zh-CN", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
    timeZoneName: "shortOffset",
    ...(timeZone !== undefined ? { timeZone } : {}),
  }).format(at);
}

/** A value used as a label (a title, a group, a stage): as it is, an instant as a time; `none` for no value. */
export const labelText = (
  val: string | number | boolean | null | undefined,
  col: ShownColumn | undefined,
  none: string,
  locale: ViewerLocale,
): string => (isInstantValue(val, col) ? formatValue(val, col, { locale }) : String(val ?? none));

/** What a value's hover text says: `shown`, or the whole of an instant. */
export const hoverText = (
  val: string | number | boolean | null | undefined,
  col: ShownColumn | undefined,
  shown: string,
  locale: ViewerLocale,
): string => (isInstantValue(val, col) ? formatInstantFull(val, locale, col?.timeZone) : shown);

/** The hover text of a value shown whole but for an instant, which it completes. */
export const instantHover = (
  val: string | number | boolean | null | undefined,
  col: ShownColumn | undefined,
  locale: ViewerLocale,
): string | undefined =>
  isInstantValue(val, col) ? formatInstantFull(val, locale, col?.timeZone) : undefined;

/**
 * The difference of two values of a column, above 0, with the column's unit. Of percentages it is in
 * percentage points, not to be read as a share; one that would round to 0 is written in full.
 */
export function formatDifference(
  amount: string,
  col: ShownColumn | undefined,
  locale: ViewerLocale,
): string {
  const { unit, ...plain } = col ?? { name: "", type: "decimal" as const };
  const say = (text: string) => (/[1-9]/.test(text) ? text : undefined);
  if (unit === "%")
    return getStrings(locale).percentagePoints(
      say(formatValue(amount, plain, { locale })) ?? amount,
    );
  return (
    say(formatValue(amount, col ?? plain, { locale })) ??
    (unit === "CNY" ? `¥${amount}` : unit === undefined ? amount : `${amount} ${unit}`)
  );
}

/** Splits a KPI value into main display text + optional muted unit suffix. */
export function formatValueParts(
  val: string | number | boolean | null | undefined,
  col?: ShownColumn,
  given: ViewerLocale = "en",
): { main: string; unit?: string } {
  const locale = normalizeLocale(given);
  const s = STRINGS[locale];
  if (val === null || val === undefined) return { main: s.noRecords };
  const unit = col?.unit;
  const isNumericType =
    col !== undefined &&
    (col.type === "integer" || col.type === "decimal" || col.type === "quantity");

  if (typeof val === "string" && isNumericType && !isSafeFloatString(val)) {
    const text = formatDecimalTextSafe(val);
    if (unit === "CNY") return { main: text.startsWith("-") ? `-¥${text.slice(1)}` : `¥${text}` };
    if (unit === "%") return { main: text, unit: "%" };
    return unit ? { main: text, unit } : { main: text };
  }

  const num = typeof val === "number" ? val : isNumericType ? Number(val) : Number.NaN;
  const numLoc = numFmtLocale(locale);

  if (!Number.isNaN(num) && (typeof val === "number" || isNumericType)) {
    if (unit === "CNY") {
      const sign = num < 0 ? "-" : "";
      const abs = Math.abs(num);
      if (locale === "en") {
        if (abs >= 1_000_000)
          return { main: `${sign}¥${trimDecimal(abs / 1_000_000, 1)}`, unit: "M" };
        if (abs >= 10_000) return { main: `${sign}¥${trimDecimal(abs / 1_000, 1)}`, unit: "k" };
      } else if (abs >= 10_000) {
        return { main: `${sign}¥${trimDecimal(abs / 10_000, 1)}`, unit: "万" };
      }
      return { main: `${sign}¥${abs.toLocaleString(numLoc, { maximumFractionDigits: 2 })}` };
    }
    if (unit === "min") {
      if (locale === "en" && Math.abs(num) < 60) {
        const sign = num < 0 ? "-" : "";
        const abs = Math.abs(num);
        const minsText = Number.isInteger(abs) ? abs.toLocaleString(numLoc) : trimDecimal(abs, 1);
        return { main: `${sign}${minsText}`, unit: "min" };
      }
      return { main: formatDurationMinutes(num, locale) };
    }
    if (unit === "%") {
      return { main: num.toLocaleString(numLoc, { maximumFractionDigits: 1 }), unit: "%" };
    }
    const formatted = num.toLocaleString(numLoc, { maximumFractionDigits: 2 });
    return unit ? { main: formatted, unit } : { main: formatted };
  }
  return { main: formatValue(val, col, { locale }) };
}

export function formatInstantShort(
  iso: string,
  locale: ViewerLocale,
  opts?: { includeYear?: boolean; timeZone?: string },
): string {
  if (!iso) return "";
  const includeYear = opts?.includeYear ?? false;
  const dt = instantDate(iso);
  if (!Number.isNaN(dt.getTime())) {
    try {
      return new Intl.DateTimeFormat(locale === "en" ? "en-US" : "zh-CN", {
        ...(includeYear ? { year: "numeric" } : {}),
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        ...(opts?.timeZone !== undefined ? { timeZone: opts.timeZone } : {}),
      }).format(dt);
    } catch {
      // Fallback below.
    }
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})/.exec(iso);
  if (m) {
    const yearStr = m[1] ?? "";
    const monthNum = Number(m[2]);
    const dayNum = Number(m[3]);
    if (locale === "en") {
      const md = `${MONTHS_EN[monthNum - 1] ?? m[2]} ${dayNum}`;
      return includeYear ? `${md}, ${yearStr}, ${m[4]}` : `${md}, ${m[4]}`;
    }
    return includeYear
      ? `${yearStr}年${monthNum}月${dayNum}日 ${m[4]}`
      : `${monthNum}月${dayNum}日 ${m[4]}`;
  }
  return iso;
}

export function formatTimeOnly(date: Date, locale: ViewerLocale): string {
  try {
    return new Intl.DateTimeFormat(locale === "en" ? "en-US" : "zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).format(date);
  } catch {
    return date.toTimeString().slice(0, 8);
  }
}

export function makeAxisFormatter(maxAbs: number, locale: ViewerLocale): (v: number) => string {
  if (locale === "en") {
    if (maxAbs >= 1_000_000) {
      return (v) =>
        v === 0 ? "0" : `${v < 0 ? "-" : ""}${trimDecimal(Math.abs(v) / 1_000_000, 1)}M`;
    }
    if (maxAbs >= 1_000) {
      return (v) => (v === 0 ? "0" : `${v < 0 ? "-" : ""}${trimDecimal(Math.abs(v) / 1_000, 1)}k`);
    }
  } else {
    if (maxAbs >= 10_000) {
      return (v) =>
        v === 0 ? "0" : `${v < 0 ? "-" : ""}${trimDecimal(Math.abs(v) / 10_000, 1)}万`;
    }
    if (maxAbs >= 1_000) {
      return (v) => (v === 0 ? "0" : `${v < 0 ? "-" : ""}${trimDecimal(Math.abs(v) / 1_000, 1)}k`);
    }
  }
  return (v) => {
    if (v === 0) return "0";
    if (Number.isInteger(v)) return `${v}`;
    return trimDecimal(v, 1);
  };
}

/** Formats numeric axis ticks carrying well-known inline units (CNY, %, min) or compact scaled numbers. */
export function makeValueAxisFormatter(
  maxAbs: number,
  col: ArtifactColumn | undefined,
  locale: ViewerLocale,
): (v: number) => string {
  const unit = col?.unit;
  const base = makeAxisFormatter(maxAbs, locale);
  if (unit === "CNY") {
    return (v) => {
      if (v === 0) return "¥0";
      const s = base(Math.abs(v));
      return v < 0 ? `-¥${s}` : `¥${s}`;
    };
  }
  if (unit === "%") {
    return (v) => `${base(v)}%`;
  }
  if (unit === "min") {
    return (v) => formatDurationMinutes(v, locale);
  }
  return base;
}

/** `marked`: of a shared Artifact, that there is disputed or awaiting data, with no number given. */
export type MarksSummaryInput =
  | (NonNullable<SqlResult["marks_summary"]> & { marked?: true })
  | undefined;

export interface NormalizedMarks {
  readonly disputed: number;
  readonly awaiting: number;
  readonly flagged: number;
  readonly premiseChanged: number;
  readonly possiblyAffected: number;
  readonly partiallyDeleted: boolean;
  readonly marked?: true;
  readonly items: readonly string[];
  readonly total: number;
}

/**
 * Normalizes `QueryOutcome.marks_summary` strictly per 04-contract-types.md §4.4:
 * `InputMarks & { possibly_affected?: number; partially_deleted?: true }`.
 */
export function normalizeMarks(marks: MarksSummaryInput | undefined): NormalizedMarks | null {
  if (!marks) return null;
  const disputed = marks.disputed || 0;
  const awaiting = marks.awaiting || 0;
  const flagged = marks.flagged || 0;
  const premiseChanged = marks.premise_changed || 0;
  const possiblyAffected = marks.possibly_affected || 0;
  const partiallyDeleted = Boolean(marks.partially_deleted);
  const items = Array.isArray(marks.items) ? marks.items : [];
  const countSum = disputed + awaiting + flagged + premiseChanged + possiblyAffected;
  const total = countSum > 0 ? countSum : items.length;
  if (total <= 0 && !partiallyDeleted && marks.marked !== true) return null;
  return {
    disputed,
    awaiting,
    flagged,
    premiseChanged,
    possiblyAffected,
    partiallyDeleted,
    ...(marks.marked === true ? { marked: true as const } : {}),
    items,
    total,
  };
}
