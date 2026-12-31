// The words of sharing (docs/spec/13-web-viewer/05-browsing.md «Sharing»). A page of what
// someone else shares says that something cannot be seen, never why: the service does not say either.

import type { ArtifactShare, PublicLink } from "@fluxvita/saveslot-contract";

export interface SharedStrings {
  readonly heading: string;
  readonly subtitle: string;
  readonly emptyTitle: string;
  readonly emptyDesc: string;
  /** By the sharer's masked address. */
  readonly from: (name: string) => string;
  readonly fromNone: string;
  readonly since: (at: string) => string;
  readonly notAvailable: string;
  readonly notAvailableBadge: string;
  readonly unread: string;
  readonly unreadBadge: string;

  // The owner's side («Sharing one's own Artifact»).
  readonly share: string;
  /** The title of the dialog. */
  readonly shareWhat: (title: string) => string;
  readonly sharesUnread: string;
  readonly whyNot: (blocked: string | undefined) => string;
  readonly whyNotResume: (blocked: string | undefined) => string;

  readonly add: string;
  readonly adding: string;
  readonly email: string;
  readonly cannotAdd: string;
  /** By the masked address, or none. */
  readonly shownAs: (as: string | undefined) => string;
  readonly preview: string;
  readonly previewIs: string;
  readonly previewBadge: string;
  readonly added: (email: string) => string;
  /** On the list already: who can see it, and who cannot now, by the words of the state. */
  readonly addedBefore: (email: string) => string;
  readonly addedNotSeen: (email: string, state: string, resumable: boolean) => string;
  /** Compact single-line reminder shown while adding someone or resuming (06-sharing §8). */
  readonly sharedNote: string;
  /** It is not what was seen last; `preview`: the button that shows it. */
  readonly changedSince: (preview: string) => string;
  readonly addNoAnswer: string;

  readonly people: string;
  readonly peopleFold: (n: number) => string;
  readonly foldNeedsReview: (n: number) => string;
  readonly addSpecificFold: string;
  readonly addedAt: (at: string) => string;
  readonly shareStates: Readonly<Record<ArtifactShare["state"], string>>;
  readonly accountUnknown: string;
  readonly reviewAndResume: string;
  readonly resumeWhoAction: (who: string) => string;
  readonly resumeAll: (n: number) => string;
  readonly remove: string;
  readonly removeWho: (who: string) => string;
  readonly removeWhat: (who: string) => string;
  readonly removeStillPublic: string;
  readonly removed: (who: string) => string;
  readonly addedAgain: (who: string) => string;
  readonly removedUnread: (who: string) => string;
  readonly removeGone: string;
  readonly removeNoAnswer: string;
  readonly takeOff: string;
  readonly takeOffWhat: string;
  readonly takenOff: string;

  readonly access: string;
  readonly accessAdded: string;
  readonly accessAddedEmpty: string;
  readonly accessAddedCount: (n: number) => string;
  readonly accessAnyone: string;
  readonly accessAnyoneWhat: string;
  readonly publicStates: Readonly<Record<PublicLink["state"], string>>;
  readonly publish: string;
  readonly publishTitle: string;
  /** The deciding consequences of publishing, shown prominently first. */
  readonly publishKey: readonly string[];
  /** Shown outright when a link already existed: people who had it before can view again. */
  readonly publishSameLink: string;
  /** Concise note on live updates & visible data changes. */
  readonly publishSummary: string;
  /** Folded note on removal & caching delay (up to 15 min). */
  readonly publishCacheTitle: string;
  readonly publishCacheNote: string;
  readonly published: string;
  readonly publishNoAnswer: string;
  readonly unpublished: string;
  readonly unpublishNoAnswer: string;
  readonly gives: string;
  readonly givesCount: (blocks: number) => string;
  readonly givesRawToggle: string;
  readonly givesNames: string;
  readonly blockTypes: Readonly<Record<string, string>>;
  readonly params: string;
  readonly none: string;

