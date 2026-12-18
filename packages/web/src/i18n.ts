// Localization, human-readable value formatting, and strict #607 marks_summary helpers.
// All formatted output is plain text (never HTML or Markdown).

import type { ArtifactColumn, DateRangePreset, SqlResult } from "@fluxvita/saveslot-contract";

export type ViewerLocale = "en" | "zh-CN";

export function normalizeLocale(input?: string | null): ViewerLocale {
  if (input?.toLowerCase().startsWith("zh")) return "zh-CN";
  return "en";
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

export interface ViewerStrings {
  // Shell & Navigation
  appTitle: string;
  navArtifacts: string;
  backToList: string;
  modeLocal: string;
  modeServer: string;
  signOut: string;
  signingOut: string;
  help: string;
  themeLight: string;
  themeDark: string;
  toggleTheme: string;
  toggleLanguage: string;
  moreActions: string;
  loading: string;
  retry: string;
  cancel: string;
  close: string;
  save: string;
  saving: string;

  // Auth & Errors
  signedOutTitle: string;
  sessionExpiredNote: string;
  signInBtn: string;
  signingInRedirect: string;
  localSignedOutDesc: string;
  localOpenCmd: string;
  codeUsedTitle: string;
  codeUsedLocalDesc: string;
  codeUsedServerDesc: string;
  codeInvalidTitle: string;
  codeInvalidDesc: (reason?: string) => string;
  restartSignIn: string;
  originErrorTitle: string;
  originErrorDesc: string;
  genericErrorTitle: string;
  notFoundTitle: string;
  notFoundDesc: string;

  // Artifact List
  listHeading: string;
  listSubtitle: string;
  searchPlaceholder: string;
  allSlots: string;
  emptyListTitle: string;
  emptyListDesc: string;
  emptySearchTitle: string;
  emptySearchDesc: string;
  healthOk: string;
  healthBroken: string;
  healthSourceRemoved: string;
  revBadge: (rev: number) => string;
  updatedByAt: (actor: string, time: string) => string;
  slotLabel: (slot: string) => string;
  slotShort: (index: number, tail: string) => string;

  // Artifact Detail Controls
  dataAsOf: (time: string) => string;
  lastChecked: (time: string) => string;
  unchangedBadge: string;
  refreshNow: string;
  refreshing: string;
  autoRefreshLabel: string;
  autoRefreshOff: string;
  autoRefreshSeconds: (sec: number) => string;
  autoRefreshMinutes: (min: number) => string;
  paramsAria: string;
  customRange: string;
  applyRange: string;
  rangeInvalidOrder: string;
  rangeTooLong: (maxDays: number) => string;
  editLayout: string;
  revisions: string;
  healthCheck: string;
  deleteArtifact: string;
  hiddenBlocksNotice: (n: number) => string;

  // Layout Editor Drawer
  layoutTitle: string;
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
  layoutSaved: string;
  conflictReloadMsg: string;
  reloadLatest: string;
  queriesNeedAgentMsg: string;

  // Revisions Drawer
  revisionsTitle: string;
  revisionsHint: string;
  currentRevTag: string;
  restoreBtn: string;
  restoring: string;
  restoreConfirm: (rev: number) => string;
  restoreBlockedQueryDiff: string;
  restoreDone: (rev: number) => string;
  loadMoreRevisions: string;
  noRevisions: string;

  // Health Drawer
  healthTitle: string;
  recheckHealth: string;
  checkingHealth: string;
  healthOkSummary: string;
  healthBrokenSummary: string;
  healthSourceRemovedSummary: string;
  affectedBlocks: (blocks: string[]) => string;
  noProblemsListed: string;

  // Delete Modal
  deleteTitle: string;
  deleteWarning: (title: string, revCount: number) => string;
  deleteConfirmBtn: string;
  deleting: string;

  // Block Renderer Strings
  noRecords: string;
  yes: string;
  no: string;
  sourceRemoved: string;
  skippedTimeout: string;
  blockUnavailable: string;
  unknownBlock: (type: string) => string;
  scalarMultiRowReason: string;
  sectionDefault: string;
  insightDefault: string;
  agentInsight: string;
  writtenAt: (t: string) => string;
  staleSuffix: string;
  staleShort: string;
  basedOn: (qs: string[]) => string;
  expandInsight: string;
  collapseInsight: string;
  truncatedBadge: string;
  truncatedResponseSize: string;
  donutTruncated: string;
  totalLabel: string;
  untitled: string;
  otherN: (n: number) => string;
  targetPrefix: (val: string) => string;
  goalOver: (pct: number) => string;
  goalMetPct: (pct: number) => string;
  goalMet: string;
  goalGap: (gap: string) => string;
  showingFirstTruncated: (n: number) => string;
  totalItems: (n: number) => string;
  swipeColsHint: (n: number) => string;
  collapseRows: (n: number) => string;
  expandRows: (n: number) => string;
  collapseCards: (n: number) => string;
  expandCards: (n: number) => string;
  showingLatestTimeline: (n: number) => string;
  moreItems: (n: number) => string;
  ungrouped: string;
  unknownDate: string;
  timelineCount: (dayText: string, n: number) => string;
  calLess: string;
  calMore: string;
  calWeekdays: readonly [string, string, string, string];
  calMonth: (month1to12: number) => string;
  daysDuration: (days: number) => string;
  spansOngoing: string;
  marksSummary: (total: number, parts: string[], partiallyDeletedOnly?: boolean) => string;
  marksBreakdown: {
    disputed: (n: number) => string;
    awaiting: (n: number) => string;
    flagged: (n: number) => string;
    premiseChanged: (n: number) => string;
    possiblyAffected: (n: number) => string;
    partiallyDeleted: string;
  };
}

const STRINGS: Record<ViewerLocale, ViewerStrings> = {
  "zh-CN": {
    appTitle: "SaveSlot",
    navArtifacts: "页面",
    backToList: "返回列表",
    modeLocal: "本地模式",
    modeServer: "服务模式",
    signOut: "退出登录",
    signingOut: "正在退出…",
    help: "帮助",
    themeLight: "浅色",
    themeDark: "暗色",
    toggleTheme: "切换明暗主题",
    toggleLanguage: "切换中英文",
    moreActions: "更多操作",
    loading: "加载中…",
    retry: "重试",
    cancel: "取消",
    close: "关闭",
    save: "保存布局",
    saving: "保存中…",

    signedOutTitle: "尚未登录或会话已过期",
    sessionExpiredNote: "当前会话已失效，请重新登录以继续查看你的页面。",
    signInBtn: "前往登录",
    signingInRedirect: "正在跳转登录…",
    localSignedOutDesc: "本地查看需要一次性访问码，请在终端重新运行以下命令打开：",
    localOpenCmd: "saveslot open",
    codeUsedTitle: "此访问码已被使用",
    codeUsedLocalDesc:
      "该一次性码已被兑换过，首次兑换产生的会话也已自动作废。请重新运行 saveslot open，并确认本机是否有其他用户同时访问。",
    codeUsedServerDesc: "该一次性登录码已被使用，原会话已作废。请重新发起登录。",
    codeInvalidTitle: "访问码无效或已过期",
    codeInvalidDesc: (reason) =>
      reason === "expired"
        ? "一次性访问码已超过 60 秒有效期，请重新获取。"
        : reason === "login_ended"
          ? "原登录状态已结束，请重新登录。"
          : "无法验证本次访问码，请重新发起打开或登录流程。",
    restartSignIn: "重新登录",
    originErrorTitle: "请求来源被拒绝",
    originErrorDesc: "请通过正确的查看器地址打开本页面，不要跨站或改写 Host 访问。",
    genericErrorTitle: "暂时无法加载",
    notFoundTitle: "找不到该页面",
    notFoundDesc: "这个页面可能已被删除，或当前账号无权访问。",

    listHeading: "我的页面",
    listSubtitle: "由 Agent 为你生成的实时数据视图，随数据写入自动更新。",
    searchPlaceholder: "搜索页面标题…",
    allSlots: "全部空间",
    emptyListTitle: "还没有任何页面",
    emptyListDesc: "可以在对话中让你的 Agent 基于已有数据帮你创建一个可视化页面。",
    emptySearchTitle: "没有匹配的页面",
    emptySearchDesc: "试试清空搜索关键词或切换空间筛选。",
    healthOk: "正常",
    healthBroken: "查询异常",
    healthSourceRemoved: "来源已删除",
    revBadge: (rev) => `版本 ${rev}`,
    updatedByAt: (actor, time) => `${actor} · 更新于 ${time}`,
    slotLabel: (slot) => `空间 ${slot}`,
    slotShort: (index, tail) => `空间 ${index} (···${tail})`,

    dataAsOf: (time) => `数据截至 ${time}`,
    lastChecked: (time) => `刚检查于 ${time}`,
    unchangedBadge: "已是最新",
    refreshNow: "立即刷新",
    refreshing: "刷新中…",
    autoRefreshLabel: "自动刷新",
    autoRefreshOff: "关闭",
    autoRefreshSeconds: (sec) => `每 ${sec} 秒`,
    autoRefreshMinutes: (min) => `每 ${min} 分钟`,
    paramsAria: "页面筛选参数",
    customRange: "自定义日期",
    applyRange: "应用",
    rangeInvalidOrder: "开始日期不能晚于结束日期",
    rangeTooLong: (maxDays) => `日期跨度不能超过 ${maxDays} 天`,
    editLayout: "调整版式",
    revisions: "历史版本",
    healthCheck: "健康检查",
    deleteArtifact: "删除",
    hiddenBlocksNotice: (n) => `已隐藏 ${n} 个区块，可在「调整版式」中重新显示`,

    layoutTitle: "调整页面版式",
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
    layoutSaved: "版式已保存",
    conflictReloadMsg: "页面已有更新版本，请先加载最新内容再保存。",
    reloadLatest: "加载最新版",
    queriesNeedAgentMsg: "网页端只能调整展示版式，涉及查询或参数的改动请交给你的 Agent 完成。",

    revisionsTitle: "历史版本",
    revisionsHint: "仅可恢复与当前版本查询部分一致的历史修订；若查询已变，请让 Agent 协助恢复。",
    currentRevTag: "当前版本",
    restoreBtn: "恢复此版本",
    restoring: "恢复中…",
    restoreConfirm: (rev) => `确定恢复到版本 ${rev} 吗？这会生成一条新的当前修订。`,
    restoreBlockedQueryDiff: "查询部分与当前版本不同，需由 Agent 恢复",
    restoreDone: (rev) => `已恢复并生成版本 ${rev}`,
    loadMoreRevisions: "加载更多版本",
    noRevisions: "暂无历史版本记录",

    healthTitle: "页面健康状态",
    recheckHealth: "重新检查",
    checkingHealth: "检查中…",
    healthOkSummary: "所有查询与区块绑定均正常。",
    healthBrokenSummary: "部分查询或字段已失效，需要由你的 Agent 根据下方明细修复。",
    healthSourceRemovedSummary: "该页面依赖的数据空间已被移除，无法继续读取数据。",
    affectedBlocks: (blocks) => `受影响区块：${blocks.join("、")}`,
    noProblemsListed: "未返回具体异常明细。",

    deleteTitle: "删除页面",
    deleteWarning: (title, revCount) =>
      `确定永久删除「${title}」及其全部 ${revCount} 个历史版本吗？删除后无法撤销（不会影响原始数据表）。`,
    deleteConfirmBtn: "确认删除",
    deleting: "删除中…",

    noRecords: "暂无记录",
    yes: "是",
    no: "否",
    sourceRemoved: "数据来源已删除",
    skippedTimeout: "查询超时已跳过",
    blockUnavailable: "该区块暂不可用",
    unknownBlock: (type) => `这个区块需要更新（未知类型：${type}）`,
    scalarMultiRowReason: "标量查询返回了多行",
    sectionDefault: "分节",
    insightDefault: "解读",
    agentInsight: "Agent 解读",
    writtenAt: (t) => `写于 ${t}`,
    staleSuffix: " · 之后数据有更新",
    staleShort: "数据已更新",
    basedOn: (qs) => `依据查询：${qs.join("、")}`,
    expandInsight: "展开",
    collapseInsight: "收起",
    truncatedBadge: "已截断",
    truncatedResponseSize: "结果过大，仅展示部分数据",
    donutTruncated: "数据过多，无法完整显示占比",
    totalLabel: "总计",
    untitled: "未命名",
    otherN: (n) => `其他（${n} 项）`,
    targetPrefix: (val) => `目标 ${val}`,
    goalOver: (pct) => `超出 ${pct}%`,
    goalMetPct: (pct) => `达标 ${pct}%`,
    goalMet: "已达标",
    goalGap: (gap) => `还差 ${gap}`,
    showingFirstTruncated: (n) => `仅显示前 ${n} 项（已截断）`,
    totalItems: (n) => `共 ${n} 项`,
    swipeColsHint: (n) => ` · 左右滑动查看全部 ${n} 列`,
    collapseRows: (n) => `收起至前 ${n} 行`,
    expandRows: (n) => `展开其余 ${n} 行`,
    collapseCards: (n) => `收起至前 ${n} 项`,
    expandCards: (n) => `展开其余 ${n} 项`,
    showingLatestTimeline: (n) => `仅显示前 ${n} 条记录`,
    moreItems: (n) => `还有 ${n} 项`,
    ungrouped: "未分组",
    unknownDate: "未知日期",
    timelineCount: (dayText, n) => `${dayText}（${n} 条）`,
    calLess: "少",
    calMore: "多",
    calWeekdays: ["一", "三", "五", "日"],
    calMonth: (m) => `${m}月`,
    daysDuration: (days) => `${days}天`,
    spansOngoing: "至今",
    marksSummary: (total, parts, partiallyDeletedOnly) => {
      if (partiallyDeletedOnly && total <= 0) return "包含部分已删除的数据";
      return parts.length > 0
        ? `含 ${total} 条有争议或待确认的数据（${parts.join(" · ")}）`
        : `含 ${total} 条有争议或待确认的数据`;
    },
    marksBreakdown: {
      disputed: (n) => `${n} 冲突`,
      awaiting: (n) => `${n} 待确认`,
      flagged: (n) => `${n} 疑似重复`,
      premiseChanged: (n) => `${n} 前提已变`,
      possiblyAffected: (n) => `${n} 可能受影响`,
      partiallyDeleted: "部分已删除",
    },
  },
  en: {
    appTitle: "SaveSlot",
    navArtifacts: "Artifacts",
    backToList: "All Artifacts",
    modeLocal: "Local",
    modeServer: "Server",
    signOut: "Sign out",
    signingOut: "Signing out…",
    help: "Help",
    themeLight: "Light",
    themeDark: "Dark",
    toggleTheme: "Switch theme",
    toggleLanguage: "Switch language",
    moreActions: "More actions",
    loading: "Loading…",
    retry: "Retry",
    cancel: "Cancel",
    close: "Close",
    save: "Save layout",
    saving: "Saving…",

    signedOutTitle: "Sign in required",
    sessionExpiredNote:
      "Your web session is missing or has expired. Sign in to view your Artifacts.",
    signInBtn: "Sign in",
    signingInRedirect: "Redirecting to sign in…",
    localSignedOutDesc:
      "Opening the local viewer requires a fresh one-time link. Run this command in your terminal:",
    localOpenCmd: "saveslot open",
    codeUsedTitle: "This one-time code has already been used",
    codeUsedLocalDesc:
      "The code was already redeemed, and the session created from the first redemption has been voided. Run saveslot open again and check whether other users are active on this machine.",
    codeUsedServerDesc:
      "This sign-in code was already redeemed, and its original session has been voided. Start sign-in again.",
    codeInvalidTitle: "Sign-in code invalid or expired",
    codeInvalidDesc: (reason) =>
      reason === "expired"
        ? "One-time codes expire after 60 seconds. Request a new one to continue."
        : reason === "login_ended"
          ? "The underlying login has ended. Please sign in again."
          : "This code could not be verified. Please start again.",
    restartSignIn: "Sign in again",
    originErrorTitle: "Request origin refused",
    originErrorDesc: "Open the viewer directly from its configured origin.",
    genericErrorTitle: "Unable to load",
    notFoundTitle: "Artifact not found",
    notFoundDesc: "This Artifact may have been deleted, or your account cannot access it.",

    listHeading: "Artifacts",
    listSubtitle: "Live views built by your agents, refreshed as your data changes.",
    searchPlaceholder: "Filter by title…",
    allSlots: "All slots",
    emptyListTitle: "No Artifacts yet",
    emptyListDesc: "Ask your agent to build a live page from your slot data.",
    emptySearchTitle: "No matching Artifacts",
    emptySearchDesc: "Clear the search box or pick another slot.",
    healthOk: "Healthy",
    healthBroken: "Needs repair",
    healthSourceRemoved: "Source removed",
    revBadge: (rev) => `Rev ${rev}`,
    updatedByAt: (actor, time) => `${actor} · Updated ${time}`,
    slotLabel: (slot) => `Slot ${slot}`,
    slotShort: (index, tail) => `Slot ${index} (···${tail})`,

    dataAsOf: (time) => `Data as of ${time}`,
    lastChecked: (time) => `Checked ${time}`,
    unchangedBadge: "Up to date",
    refreshNow: "Refresh",
    refreshing: "Refreshing…",
    autoRefreshLabel: "Auto-refresh",
    autoRefreshOff: "Off",
    autoRefreshSeconds: (sec) => `Every ${sec}s`,
    autoRefreshMinutes: (min) => `Every ${min}m`,
    paramsAria: "Artifact parameters",
    customRange: "Custom range",
    applyRange: "Apply",
    rangeInvalidOrder: "Start date must be on or before end date",
    rangeTooLong: (maxDays) => `Range cannot exceed ${maxDays} days`,
    editLayout: "Edit layout",
    revisions: "Revisions",
    healthCheck: "Health",
    deleteArtifact: "Delete",
    hiddenBlocksNotice: (n) =>
      n === 1
        ? "1 block hidden — open Edit layout to show it"
        : `${n} blocks hidden — open Edit layout to show them`,

    layoutTitle: "Adjust layout",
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
    layoutSaved: "Layout saved",
    conflictReloadMsg: "A newer revision exists. Reload the latest version before saving.",
    reloadLatest: "Reload latest",
    queriesNeedAgentMsg:
      "The web viewer only edits display layout. Ask your agent to update queries or parameters.",

    revisionsTitle: "Revisions",
    revisionsHint:
      "You can restore revisions whose queries and parameters match the current revision. Ask your agent to restore earlier query changes.",
    currentRevTag: "Current",
    restoreBtn: "Restore",
    restoring: "Restoring…",
    restoreConfirm: (rev) =>
      `Restore revision ${rev}? This creates a new revision with that layout.`,
    restoreBlockedQueryDiff: "Query part differs — ask your agent to restore",
    restoreDone: (rev) => `Restored as revision ${rev}`,
    loadMoreRevisions: "Load older revisions",
    noRevisions: "No revisions found",

    healthTitle: "Artifact health",
    recheckHealth: "Recheck",
    checkingHealth: "Checking…",
    healthOkSummary: "All queries and block bindings are healthy.",
    healthBrokenSummary:
      "One or more queries or bindings failed. Share these details with your agent to fix.",
    healthSourceRemovedSummary:
      "The referenced slot has been removed, so this Artifact can no longer evaluate.",
    affectedBlocks: (blocks) => `Affected blocks: ${blocks.join(", ")}`,
    noProblemsListed: "No individual problems reported.",

    deleteTitle: "Delete Artifact",
    deleteWarning: (title, revCount) =>
      `Permanently delete "${title}" and all ${revCount} revision(s)? This cannot be undone (your slot data is not touched).`,
    deleteConfirmBtn: "Delete permanently",
    deleting: "Deleting…",

    noRecords: "No record yet",
    yes: "Yes",
    no: "No",
    sourceRemoved: "Source removed",
    skippedTimeout: "Skipped (timed out)",
    blockUnavailable: "Block unavailable",
    unknownBlock: (type) => `Update required (unknown block: ${type})`,
    scalarMultiRowReason: "Scalar query returned multiple rows",
    sectionDefault: "Section",
    insightDefault: "Insight",
    agentInsight: "Agent insight",
    writtenAt: (t) => `Written ${t}`,
    staleSuffix: " · Updated since",
    staleShort: "Data updated",
    basedOn: (qs) => `Based on: ${qs.join(", ")}`,
    expandInsight: "Expand",
    collapseInsight: "Collapse",
    truncatedBadge: "Truncated",
    truncatedResponseSize: "The result is too large; only part of it is shown",
    donutTruncated: "Too many records to show proportions accurately",
    totalLabel: "Total",
    untitled: "Untitled",
    otherN: (n) => `Other (${n})`,
    targetPrefix: (val) => `Target ${val}`,
    goalOver: (pct) => `Over ${pct}%`,
    goalMetPct: (pct) => `${pct}%`,
    goalMet: "On target",
    goalGap: (gap) => `${gap} left`,
    showingFirstTruncated: (n) => `Showing first ${n} (truncated)`,
    totalItems: (n) => (n === 1 ? "1 item" : `${n} items`),
    swipeColsHint: (n) => ` · Swipe for all ${n} columns`,
    collapseRows: (n) => `Show first ${n}`,
    expandRows: (n) => `Show ${n} more`,
    collapseCards: (n) => `Show first ${n}`,
    expandCards: (n) => `Show ${n} more`,
    showingLatestTimeline: (n) => `Showing latest ${n} records`,
    moreItems: (n) => `+${n} more`,
    ungrouped: "Ungrouped",
    unknownDate: "Unknown date",
    timelineCount: (dayText, n) => `${dayText} (${n})`,
    calLess: "Less",
    calMore: "More",
    calWeekdays: ["Mon", "Wed", "Fri", "Sun"],
    calMonth: (m) => MONTHS_EN[m - 1] ?? String(m),
    daysDuration: (days) => (days === 1 ? "1d" : `${days}d`),
    spansOngoing: "Ongoing",
    marksSummary: (total, parts, partiallyDeletedOnly) => {
      if (partiallyDeletedOnly && total <= 0) return "Contains partly deleted data";
      const head = total === 1 ? "1 marked record" : `${total} marked records`;
      return parts.length > 0 ? `${head} (${parts.join(" · ")})` : head;
    },
    marksBreakdown: {
      disputed: (n) => `${n} disputed`,
      awaiting: (n) => `${n} awaiting`,
      flagged: (n) => `${n} flagged`,
      premiseChanged: (n) => `${n} premise changed`,
      possiblyAffected: (n) => `${n} possibly affected`,
      partiallyDeleted: "partly deleted",
    },
  },
};

export function getStrings(locale: ViewerLocale): ViewerStrings {
  return STRINGS[locale];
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
    /^(\d{4}-\d{2}-\d{2})T.*[+-]\d{2}:?\d{2}$/.test(trimmed)
  ) {
    return trimmed.slice(0, 10);
  }
  const dt = new Date(trimmed);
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
    const dt = new Date(str);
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

export function formatValue(
  val: string | number | boolean | null | undefined,
  col?: ArtifactColumn,
  opts?: { compact?: boolean; locale?: ViewerLocale; includeYear?: boolean; timeZone?: string },
): string {
  const loc = opts?.locale ?? "en";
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
      ...(opts?.timeZone !== undefined ? { timeZone: opts.timeZone } : {}),
    });
  }

  return String(val);
}

/** Splits a KPI value into main display text + optional muted unit suffix. */
export function formatValueParts(
  val: string | number | boolean | null | undefined,
  col?: ArtifactColumn,
  locale: ViewerLocale = "en",
): { main: string; unit?: string } {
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
  const dt = new Date(iso);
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

export type MarksSummaryInput = SqlResult["marks_summary"];

export interface NormalizedMarks {
  readonly disputed: number;
  readonly awaiting: number;
  readonly flagged: number;
  readonly premiseChanged: number;
  readonly possiblyAffected: number;
  readonly partiallyDeleted: boolean;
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
  if (total <= 0 && !partiallyDeleted) return null;
  return {
    disputed,
    awaiting,
    flagged,
    premiseChanged,
    possiblyAffected,
    partiallyDeleted,
    items,
    total,
  };
}
