// The viewer's own texts (its shell, pages and drawers), over those of the Artifact components, whose
// formatting it uses as they are. All formatted output is plain text (never HTML or Markdown).

import {
  type UiStrings,
  getStrings as uiStrings,
  type ViewerLocale,
} from "@fluxvita/saveslot-ui/i18n";

export * from "@fluxvita/saveslot-ui/i18n";

export interface ViewerStrings extends UiStrings {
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
  sectionDefault: string;
  staleSuffix: string;
  goalMetPct: (pct: number) => string;
  goalMet: string;
  goalGap: (gap: string) => string;
  showingLatestTimeline: (n: number) => string;
  moreItems: (n: number) => string;
}

const STRINGS: Record<ViewerLocale, Omit<ViewerStrings, keyof UiStrings>> = {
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
    sectionDefault: "分节",
    staleSuffix: " · 之后数据有更新",
    goalMetPct: (pct) => `达标 ${pct}%`,
    goalMet: "已达标",
    goalGap: (gap) => `还差 ${gap}`,
    showingLatestTimeline: (n) => `仅显示前 ${n} 条记录`,
    moreItems: (n) => `还有 ${n} 项`,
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
    sectionDefault: "Section",
    staleSuffix: " · Updated since",
    goalMetPct: (pct) => `${pct}%`,
    goalMet: "On target",
    goalGap: (gap) => `${gap} left`,
    showingLatestTimeline: (n) => `Showing latest ${n} records`,
    moreItems: (n) => `+${n} more`,
  },
};

export function getStrings(locale: ViewerLocale): ViewerStrings {
  return { ...uiStrings(locale), ...STRINGS[locale] };
}