  readonly copyLink: string;
  readonly copied: string;
  readonly copyByHand: string;
  readonly linkUnread: string;
  readonly linkLost: string;
  readonly more: string;
  readonly reset: string;
  readonly resetTitle: string;
  readonly resetWhat: readonly string[];
  readonly resetDone: string;
  readonly resetNoAnswer: string;

  readonly resume: string;
  readonly resumeTitle: string;
  readonly resumeWho: (who: string) => string;
  readonly resumed: string;
  /** A refusal came after some were resumed. */
  readonly resumedSome: (who: string) => string;
  readonly resumeNoAnswer: string;
  readonly changes: string;
  readonly queryChanged: (name: string) => string;
  readonly otherChanged: string;
  readonly query: (name: string) => string;
  readonly param: (name: string) => string;
  readonly before: string;
  readonly after: string;
  readonly absent: string;
  readonly columnsAdded: (list: string) => string;
  readonly columnsRemoved: (list: string) => string;
  /** `what`: what `artifact.shares` says of it. */
  readonly tableChanged: (name: string, what: readonly string[]) => string;
  readonly tableGone: (id: string) => string;
  readonly timezone: string;

  /** What was seen is no longer what would be given: nothing was done. */
  readonly changedNow: string;
  readonly tooMany: (seconds: number | undefined) => string;
  /** By the refusal's `reason`. */
  readonly refused: Readonly<Record<string, string>>;

  /** At the head of the Artifact's page, and on its card in the list. */
  readonly seenByAnyone: string;
  readonly textChangedAt: (at: string) => string;
  readonly seenByPeople: (n: number) => string;
  readonly seenNeedsReview: (n: number) => string;
  readonly seenNeedsRestore: (n: number) => string;
  readonly seenAttention: (n: number) => string;
  readonly publicMark: string;

  /** One's own name («One's own name»). */
  readonly own: {
    readonly title: string;
    readonly label: string;
    readonly save: string;
    readonly clear: string;
    readonly records: string;
    readonly without: string;
    readonly tooLong: (max: number) => string;
    readonly malformed: string;
    readonly noAnswer: string;
    /** The account's place in the header, by the account's name. */
    readonly open: (account: string) => string;
  };

  /** In the dialog that deletes the Artifact. */
  readonly deleteShared: (people: number, anyone: boolean) => string;
  readonly deleteChecking: string;
  readonly deleteUnread: string;
}

/** The parts of a table's definition, and whole sentences of the table, by what the service calls them. */
interface TableWords {
  readonly parts: Readonly<Record<string, string>>;
  readonly whole: Readonly<Record<string, (table: string) => string>>;
}
const TABLE_ZH: TableWords = {
  parts: { kind: "表的种类", fields: "字段", time: "时间", key: "键", rule: "派生规则" },
  whole: {
    name: (n) => `名字 ${n} 现在指向另一张表`,
    added: (n) => `现在用到了表 ${n}`,
    removed: (n) => `不再用到表 ${n}`,
  },
};
const TABLE_EN: TableWords = {
  parts: {
    kind: "the kind of table",
    fields: "fields",
    time: "time",
    key: "key",
    rule: "derivation rule",
  },
  whole: {
    name: (n) => `The name ${n} now means another table`,
    added: (n) => `The table ${n} is now used`,
    removed: (n) => `The table ${n} is no longer used`,
  },
};
function tableWords(
  table: string,
  what: readonly string[],
  t: TableWords,
  comma: string,
  changed: (parts: string) => string,
): string {
  const whole = what.length === 1 ? t.whole[what[0] as string] : undefined;
  return whole?.(table) ?? changed(what.map((x) => t.parts[x] ?? x).join(comma));
}

