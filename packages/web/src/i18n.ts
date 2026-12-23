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
  navAria: string;
  navSlots: string;
  navPending: string;
  navArtifacts: string;
  workbench: string;
  openWorkbench: string;
  navReads: string;
  navConnections: string;
  backToList: string;
  backToSlots: string;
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
  close: string;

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

  // Browsing: Slots & Tables (0.6.0, #639)
  slotsHeading: string;
  slotsSubtitle: string;
  slotsEmptyTitle: string;
  slotsEmptyDesc: string;
  slotRowsCount: (n: number) => string;
  slotTablesCount: (n: number) => string;
  slotPendingCount: (n: number) => string;
  slotSchemaVer: (sv: number) => string;
  slotReadOnlyBadge: string;
  slotTablesHeading: string;
  slotArtifactsHeading: string;
  slotNoTables: string;
  slotNoArtifacts: string;
  loadMore: string;
  tableKindBase: string;
  tableKindDerived: string;
  tableKindLinked: string;
  tableTabFields: string;
  tableTabRecords: string;
  tableRecordsPendingTitle: string;
  tableRecordsPendingDesc: string;
  tableNoFields: string;
  fieldColName: string;
  fieldColType: string;
  fieldColConstraints: string;
  fieldColDescription: string;
  fieldRequired: string;
  fieldUnit: (unit: string) => string;
  fieldRange: (min?: string, max?: string) => string;
  fieldRef: (target: string) => string;
  fieldExamples: (items: string[]) => string;
  tableTimeEvent: (field: string) => string;
  tableTimeState: (granularity: string) => string;
  tableTimeNone: string;
  tableEntityKey: string;
  tableExternalKey: string;
  tableDuplicateKeys: string;
  tableTogether: string;
  tableDerivedRule: string;
  tableDependsOn: string;
  tableLinkedProvider: string;
  tableLinkedUnavailable: string;
  tableTimeRange: string;
  tableScaleLarge: string;
  tableScaleBeyond: string;
  tableDescribedBy: (actor: string, sv: number) => string;

  // Section Shells (PR 2–4 of #639)
  pendingHeading: string;
  pendingSubtitle: string;
  readsHeading: string;
  readsSubtitle: string;
  readsSelfNotice: string;
  connectionsHeading: string;
  connectionsSubtitle: string;
  rowDetailHeading: string;
  sectionPendingImpl: string;

  // Artifact List
  listHeading: string;
  listSubtitle: string;
  searchPlaceholder: string;
  allSlots: string;
  artifactSources: string;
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
  lastChecked: (time: string) => string;
  refreshing: string;
  autoRefreshLabel: string;
  autoRefreshOff: string;
  autoRefreshSeconds: (sec: number) => string;
  autoRefreshMinutes: (min: number) => string;
  editLayout: string;
  revisions: string;
  healthCheck: string;
  deleteArtifact: string;
  hiddenBlocksNotice: (n: number) => string;

  // Layout Editor Drawer
  layoutTitle: string;
  layoutSaved: string;
  conflictReloadMsg: string;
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
    navAria: "主导航",
    navSlots: "数据空间",
    navPending: "待处理",
    navArtifacts: "页面",
    workbench: "工作台",
    openWorkbench: "在工作台打开",
    navReads: "读取审计",
    navConnections: "连接",
    backToList: "返回页面列表",
    backToSlots: "返回数据空间",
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
    close: "关闭",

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
    notFoundTitle: "找不到内容",
    notFoundDesc: "找不到该内容，或当前会话无法查看。",

    slotsHeading: "数据空间",
    slotsSubtitle: "只读浏览各个 Slot 的表结构、字段与关联页面；写入与修改交由 Agent 完成。",
    slotsEmptyTitle: "还没有任何数据空间",
    slotsEmptyDesc: "让已连接的 Agent 创建或写入一个 Slot 后，这里会自动列出它的表与记录。",
    slotRowsCount: (n) => `${n.toLocaleString("zh-CN")} 行`,
    slotTablesCount: (n) => `${n} 张表`,
    slotPendingCount: (n) => `${n} 项待处理`,
    slotSchemaVer: (sv) => `结构 v${sv}`,
    slotReadOnlyBadge: "只读浏览",
    slotTablesHeading: "数据表",
    slotArtifactsHeading: "关联页面",
    slotNoTables: "这个数据空间还没有数据表。",
    slotNoArtifacts: "这个数据空间还没有关联的 Artifact 页面。",
    loadMore: "加载更多",
    tableKindBase: "基础表",
    tableKindDerived: "派生表",
    tableKindLinked: "外部只读",
    tableTabFields: "字段与结构",
    tableTabRecords: "记录",
    tableRecordsPendingTitle: "记录浏览即将接入",
    tableRecordsPendingDesc:
      "按字段过滤、排序、游标分页、完整数据标记以及单行历史与来源将在 #639 的下一个 PR 中接入。",
    tableNoFields: "该表暂无已声明的字段。",
    fieldColName: "字段",
    fieldColType: "类型",
    fieldColConstraints: "约束与参考",
    fieldColDescription: "说明",
    fieldRequired: "必填",
    fieldUnit: (unit) => `单位：${unit}`,
    fieldRange: (min, max) =>
      min !== undefined && max !== undefined
        ? `范围：${min} ~ ${max}`
        : min !== undefined
          ? `最小：${min}`
          : `最大：${max ?? ""}`,
    fieldRef: (target) => `引用：${target}`,
    fieldExamples: (items) => `示例：${items.join("、")}`,
    tableTimeEvent: (field) => `事件表 · 时间字段 ${field}`,
    tableTimeState: (granularity) => `状态表 · 粒度 ${granularity}`,
    tableTimeNone: "无时间表",
    tableEntityKey: "实体键",
    tableExternalKey: "外部键",
    tableDuplicateKeys: "判重键",
    tableTogether: "冲突单元",
    tableDerivedRule: "派生规则",
    tableDependsOn: "依赖字段",
    tableLinkedProvider: "数据提供方",
    tableLinkedUnavailable: "当前无法获取外部统计",
    tableTimeRange: "时间跨度",
    tableScaleLarge: "数据量较大",
    tableScaleBeyond: "超出已测规模",
    tableDescribedBy: (actor, sv) => `最近结构说明由 ${actor} 在 v${sv} 更新`,

    pendingHeading: "待处理事项",
    pendingSubtitle: "确认、裁决冲突、回退与隐私删除撤回；列表不含字段值，需点进详情再处理。",
    readsHeading: "读取审计",
    readsSubtitle: "列出连接实例与用户会话的读取记录。",
    readsSelfNotice: "这里不含你自己在查看器里的查看。",
    connectionsHeading: "连接列表",
    connectionsSubtitle: "只读查看已连接客户端的权限范围、Slot 范围与最近使用时间。",
    rowDetailHeading: "记录详情",
    sectionPendingImpl:
      "该页面将在 #639 的后续阶段接入（本 PR 先完成导航骨架、ID 路由与数据空间/表结构浏览）。",

    listHeading: "我的页面",
    listSubtitle: "由 Agent 为你生成的实时数据视图，随数据写入自动更新。",
    searchPlaceholder: "搜索页面标题…",
    allSlots: "全部空间",
    artifactSources: "数据来源",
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
    lastChecked: (time) => `刚检查于 ${time}`,
    refreshing: "刷新中…",
    autoRefreshLabel: "自动刷新",
    autoRefreshOff: "关闭",
    autoRefreshSeconds: (sec) => `每 ${sec} 秒`,
    autoRefreshMinutes: (min) => `每 ${min} 分钟`,
    editLayout: "调整版式",
    revisions: "历史版本",
    healthCheck: "健康检查",
    deleteArtifact: "删除",
    hiddenBlocksNotice: (n) => `已隐藏 ${n} 个区块，可在「调整版式」中重新显示`,

    layoutTitle: "调整页面版式",
    layoutSaved: "版式已保存",
    conflictReloadMsg: "页面已有更新版本，请先加载最新内容再保存。",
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
    navAria: "Primary navigation",
    navSlots: "Slots",
    navPending: "Pending",
    navArtifacts: "Artifacts",
    workbench: "Workbench",
    openWorkbench: "Open in workbench",
    navReads: "Read audit",
    navConnections: "Connections",
    backToList: "All Artifacts",
    backToSlots: "Back to Slots",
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
    close: "Close",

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
    notFoundTitle: "Not found",
    notFoundDesc: "This item could not be found, or is not available in this session.",

    slotsHeading: "Slots",
    slotsSubtitle:
      "Browse slots, tables, fields, and linked Artifacts read-only. Ask your agent to add or change records.",
    slotsEmptyTitle: "No slots yet",
    slotsEmptyDesc:
      "Ask a connected agent to create a slot or record data, then refresh to inspect it here.",
    slotRowsCount: (n) => (n === 1 ? "1 row" : `${n.toLocaleString("en-US")} rows`),
    slotTablesCount: (n) => (n === 1 ? "1 table" : `${n} tables`),
    slotPendingCount: (n) => `${n} pending`,
    slotSchemaVer: (sv) => `Schema v${sv}`,
    slotReadOnlyBadge: "Read-only",
    slotTablesHeading: "Tables",
    slotArtifactsHeading: "Artifacts in this slot",
    slotNoTables: "This slot has no tables yet.",
    slotNoArtifacts: "No Artifacts are linked to this slot yet.",
    loadMore: "Load more",
    tableKindBase: "Base",
    tableKindDerived: "Derived",
    tableKindLinked: "Linked",
    tableTabFields: "Fields & schema",
    tableTabRecords: "Records",
    tableRecordsPendingTitle: "Record browsing follows next",
    tableRecordsPendingDesc:
      "Per-field filtering, sorting, cursor paging, full data marks, and row history/sources land in the next PR for #639.",
    tableNoFields: "No declared fields on this table.",
    fieldColName: "Field",
    fieldColType: "Type",
    fieldColConstraints: "Constraints & refs",
    fieldColDescription: "Description",
    fieldRequired: "Required",
    fieldUnit: (unit) => `Unit: ${unit}`,
    fieldRange: (min, max) =>
      min !== undefined && max !== undefined
        ? `Range: ${min} – ${max}`
        : min !== undefined
          ? `Min: ${min}`
          : `Max: ${max ?? ""}`,
    fieldRef: (target) => `Ref: ${target}`,
    fieldExamples: (items) => `Examples: ${items.join(", ")}`,
    tableTimeEvent: (field) => `Event table · time field ${field}`,
    tableTimeState: (granularity) => `State table · ${granularity}`,
    tableTimeNone: "Timeless table",
    tableEntityKey: "Entity key",
    tableExternalKey: "External key",
    tableDuplicateKeys: "Duplicate keys",
    tableTogether: "Conflict units",
    tableDerivedRule: "Derivation rule",
    tableDependsOn: "Depends on",
    tableLinkedProvider: "Provider",
    tableLinkedUnavailable: "Provider stats currently unavailable",
    tableTimeRange: "Time span",
    tableScaleLarge: "Large table",
    tableScaleBeyond: "Beyond tested scale",
    tableDescribedBy: (actor, sv) => `Schema described by ${actor} at v${sv}`,

    pendingHeading: "Pending",
    pendingSubtitle:
      "Confirmations, conflict decisions, reverts, and privacy deletion cancellations. Lists carry no values.",
    readsHeading: "Read audit",
    readsSubtitle: "Reads recorded for connections and user sessions.",
    readsSelfNotice: "Does not include your own views in the web viewer.",
    connectionsHeading: "Connections",
    connectionsSubtitle:
      "Read-only list of connected clients, their scopes, slot range, and last use.",
    rowDetailHeading: "Record detail",
    sectionPendingImpl:
      "This view lands in the follow-up PRs for #639. This first PR sets up the shell, ID routes, and slot/table schema browsing.",

    listHeading: "Artifacts",
    listSubtitle: "Live views built by your agents, refreshed as your data changes.",
    searchPlaceholder: "Filter by title…",
    allSlots: "All slots",
    artifactSources: "Sources",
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
    lastChecked: (time) => `Checked ${time}`,
    refreshing: "Refreshing…",
    autoRefreshLabel: "Auto-refresh",
    autoRefreshOff: "Off",
    autoRefreshSeconds: (sec) => `Every ${sec}s`,
    autoRefreshMinutes: (min) => `Every ${min}m`,
    editLayout: "Edit layout",
    revisions: "Revisions",
    healthCheck: "Health",
    deleteArtifact: "Delete",
    hiddenBlocksNotice: (n) =>
      n === 1
        ? "1 block hidden — open Edit layout to show it"
        : `${n} blocks hidden — open Edit layout to show them`,

    layoutTitle: "Adjust layout",
    layoutSaved: "Layout saved",
    conflictReloadMsg: "A newer revision exists. Reload the latest version before saving.",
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
  return { ...uiStrings(locale), ...(STRINGS[locale] ?? STRINGS.en) };
}
