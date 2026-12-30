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
  readonly unread: string;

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
  readonly added: (email: string) => string;
  /** On the list already: who can see it, and who cannot now, by the words of the state. */
  readonly addedBefore: (email: string) => string;
  readonly addedNotSeen: (email: string, state: string, resumable: boolean) => string;
  /** What adding and resuming both have to say (06-sharing «8. In effect at once»). */
  readonly sharedWhat: readonly string[];
  /** It is not what was seen last; `preview`: the button that shows it. */
  readonly changedSince: (preview: string) => string;
  readonly addNoAnswer: string;

  readonly people: string;
  readonly you: string;
  readonly addedAt: (at: string) => string;
  readonly shareStates: Readonly<Record<ArtifactShare["state"], string>>;
  readonly accountUnknown: string;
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
  readonly accessAnyone: string;
  readonly accessAnyoneWhat: string;
  readonly publicStates: Readonly<Record<PublicLink["state"], string>>;
  readonly publish: string;
  readonly publishTitle: string;
  readonly publishWhat: readonly string[];
  readonly published: string;
  readonly publishNoAnswer: string;
  readonly unpublished: string;
  readonly unpublishNoAnswer: string;
  readonly gives: string;
  readonly givesNames: string;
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

  /** `all`: nobody else can see it now; otherwise some still can. */
  readonly paused: (all: boolean) => string;
  readonly seeChanges: string;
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
  readonly restored: string;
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
  subtitle: "别的账户分享给你看的页面。",
  emptyTitle: "还没有人分享给你",
  emptyDesc: "别人把页面分享给你的邮箱、你打开过链接之后，会出现在这里。",
  from: (name) => `分享的人：${name}`,
  fromNone: "分享的人：一位 SaveSlot 用户",
  since: (at) => `${at} 添加`,
  notAvailable: "现在看不了，可以问分享的人",
  unread: "暂时读不到，稍后再试",

  share: "分享",
  shareWhat: (x) => `分享「${x}」`,
  sharesUnread: "读不到现在的分享情况，不知道谁能看，所以现在也不能改。",
  whyNot: (b) =>
    b === "share_linked_table"
      ? "现在不能分享：它用到了外部只读表的数据，分享后对方每次打开，都会以你的身份去提供方取数据。"
      : "现在不能分享：它有查询用不了，或者引用的数据空间已经不在。",
  whyNotResume: (b) =>
    b === "share_linked_table"
      ? "现在不能恢复：它用到了外部只读表的数据。"
      : "现在不能恢复：它有查询用不了，或者引用的数据空间已经不在。",

  add: "添加",
  adding: "正在添加…",
  email: "对方的邮箱",
  cannotAdd: "这里不能添加单个人：登录服务没有提供验证过的邮箱。",
  shownAs: (x) => `对方会看到是${x === undefined ? "一位 SaveSlot 用户" : ` ${x} `}分享的。`,
  preview: "看看对方会看到什么",
  previewIs: "这是对方会看到的样子。",
  added: (x) => `已添加 ${x}。SaveSlot 不发邮件：把链接发给对方，对方用这个邮箱登录就能看。`,
  addedBefore: (x) => `${x} 已经在名单里，能看。SaveSlot 不发邮件，链接要你自己发给对方。`,
  addedNotSeen: (x, state, resumable) =>
    `${x} 已经在名单里，但是${state}。${resumable ? "要让对方能看，先看看改了什么，再恢复。" : ""}`,
  sharedWhat: [
    "对方看到的是实时的结果，包括以后写入的数据。",
    "Agent 以后改的标题和文字，对方马上就能看到。",
    "对方已经看过的，收不回来。",
  ],
  changedSince: (preview) =>
    `你看过之后，这个页面改过。现在会给出的内容列在这里，具体数据点「${preview}」看。看过再继续。`,
  addNoAnswer: "没有收到回答，可能已经添加了。请看下面的名单，如果里面没有，再添加一次。",

  people: "现在能看的人",
  you: "你（所有者）",
  addedAt: (at) => `${at} 添加`,
  shareStates: {
    active: "能看",
    not_opened: "还没打开过，添加后满 30 天没打开就过期",
    paused: "已暂停，现在看不到",
    expired: "一直没打开，已经过期，打不开了；可以再添加",
    source_removed: "数据来源不在，现在看不到",
    restored: "因为从备份恢复而失效，看不到了；要重新添加",
    account_unknown: "查不到是哪个账户，多半已注销；没有人能用",
  },
  accountUnknown: "查不到的账户",
  remove: "移除",
  removeWho: (x) => `移除 ${x}`,
  removeWhat: (x) => `从此 ${x} 看不到这个页面。已经看过的收不回来。`,
  removeStillPublic: "这个页面现在知道链接的任何人都能看，所以对方凭链接照样看得到。",
  removed: (x) => `已移除 ${x}。`,
  removedUnread: (x) =>
    `已移除 ${x} 的这份分享，但没能再读到名单，不知道对方有没有在别处又被添加。请重新打开看一下。`,
  addedAgain: (x) => `${x} 刚刚在别处又被添加了，现在仍能看。要移除，请再移除一次。`,
  removeGone: "没有添加上：对方刚刚在别处被移除了。",
  removeNoAnswer: "没有收到回答，可能已经移除了。请关闭后看名单。",
  takeOff: "从列表去掉",
  takeOffWhat: "它已经没有人能用，这样只是从列表里去掉。",
  takenOff: "已从列表去掉。",

  access: "谁能打开",
  accessAdded: "只有添加的人",
  accessAnyone: "知道链接的任何人",
  accessAnyoneWhat: "不用登录，链接转给谁，谁就能看",
  publicStates: {
    active: "知道链接的任何人都能看这个页面。",
    paused: "公开已暂停：别人现在看不到。",
    source_removed: "数据来源不在，别人现在看不到。",
    restored: "公开因为从备份恢复而停止了；要的话重新公开。",
  },
  publish: "公开",
  publishTitle: "让知道链接的任何人都能看？",
  publishWhat: [
    "不用登录就能看。",
    "链接被转发后，收到的人也能看。你看不到是谁看过。",
    "以后写入的数据、改动的标题和文字，会自动出现。",
    "链接还是原来那个，以前拿到它的人也能看了。",
    "你从页面去掉的内容，通常马上就看不到了，个别情况最多 15 分钟。要确保立刻生效，请先停止公开。",
  ],
  published: "已公开。知道链接的任何人都能看。",
  publishNoAnswer: "没有收到回答，可能已经公开了。请关闭后看「谁能打开」。",
  unpublished: "已停止公开，现在只有添加的人能看。",
  unpublishNoAnswer: "没有收到回答，不知道有没有停止公开。请看「谁能打开」，还是公开的就再选一次。",
  gives: "会看到哪些内容",
  givesNames: "名称是 Agent 起的，后面是字段的真名。",
  params: "能切换的参数",
  none: "没有",

  copyLink: "复制链接",
  copied: "已复制",
  copyByHand: "没能自动复制，请从这里复制：",
  linkUnread: "没能得到链接。请关闭后重新打开。",
  linkLost: "原来的链接已经不能再显示。要复制，先换一个链接。",
  more: "更多",
  reset: "换一个链接",
  resetTitle: "换一个链接？",
  resetWhat: [
    "旧链接马上打不开。",
    "添加的人仍然能看：打开过的，从「分享给我的」进；没打开过的，要把新链接再发一次。",
  ],
  resetDone: "已换链接，旧的打不开了。",
  resetNoAnswer: "没有收到回答，链接可能已经换了。请关闭后重新打开，再复制。",

  paused: (all) => `这个页面改过，会给出不同的数据，所以${all ? "别人" : "有的人"}现在看不到。`,
  seeChanges: "看看改了什么",
  resume: "恢复",
  resumeTitle: "让别人继续看？",
  resumeWho: (x) => `恢复之后又能看的：${x}`,
  resumed: "已恢复，别人又能看了。",
  resumedSome: (who) =>
    `已经恢复：${who}。其余的没有恢复，仍然看不到。请看过现在的内容，再点一次。`,
  resumeNoAnswer: "没有收到回答，可能已经恢复了。请关闭后看名单。",
  changes: "全部改动",
  queryChanged: (n) => `「${n}」改过，对方看到的行可能变多。`,
  otherChanged: "给出的列、参数、用到的表或时区有改动。",
  query: (n) => `查询 ${n}`,
  param: (n) => `参数 ${n}`,
  before: "原来",
  after: "现在",
  absent: "没有",
  columnsAdded: (x) => `多出的列：${x}`,
  columnsRemoved: (x) => `去掉的列：${x}`,
  tableChanged: (n, what) => tableWords(n, what, TABLE_ZH, "、", (x) => `表 ${n} 的定义改过：${x}`),
  tableGone: (id) => `表 ${id} 已经不在`,
  timezone: "这个数据空间的时区改了。",

  changedNow: "这个页面刚刚改过，还什么都没做。请看过现在的内容，再点一次。",
  tooMany: (n) => `请求太多，请${n === undefined ? "稍后" : `在 ${n} 秒后`}再试。`,
  refused: {
    malformed: "这不像一个邮箱，请检查一下。",
    own_email: "这是你自己的邮箱。",
    no_verified_email: "你的登录没有验证过的邮箱，所以不能添加人。",
    too_many_shares: "一个页面最多分享给 20 个人。先移除不用的。",
    already_public: "它已经是公开的。",
    share_linked_table: "它用到了外部只读表的数据，现在不能分享。",
    share_unavailable: "它有查询用不了，或者引用的数据空间已经不在，现在不能分享。",
  },

  seenByAnyone: "知道链接的任何人都能看",
  textChangedAt: (at) => `公开之后，标题或文字在 ${at} 改过`,
  seenByPeople: (n) => `分享给了 ${n} 个人`,
  restored: "有的分享因为从备份恢复而失效，要重新添加或重新公开。",
  publicMark: "知道链接的任何人能看",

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
  subtitle: "Artifacts that other accounts let you see.",
  emptyTitle: "Nothing is shared with you yet",
  emptyDesc:
    "One appears here once someone shared it with your email address and you opened the link.",
  from: (name) => `Shared by: ${name}`,
  fromNone: "Shared by: a SaveSlot user",
  since: (at) => `added ${at}`,
  notAvailable: "Not available now; you can ask the person who shared it",
  unread: "Could not be read just now; try again later",

  share: "Share",
  shareWhat: (x) => `Share “${x}”`,
  sharesUnread:
    "How it is shared could not be read, so it is not known who can see it, and nothing can be changed now.",
  whyNot: (b) =>
    b === "share_linked_table"
      ? "It cannot be shared now: it uses data of an external read-only table, which each opening would fetch from the provider as you."
      : "It cannot be shared now: one of its queries does not work, or a slot it uses is gone.",
  whyNotResume: (b) =>
    b === "share_linked_table"
      ? "It cannot be resumed now: it uses data of an external read-only table."
      : "It cannot be resumed now: one of its queries does not work, or a slot it uses is gone.",

  add: "Add",
  adding: "Adding…",
  email: "Their email address",
  cannotAdd:
    "People cannot be added one by one here: the sign-in service gives no verified email addresses.",
  shownAs: (x) => `They see that it is shared by ${x ?? "a SaveSlot user"}.`,
  preview: "See what they will see",
  previewIs: "This is how they will see it.",
  added: (x) =>
    `Added ${x}. SaveSlot sends no email: send them the link, and they see it once signed in with this address.`,
  addedBefore: (x) =>
    `${x} was on the list already, and can see it. SaveSlot sends no email: you send them the link yourself.`,
  addedNotSeen: (x, state, resumable) =>
    `${x} was on the list already, but: ${state}.${resumable ? " For them to see it, look at what changed, and resume." : ""}`,
  sharedWhat: [
    "They see live results, data written later included.",
    "Titles and text an Agent changes later are shown to them at once.",
    "What they have seen cannot be taken back.",
  ],
  changedSince: (preview) =>
    `This Artifact was changed after you looked at it. What it gives now is listed here; “${preview}” shows the data itself. Look before you go on.`,
  addNoAnswer:
    "No answer came, and they may have been added. Look at the list below, and add them again if they are not in it.",

  people: "People who can see it",
  you: "You (the owner)",
  addedAt: (at) => `added ${at}`,
  shareStates: {
    active: "Can see it",
    not_opened: "Not opened yet; it expires if it is not opened within 30 days of being added",
    paused: "Paused: cannot see it now",
    expired: "Never opened, and expired: it no longer opens. You can add them again",
    source_removed: "Its data source is gone: cannot see it now",
    restored: "Ended by a restore from a backup: cannot see it, and has to be added again",
    account_unknown:
      "Which account this was cannot be found, most likely because it was closed; nobody can use it",
  },
  accountUnknown: "An account that cannot be found",
  remove: "Remove",
  removeWho: (x) => `Remove ${x}`,
  removeWhat: (x) =>
    `${x} can no longer see this Artifact. What they already saw cannot be taken back.`,
  removeStillPublic:
    "Anyone with the link can see this Artifact now, so they can still see it with the link.",
  removed: (x) => `Removed ${x}.`,
  removedUnread: (x) =>
    `This share with ${x} is removed, but the list could not be read again, so it is not known whether they were added somewhere else meanwhile. Open this again to look.`,
  addedAgain: (x) =>
    `${x} was added again somewhere else just now, and can still see it. Remove them once more.`,
  removeGone: "Not added: they were removed somewhere else just now.",
  removeNoAnswer:
    "No answer came, and they may have been removed already. Close this and look at the list.",
  takeOff: "Take off the list",
  takeOffWhat: "Nobody can use it any more: this only takes it off the list.",
  takenOff: "Taken off the list.",

  access: "Who can open it",
  accessAdded: "Only the people added",
  accessAnyone: "Anyone with the link",
  accessAnyoneWhat: "Without signing in, whoever the link is passed on to",
  publicStates: {
    active: "Anyone with the link can see this Artifact.",
    paused: "Paused: others cannot see it now.",
    source_removed: "Its data source is gone: others cannot see it now.",
    restored:
      "It is no longer public, because of a restore from a backup; make it public again if you want.",
  },
  publish: "Make public",
  publishTitle: "Let anyone with the link see it?",
  publishWhat: [
    "Nobody has to sign in to see it.",
    "When the link is passed on, whoever gets it can see it too. You do not see who did.",
    "Data written later, and changes to the title and the text, appear by themselves.",
    "The link stays the same: whoever got it before can see it now as well.",
    "What you take out of it usually can no longer be seen at once, in some cases only after up to 15 minutes. To be sure that it takes effect at once, stop making it public first.",
  ],
  published: "It is public: anyone with the link can see it.",
  publishNoAnswer:
    "No answer came, and it may be public already. Close this and look under “Who can open it”.",
  unpublished: "It is no longer public: only the people added can see it.",
  unpublishNoAnswer:
    "No answer came, so it is not known whether it is still public. Look under “Who can open it”, and choose again if it is.",
  gives: "What they will see",
  givesNames: "The titles were given by an Agent; the real names of the fields follow them.",
  params: "Parameters they can switch",
  none: "None",

  copyLink: "Copy link",
  copied: "Copied",
  copyByHand: "It could not be copied for you; copy it from here:",
  linkUnread: "The link could not be had. Close this and open it again.",
  linkLost: "The link there was can no longer be shown. To copy one, reset the link first.",
  more: "More",
  reset: "Reset link",
  resetTitle: "Reset the link?",
  resetWhat: [
    "The old link stops working at once.",
    "The people added can still see it: those who opened it find it under “Shared with me”, and those who did not need to be sent the new link.",
  ],
  resetDone: "The link is reset, and the old one no longer works.",
  resetNoAnswer:
    "No answer came, and the link may have been reset. Close this and open it again before you copy it.",

  paused: (all) =>
    `It was changed and would give different data, so ${all ? "others" : "some people"} cannot see it now.`,
  seeChanges: "See what changed",
  resume: "Resume",
  resumeTitle: "Let them see it again?",
  resumeWho: (x) => `Who can see it again: ${x}`,
  resumed: "Resumed: they can see it again.",
  resumedSome: (who) =>
    `Resumed: ${who}. The rest were not, and still cannot see it. Look at it as it is now, and press again.`,
  resumeNoAnswer: "No answer came, and it may have been resumed. Close this and look at the list.",
  changes: "All that changed",
  queryChanged: (n) => `“${n}” was changed: they may see more rows than before.`,
  otherChanged: "The columns given, parameters, tables used or the time zone changed.",
  query: (n) => `Query ${n}`,
  param: (n) => `Parameter ${n}`,
  before: "Before",
  after: "Now",
  absent: "Not there",
  columnsAdded: (x) => `Columns added: ${x}`,
  columnsRemoved: (x) => `Columns removed: ${x}`,
  tableChanged: (n, what) =>
    tableWords(n, what, TABLE_EN, ", ", (x) => `The definition of the table ${n} changed: ${x}`),
  tableGone: (id) => `The table ${id} is gone`,
  timezone: "The time zone of the slot changed.",

  changedNow:
    "This Artifact was changed just now, so nothing was done. Look at it as it is now, and press again.",
  tooMany: (n) =>
    `Too many requests. Try again ${n === undefined ? "later" : `in ${n} ${n === 1 ? "second" : "seconds"}`}.`,
  refused: {
    malformed: "This does not look like an email address. Please check it.",
    own_email: "This is your own address.",
    no_verified_email: "Your sign-in has no verified email address, so you cannot add people.",
    too_many_shares:
      "An Artifact can be shared with 20 people at most. Remove some that are not needed.",
    already_public: "It is public already.",
    share_linked_table: "It uses data of an external read-only table and cannot be shared now.",
    share_unavailable:
      "One of its queries does not work, or a slot it uses is gone: it cannot be shared now.",
  },

  seenByAnyone: "Anyone with the link can see it",
  textChangedAt: (at) => `its title or text changed ${at}, after it was made public`,
  seenByPeople: (n) => (n === 1 ? "Shared with 1 person" : `Shared with ${n} people`),
  restored:
    "Some sharing ended because of a restore from a backup: add the people or make it public again.",
  publicMark: "Anyone with the link",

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