export const SHARED_ZH: SharedStrings = {
  heading: "分享给我的",
  subtitle: "他人分享给你查看的页面。",
  emptyTitle: "还没有人分享给你",
  emptyDesc: "对方分享给你的邮箱，且你打开过链接后，会出现在这里。",
  from: (name) => `分享者：${name}`,
  fromNone: "分享者：一位 SaveSlot 用户",
  since: (at) => `${at}`,
  notAvailable: "暂时看不了，可联系分享者",
  notAvailableBadge: "暂不可看",
  unread: "暂时读不到，请稍后再试",
  unreadBadge: "读不到",

  share: "分享",
  shareWhat: (x) => `分享「${x}」`,
  sharesUnread: "读不到当前的分享状态，暂时无法修改。",
  whyNot: (b) =>
    b === "share_linked_table"
      ? "当前不能分享：页面用到了外部只读表，分享后对方打开会以你的身份读取外部数据。"
      : "当前不能分享：存在失效查询，或引用的数据空间已不在。",
  whyNotResume: (b) =>
    b === "share_linked_table"
      ? "当前不能恢复：页面用到了外部只读表。"
      : "当前不能恢复：存在失效查询，或引用的数据空间已不在。",

  add: "添加",
  adding: "添加中…",
  email: "输入邮箱添加查看人",
  cannotAdd: "当前登录方式未提供已验证邮箱，暂不支持按邮箱添加人。",
  shownAs: (x) => `对方看到的分享者：${x ?? "一位 SaveSlot 用户"}`,
  preview: "预览对方所见",
  previewIs: "预览对方所见",
  previewBadge: "对方视角",
  added: (x) => `已添加 ${x}。SaveSlot 不发邮件，请把链接发给对方。`,
  addedBefore: (x) => `${x} 已在名单中，可以直接查看。链接需由你发给对方。`,
  addedNotSeen: (x, state, resumable) =>
    `${x} 已在名单中（${state}）。${resumable ? "点击该行「查看并恢复」即可。" : ""}`,
  sharedNote:
    "对方看到实时结果及后续新数据，Agent 后续修改的标题和文字也会直接显示；看过的内容无法撤回。",
  changedSince: (preview) => `页面刚有改动，请确认下方内容后再继续（可点「${preview}」查看）。`,
  addNoAnswer: "未收到回复，可能已添加。请看下方名单确认。",

  people: "指定查看人",
  peopleFold: (n) => `已单独添加的人（${n}）`,
  foldNeedsReview: (n) => `${n} 人待确认`,
  addSpecificFold: "同时添加指定邮箱",
  addedAt: (at) => `${at}`,
  shareStates: {
    active: "可查看",
    not_opened: "未打开 · 30 天有效",
    paused: "查询已改动，暂不可看",
    expired: "已过期 · 可重新添加",
    source_removed: "数据源已删",
    restored: "已失效 · 需重新添加",
    account_unknown: "原账户已注销",
  },
  accountUnknown: "未知账户",
  reviewAndResume: "查看并恢复",
  resumeWhoAction: (x) => `查看改动并恢复 ${x}`,
  resumeAll: (n) => `全部恢复（${n}）`,
  remove: "移除",
  removeWho: (x) => `移除 ${x}`,
  removeWhat: (x) => `移除后 ${x} 将无法继续查看，已看过的内容无法撤回。`,
  removeStillPublic: "页面当前已公开，对方凭链接仍可查看。",
  removed: (x) => `已移除 ${x}。`,
  removedUnread: (x) => `已移除 ${x}，但未能刷新名单，请重新打开确认。`,
  addedAgain: (x) => `${x} 刚刚在别处又被添加了，仍可查看。如需移除请再操作一次。`,
  removeGone: "未添加：对方刚刚在别处被移除了。",
  removeNoAnswer: "未收到回复，可能已移除。请关闭后确认名单。",
  takeOff: "去掉",
  takeOffWhat: "这条分享已无人可用，仅从列表中清除。",
  takenOff: "已从列表去掉。",

  access: "分享范围",
  accessAdded: "仅指定人",
  accessAddedEmpty: "目前仅你自己可见",
  accessAddedCount: (n) => `已添加 ${n} 人`,
  accessAnyone: "知道链接的任何人",
  accessAnyoneWhat: "无需登录即可查看",
  publicStates: {
    active: "公开中",
    paused: "页面查询已改动，公开链接暂不可看",
    source_removed: "数据源已删，公开链接暂不可看",
    restored: "备份恢复后已停止公开，如需可重新开启",
  },
  publish: "确认公开",
  publishTitle: "公开这个页面？",
  publishKey: ["无需登录即可查看", "链接可被转发，你看不到谁看过"],
  publishSameLink: "链接保持不变，曾收到过这个链接的人可以再次查看",
  publishSummary: "后续新数据及 Agent 修改的标题和文字会自动同步，访问者也能看出数据在变化。",
  publishCacheTitle: "撤回与缓存说明",
  publishCacheNote:
    "从页面移除内容后通常立即生效，个别情况最多延迟 15 分钟；如需确保立刻失效，请先停止公开。",
  published: "已公开，现在可以复制链接。",
  publishNoAnswer: "未收到回复，可能已公开。请关闭后检查分享范围。",
  unpublished: "已停止公开，现在仅指定人可看。",
  unpublishNoAnswer: "未收到回复，请检查分享范围；若仍公开请再切换一次。",
  gives: "会看到哪些内容",
  givesCount: (n) => `会看到哪些内容（${n} 个区块）`,
  givesRawToggle: "查看底层字段真名",
  givesNames: "以上区块标题和列名由 Agent 生成，可能不准确；以下为实际传出的查询与字段真名。",
  blockTypes: {
    hero: "页首指标",
    section: "分组标题",
    stats: "核心指标",
    chart: "图表",
    table: "表格",
    cards: "卡片列表",
    list: "列表",
    timeline: "时间线",
    text: "说明文字",
    callout: "提示框",
    insight: "分析解读",
    goals: "目标进度",
    calendar: "日历热力图",
    board: "看板",
    spans: "阶段进度",
    funnel: "漏斗",
  },
  params: "可切换的筛选条件",
  none: "没有",

  copyLink: "复制链接",
  copied: "已复制",
  copyByHand: "无法自动复制，请手动复制：",
  linkUnread: "没能获取链接，请关闭后重试。",
  linkLost: "原链接无法再次显示，请先换一个链接。",
  more: "更多",
  reset: "换一个链接",
  resetTitle: "换一个链接？",
  resetWhat: [
    "旧链接立即失效。",
    "已添加的人仍可看：打开过的从「分享给我的」进，未打开过的需重发新链接。",
  ],
  resetDone: "已更换链接，旧链接已失效。",
  resetNoAnswer: "未收到回复，链接可能已更换。请重开弹窗再复制。",

  resume: "恢复",
  resumeTitle: "恢复分享？",
  resumeWho: (x) => `恢复对象：${x}`,
  resumed: "已恢复，对方可继续查看。",
  resumedSome: (who) => `已恢复：${who}；其余仍暂停，请核对后重试。`,
  resumeNoAnswer: "未收到回复，可能已恢复。请关闭后确认。",
  changes: "查看详细改动",
  queryChanged: (n) => `「${n}」查询有改动，可见数据可能变多。`,
  otherChanged: "给出的列、筛选条件、表结构或时区有改动。",
  query: (n) => `查询 ${n}`,
  param: (n) => `参数 ${n}`,
  before: "原来",
  after: "现在",
  absent: "无",
  columnsAdded: (x) => `新增列：${x}`,
  columnsRemoved: (x) => `移除列：${x}`,
  tableChanged: (n, what) => tableWords(n, what, TABLE_ZH, "、", (x) => `表 ${n} 的定义改过：${x}`),
  tableGone: (id) => `表 ${id} 已经不在`,
  timezone: "数据空间时区已变更。",

  changedNow: "页面刚刚有改动，未执行操作。请确认最新内容后再试。",
  tooMany: (n) => `请求太频繁，请${n === undefined ? "稍后" : ` ${n} 秒后`}再试。`,
  refused: {
    malformed: "邮箱格式不正确，请检查。",
    own_email: "不能添加自己的邮箱。",
    no_verified_email: "你的账户未验证邮箱，暂不能添加人。",
    too_many_shares: "单页最多添加 20 人，请先移除不用的。",
    already_public: "页面已经公开了。",
    share_linked_table: "页面用到了外部只读表，当前不能分享。",
    share_unavailable: "存在失效查询或数据空间已不在，当前不能分享。",
  },

  seenByAnyone: "公开链接",
  textChangedAt: (at) => `文字于 ${at} 改过`,
  seenByPeople: (n) => `已分享给 ${n} 人`,
  seenNeedsReview: (n) => `${n} 项待确认恢复`,
  seenNeedsRestore: (n) => `${n} 项需重新开启`,
  seenAttention: (n) => `${n} 项待确认`,
  publicMark: "公开",

  own: {
    title: "你的名字",
    label: "名字",
    save: "保存",
    clear: "清掉名字",
    records: "它写在你自己的记录里，写明是你做的地方用它，能读这些记录的连接看得到。",
    without: "可以不填。分享页面时，对方看到的不是它，是打了码的邮箱。",
    tooLong: (max) => `名字最多 ${max} 个字符。`,
    malformed: "这个名字不能用：不能含换行等控制字符。",
    noAnswer: "没有收到答复，可能已经保存了。可以再试一次。",
    open: (account) => `${account}：你的名字`,
  },

  deleteShared: (n, anyone) =>
    `它正${[...(n > 0 ? [`分享给 ${n} 个人`] : []), ...(anyone ? ["对知道链接的任何人公开"] : [])].join("，并且")}，删除后别人就看不到。`,
  deleteChecking: "正在查它有没有在分享……",
  deleteUnread: "没能查到它是否在分享。如果在，删除后对方就看不到。",
};

export const SHARED_EN: SharedStrings = {
  heading: "Shared with me",
  subtitle: "Pages other accounts shared with you.",
  emptyTitle: "Nothing is shared with you yet",
  emptyDesc: "Pages shared with your email appear here once you open their link.",
  from: (name) => `Shared by ${name}`,
  fromNone: "Shared by a SaveSlot user",
  since: (at) => at,
  notAvailable: "Not available now; ask the person who shared it",
  notAvailableBadge: "Unavailable",
  unread: "Could not be read just now; try again later",
  unreadBadge: "Could not load",

  share: "Share",
  shareWhat: (x) => `Share “${x}”`,
  sharesUnread: "Could not load sharing status, so nothing can be changed right now.",
  whyNot: (b) =>
    b === "share_linked_table"
      ? "Cannot share now: uses an external read-only table, which each view would fetch as you."
      : "Cannot share now: a query failed or its slot is gone.",
  whyNotResume: (b) =>
    b === "share_linked_table"
      ? "Cannot resume now: uses an external read-only table."
      : "Cannot resume now: a query failed or its slot is gone.",

  add: "Add",
  adding: "Adding…",
  email: "Add person by email",
  cannotAdd:
    "Sign-in does not provide verified email addresses, so people cannot be added individually.",
  shownAs: (x) => `Shown as shared by ${x ?? "a SaveSlot user"}`,
  preview: "See what they will see",
  previewIs: "Preview: what they will see",
  previewBadge: "Viewer preview",
  added: (x) => `Added ${x}. SaveSlot sends no email — send them the link yourself.`,
  addedBefore: (x) => `${x} already has access. Send them the link yourself.`,
  addedNotSeen: (x, state, resumable) =>
    `${x} is already listed (${state}).${resumable ? " Use “Review & resume” on their row." : ""}`,
  sharedNote:
    "They see live results, future data included, and later Agent text updates; what they have seen cannot be taken back.",
  changedSince: (preview) =>
    `This page changed just now. Review what is shared below or open “${preview}” before continuing.`,
  addNoAnswer: "No answer came, and they may have been added. Check the list below.",

  people: "Specific people",
  peopleFold: (n) => `Specific people (${n})`,
  foldNeedsReview: (n) => `${n} need review`,
  addSpecificFold: "Also add specific people",
  addedAt: (at) => at,
  shareStates: {
    active: "Can view",
    not_opened: "Not opened · 30d limit",
    paused: "Query changed · cannot view",
    expired: "Expired · add again",
    source_removed: "Source gone",
    restored: "Ended by restore · add again",
    account_unknown: "Account closed",
  },
  accountUnknown: "Unknown account",
  reviewAndResume: "Review & resume",
  resumeWhoAction: (x) => `Review changes and resume ${x}`,
  resumeAll: (n) => `Resume all (${n})`,
  remove: "Remove",
  removeWho: (x) => `Remove ${x}`,
  removeWhat: (x) => `${x} will lose access. What they already saw cannot be taken back.`,
  removeStillPublic: "This page is public, so they can still view it with the link.",
  removed: (x) => `Removed ${x}.`,
  removedUnread: (x) => `Removed ${x}, but could not refresh the list. Reopen to verify.`,
  addedAgain: (x) => `${x} was added again elsewhere and still has access. Remove again if needed.`,
  removeGone: "Not added: they were removed elsewhere just now.",
  removeNoAnswer: "No answer came, and they may already be removed. Close and check the list.",
  takeOff: "Clear",
  takeOffWhat: "Nobody can use this share anymore. This only removes it from the list.",
  takenOff: "Cleared from the list.",

  access: "Access",
  accessAdded: "Specific people",
  accessAddedEmpty: "Only you right now",
  accessAddedCount: (n) => (n === 1 ? "1 person added" : `${n} people added`),
  accessAnyone: "Anyone with the link",
  accessAnyoneWhat: "No sign-in needed",
  publicStates: {
    active: "Public",
    paused: "Query changed — public link cannot be viewed",
    source_removed: "Source gone; public link unavailable",
    restored: "Public link stopped after restore; enable again if needed",
  },
  publish: "Make public",
  publishTitle: "Make this page public?",
  publishKey: [
    "Anyone with the link can view without signing in",
    "The link can be forwarded, and you will not see who viewed it",
  ],
  publishSameLink: "The link stays the same: anyone who had this link before can view it again",
  publishSummary:
    "Future data and Agent text updates appear automatically, and viewers can tell when data changes.",
  publishCacheTitle: "Removal & caching",
  publishCacheNote:
    "Removed content usually disappears right away, and at most within 15 minutes. Stop public sharing first to remove access immediately.",
  published: "Now public. Copy the link to share it.",
  publishNoAnswer: "No answer came; it may already be public. Close and check Access.",
  unpublished: "Public link stopped. Only specific people can view.",
  unpublishNoAnswer: "No answer came. Check Access and switch again if still public.",
  gives: "What they will see",
  givesCount: (n) => `What they will see (${n} ${n === 1 ? "block" : "blocks"})`,
  givesRawToggle: "Show real field names",
  givesNames:
    "Block titles and labels above were written by an Agent and can be inaccurate. These are the actual queries and field names sent.",
  blockTypes: {
    hero: "Headline",
    section: "Section",
    stats: "Key metrics",
    chart: "Chart",
    table: "Table",
    cards: "Cards",
    list: "List",
    timeline: "Timeline",
    text: "Text",
    callout: "Callout",
    insight: "Insight",
    goals: "Goals",
    calendar: "Calendar",
    board: "Board",
    spans: "Spans",
    funnel: "Funnel",
  },
  params: "Filters they can switch",
  none: "None",

  copyLink: "Copy link",
  copied: "Copied",
  copyByHand: "Could not copy automatically. Copy here:",
  linkUnread: "Could not load link. Close and reopen.",
  linkLost: "Previous link can no longer be shown. Reset it to copy a new one.",
  more: "More",
  reset: "Reset link",
  resetTitle: "Reset the link?",
  resetWhat: [
    "The old link stops working immediately.",
    "Added people keep access: those who opened it use “Shared with me”; others need the new link.",
  ],
  resetDone: "Link reset. The old link no longer works.",
  resetNoAnswer: "No answer came; the link may have reset. Reopen before copying.",

  resume: "Resume",
  resumeTitle: "Resume sharing?",
  resumeWho: (x) => `Resuming for: ${x}`,
  resumed: "Resumed. They can view it again.",
  resumedSome: (who) => `Resumed: ${who}. Others remain paused; review and try again.`,
  resumeNoAnswer: "No answer came; it may have resumed. Close and check the list.",
  changes: "Technical diff",
  queryChanged: (n) => `“${n}” query changed — they may see more rows.`,
  otherChanged: "Exposed columns, filters, table schema, or time zone changed.",
  query: (n) => `Query ${n}`,
  param: (n) => `Parameter ${n}`,
  before: "Before",
  after: "Now",
  absent: "None",
  columnsAdded: (x) => `Columns added: ${x}`,
  columnsRemoved: (x) => `Columns removed: ${x}`,
  tableChanged: (n, what) =>
    tableWords(n, what, TABLE_EN, ", ", (x) => `The definition of the table ${n} changed: ${x}`),
  tableGone: (id) => `The table ${id} is gone`,
  timezone: "Slot time zone changed.",

  changedNow: "This page changed just now. Review and try again.",
  tooMany: (n) =>
    `Too many requests. Try again ${n === undefined ? "later" : `in ${n} ${n === 1 ? "second" : "seconds"}`}.`,
  refused: {
    malformed: "Enter a valid email address.",
    own_email: "You cannot add your own email.",
    no_verified_email: "Your account has no verified email, so people cannot be added.",
    too_many_shares: "At most 20 people per page. Remove unused ones first.",
    already_public: "Already public.",
    share_linked_table: "Uses an external read-only table and cannot be shared.",
    share_unavailable: "A query failed or its slot is gone; cannot share now.",
  },

  seenByAnyone: "Public link",
  textChangedAt: (at) => `text edited ${at}`,
  seenByPeople: (n) => (n === 1 ? "Shared with 1 person" : `Shared with ${n} people`),
  seenNeedsReview: (n) => (n === 1 ? "1 share needs review" : `${n} shares need review`),
  seenNeedsRestore: (n) => (n === 1 ? "1 needs re-enabling" : `${n} need re-enabling`),
  seenAttention: (n) => (n === 1 ? "1 needs attention" : `${n} need attention`),
  publicMark: "Public",

  own: {
    title: "Your name",
    label: "Name",
    save: "Save",
    clear: "Clear the name",
    records:
      "It is in your own records, where you did something, for the connections that read them.",
    without:
      "You can leave it empty. The people you share with do not see it: they see your email address, masked.",
    tooLong: (max) => `A name has at most ${max} characters.`,
    malformed: "This name cannot be used: it may not have line breaks or other control characters.",
    noAnswer: "There was no answer; the name may have been saved. You can try again.",
    open: (account) => `${account}: your name`,
  },

  deleteShared: (n, anyone) =>
    `It is ${[...(n > 0 ? [`shared with ${n} ${n === 1 ? "person" : "people"}`] : []), ...(anyone ? ["public to anyone with the link"] : [])].join(" and ")}; once it is deleted, others can no longer see it.`,
  deleteChecking: "Looking whether it is shared…",
  deleteUnread:
    "It could not be read whether it is shared. If it is, the others can no longer see it once it is deleted.",
};
