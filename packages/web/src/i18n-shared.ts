// The words of sharing (docs/spec/13-web-viewer/05-browsing.md «Sharing»). A page of what
// someone else shares says that something cannot be seen, never why: the service does not say either.

import type { ArtifactShare } from "@fluxvita/saveslot-contract";

export interface SharedStrings {
  readonly heading: string;
  readonly subtitle: string;
  readonly emptyTitle: string;
  readonly emptyDesc: string;
  /** The name is the sharer's own word for themselves. */
  readonly from: (name: string) => string;
  readonly fromNone: string;
  readonly unverified: string;
  readonly since: (at: string) => string;
  readonly notAvailable: string;
  readonly unreadTitle: string;
  readonly unread: string;
  /** What is shown is of the evaluation at `at`. */
  readonly notUpdated: (at: string) => string;
  /** The same, when what is shown is for the parameters chosen before. */
  readonly notUpdatedForChoice: (at: string) => string;

  // The owner's side («Sharing one's own Artifact»).
  readonly sharing: string;
  /** The button of the line above the Artifact. */
  readonly view: string;
  readonly sharesUnread: string;
  /** Above the Artifact, what the owner has to see to; each with how many. */
  readonly pausedCount: (n: number) => string;
  readonly restoredCount: (n: number) => string;
  readonly acceptedCount: (n: number) => string;
  readonly columns: string;
  readonly params: string;
  readonly none: string;
  readonly whyNot: (blocked: string | undefined) => string;
  readonly whyNotResume: (blocked: string) => string;

  /** One's own name («One's own name»). */
  readonly own: {
    readonly title: string;
    readonly label: string;
    readonly save: string;
    readonly clear: string;
    readonly whoSees: string;
    readonly records: string;
    readonly without: string;
    readonly tooLong: (max: number) => string;
    readonly malformed: string;
    readonly noAnswer: string;
    /** In the dialog that invites. */
    readonly shown: string;
    readonly none: string;
    readonly unread: string;
    readonly fill: string;
    readonly change: string;
    /** The account's place in the header, by the account's name. */
    readonly open: (account: string) => string;
  };

  readonly invite: string;
  readonly inviteQuota: string;
  readonly confirmLater: string;
  readonly live: string;
  readonly agentWords: string;
  readonly notTakenBack: string;
  readonly confirm: string;
  readonly account: string;
  /** Of a share: there is no code to compare. */
  readonly accountOnly: string;
  readonly code: string;
  readonly codeIs: (code: string) => string;
  readonly codeHint: string;
  readonly resume: string;
  /** By the refusal's `reason`. */
  readonly refused: Readonly<Record<string, string>>;

  readonly changes: string;
  readonly moreRows: string;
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

  readonly invitations: string;
  readonly noInvitations: string;
  readonly nobodyYet: string;
  readonly madeAt: (at: string) => string;
  readonly invitationWaiting: (until: string) => string;
  readonly invitationAccepted: string;
  readonly invitationStalled: string;
  readonly acceptedBlocked: string;
  readonly invitationExpired: string;
  readonly shares: string;
  readonly noShares: string;
  readonly accountUnknown: string;
  readonly confirmedAt: (at: string) => string;
  readonly shareStates: Readonly<Record<ArtifactShare["state"], string>>;

  readonly withdraw: string;
  readonly withdrawInvitation: string;
  readonly withdrawShare: (account: string) => string;
  readonly withdrawn: string;
  readonly takeOff: string;
  readonly takeOffWhat: string;
  readonly takenOff: string;
  readonly withdrawGone: string;
  readonly withdrawNoAnswer: string;

  /** In the dialog that deletes the Artifact. */
  readonly deleteShared: (n: number) => string;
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
  subtitle: "别的账户分享给你看的页面。名字是分享的人自己填的，SaveSlot 没有核实过。",
  emptyTitle: "还没有人分享给你",
  emptyDesc: "接受了别人的邀请，并由对方确认之后，会出现在这里。",
  from: (name) => `分享的人：${name}`,
  fromNone: "分享的人没有填名字",
  unverified: "名字由分享的人自己填写，SaveSlot 没有核实过。",
  since: (at) => `${at} 起`,
  notAvailable: "现在看不了，可以问分享的人",
  unreadTitle: "读不到",
  unread: "暂时读不到，稍后再试",
  notUpdated: (at) => `没能更新，显示的内容截至 ${at}。`,
  notUpdatedForChoice: (at) => `没能按新的选择更新，显示的仍是之前选择的结果，截至 ${at}。`,

  sharing: "分享",
  view: "查看分享",
  sharesUnread: "读不到现在的分享情况，不知道有没有在分享。",
  pausedCount: (n) => `${n} 份分享已暂停，对方现在看不到。`,
  restoredCount: (n) => `${n} 份分享因为从备份恢复而失效，要重新分享。`,
  acceptedCount: (n) => `${n} 份邀请已被接受，等你确认。`,
  columns: "对方会看到的列，按查询列出",
  params: "对方能切换的参数",
  none: "没有",
  whyNot: (b) =>
    b === "share_linked_table"
      ? "现在不能分享：它用到了外部只读表的数据，分享后对方每次打开，都会以你的身份去提供方取数据。"
      : b === "share_unavailable"
        ? "现在不能分享：它有查询用不了，或者引用的数据空间已经不在。"
        : "情况已经变了，现在不能这样做。请关闭后重新打开，看现在的状态。",
  whyNotResume: (b) =>
    b === "share_linked_table"
      ? "现在不能恢复：它用到了外部只读表的数据。"
      : "现在不能恢复：它有查询用不了，或者引用的数据空间已经不在。",

  own: {
    title: "你的名字",
    label: "名字",
    save: "保存",
    clear: "清掉名字",
    whoSees: "收到你邀请的人、看你分享的页面的人会看到这个名字，用来认出是谁分享的。",
    records: "你自己的记录里，写明是你做的地方也用它，能读这些记录的连接看得到。",
    without: "可以不填：对方会看到「分享的人没有填名字」，不会看到你的账户名。",
    tooLong: (max) => `名字最多 ${max} 个字符。`,
    malformed: "这个名字不能用：不能含换行等控制字符。",
    noAnswer: "没有收到答复，可能已经保存了。可以再试一次。",
    shown: "对方看到的你的名字",
    none: "你还没有填名字，对方会看到「分享的人没有填名字」",
    unread: "没能读到你的名字，不影响发出邀请。",
    fill: "填写名字",
    change: "修改名字",
    open: (account) => `${account}：你的名字`,
  },
  invite: "发出邀请",
  inviteQuota: "未完结的邀请也有上限，可以撤回不用的。",
  confirmLater: "对方接受之后，还要你再确认一次才生效。",
  live: "对方看到的是实时结果，以后写入的数据也看得到。",
  agentWords: "Agent 以后改的标题与文字，对方立刻看到。",
  notTakenBack: "撤回之前对方已经看到的，收不回来。",
  confirm: "确认分享",
  account: "接受邀请的账户（账户名来自对方的登录，可能是对方自己起的；请核对短码）",
  accountOnly: "对方的账户（账户名来自对方的登录，可能是对方自己起的）",
  code: "对方的短码",
  codeIs: (c) => `短码 ${c}`,
  codeHint:
    "对方接受邀请的页面上有同一个短码。请用别的方式向对方核对；对不上，或者不是你要给的人，就撤回这份邀请。",
  resume: "恢复分享",
  refused: {
    changed: "会给出的内容刚才变了，还没有发起。请关闭后重新打开，看过再提交。",
    already_has_access: "这个账户已经能看到它了，这份邀请可以撤回。",
    invitation_used: "这份邀请已经确认过了。请关闭后刷新。",
    invitation_withdrawn: "这份邀请已经撤回。请关闭后刷新。",
    share_linked_table: "它用到了外部只读表的数据，现在不能分享。",
    share_unavailable: "它有查询用不了，或者引用的数据空间已经不在，现在不能分享。",
  },

  changes: "上次确认之后改了什么",
  moreRows: "查询改过，对方看到的行可能变多。",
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

  invitations: "邀请",
  noInvitations: "没有未完结的邀请。",
  nobodyYet: "还没有人接受",
  madeAt: (at) => `${at} 发出`,
  invitationWaiting: (until) => `等对方接受，${until} 过期。`,
  invitationAccepted: "已接受，等你确认；确认之前对方看不到。",
  invitationStalled: "上次确认没有做完，请再确认一次。",
  acceptedBlocked: "已接受，但现在不能确认，原因见上面。",
  invitationExpired: "已过期，没有生效。",
  shares: "分享的账户",
  noShares: "没有分享给任何人。",
  accountUnknown: "查不到的账户",
  confirmedAt: (at) => `${at} 确认`,
  shareStates: {
    active: "对方看得到。",
    not_opened: "对方还没打开过。",
    expired: "30 天没有打开，已经过期；可以重新添加。",
    paused: "已暂停：会给出的内容变了，恢复之前对方看不到。",
    source_removed: "数据来源不在，对方现在看不到。",
    restored: "因为从备份恢复而失效，对方看不到；要重新分享。",
    account_unknown: "查不到对方是哪个账户，多半已注销；没有人能用这份分享。",
  },

  withdraw: "撤回",
  withdrawInvitation: "撤回这份邀请，它的链接从此不能用。要再邀请，得另发一份。",
  withdrawShare: (a) => `从此「${a}」看不到这个页面；已经看到的收不回来。`,
  withdrawn: "已撤回。",
  takeOff: "从列表去掉",
  takeOffWhat: "这份分享已经没有人能用，只是从列表里去掉。",
  takenOff: "已从列表去掉。",
  withdrawGone: "它已经不在了。请关闭后刷新。",
  withdrawNoAnswer: "没有收到回答，可能已经撤回。请关闭后刷新，看现在的状态。",

  deleteShared: (n) => `它正分享给 ${n} 个账户，删除后对方就看不到。`,
  deleteChecking: "正在查它有没有在分享……",
  deleteUnread: "没能查到它是否在分享。如果在，删除后对方就看不到。",
};

export const SHARED_EN: SharedStrings = {
  heading: "Shared with me",
  subtitle:
    "Artifacts that other accounts let you see. The names are the ones the people who share gave themselves; SaveSlot has not verified them.",
  emptyTitle: "Nothing is shared with you yet",
  emptyDesc: "One appears here once you accepted an invitation and the other person confirmed it.",
  from: (name) => `Shared by: ${name}`,
  fromNone: "The person who shared it has not given a name",
  unverified: "The name is the one they gave themselves; SaveSlot has not verified it.",
  since: (at) => `since ${at}`,
  notAvailable: "Not available now; you can ask the person who shared it",
  unreadTitle: "Could not be read",
  unread: "Could not be read just now; try again later",
  notUpdated: (at) => `Could not be updated. What is shown is as of ${at}.`,
  notUpdatedForChoice: (at) =>
    `Could not be updated for your new choice. What is shown is still for the one before, as of ${at}.`,

  sharing: "Sharing",
  view: "View sharing",
  sharesUnread: "How it is shared could not be read, so it is not known whether it is.",
  pausedCount: (n) =>
    n === 1
      ? "1 share is paused: the other person cannot see it now."
      : `${n} shares are paused: the other people cannot see it now.`,
  restoredCount: (n) =>
    n === 1
      ? "1 share ended because of a restore from a backup and has to be made again."
      : `${n} shares ended because of a restore from a backup and have to be made again.`,
  acceptedCount: (n) =>
    n === 1
      ? "1 invitation was accepted and waits for you to confirm it."
      : `${n} invitations were accepted and wait for you to confirm them.`,
  columns: "Columns they will see, by query",
  params: "Parameters they can switch",
  none: "None",
  whyNot: (b) =>
    b === "share_linked_table"
      ? "It cannot be shared now: it uses data of an external read-only table, which each opening would fetch from the provider as you."
      : b === "share_unavailable"
        ? "It cannot be shared now: one of its queries does not work, or a slot it uses is gone."
        : "This changed, and cannot be done now. Close this and open it again to see how it stands.",
  whyNotResume: (b) =>
    b === "share_linked_table"
      ? "It cannot be resumed now: it uses data of an external read-only table."
      : "It cannot be resumed now: one of its queries does not work, or a slot it uses is gone.",

  own: {
    title: "Your name",
    label: "Name",
    save: "Save",
    clear: "Clear the name",
    whoSees:
      "Shown to the people you invite and to those who view what you share, so that they can tell who it is from.",
    records:
      "It also stands in your own records where you did something, for the connections that read them.",
    without:
      "You can leave it empty: they then see that the person who shared it has not given a name, and not your account name.",
    tooLong: (max) => `A name has at most ${max} characters.`,
    malformed: "This name cannot be used: it may not have line breaks or other control characters.",
    noAnswer: "There was no answer; the name may have been saved. You can try again.",
    shown: "Your name, as they see it",
    none: "You have not given a name, and they will see that",
    unread: "Your name could not be read; you can invite all the same.",
    fill: "Give a name",
    change: "Change the name",
    open: (account) => `${account}: your name`,
  },
  invite: "Invite someone",
  inviteQuota: "Open invitations are limited too; you can withdraw the ones you do not need.",
  confirmLater: "After they accept, nothing is shared until you confirm once more.",
  live: "They see live results, data written later included.",
  agentWords: "Titles and text an Agent changes later are shown to them at once.",
  notTakenBack: "What they saw before you withdraw it cannot be taken back.",
  confirm: "Confirm sharing",
  account:
    "The account that accepted (its name comes from how they sign in, and may be one they chose; compare the code)",
  accountOnly:
    "The other account (its name comes from how they sign in, and may be one they chose)",
  code: "Their code",
  codeIs: (c) => `code ${c}`,
  codeHint:
    "The page where they accepted shows the same code. Ask them for it some other way; if it differs, or this is not the person you mean, withdraw this invitation.",
  resume: "Resume sharing",
  refused: {
    changed:
      "What would be shared has just changed, so nothing was asked for. Close this, open it again and look before you submit.",
    already_has_access: "This account can see it already; this invitation can be withdrawn.",
    invitation_used: "This invitation was confirmed already. Close this and refresh.",
    invitation_withdrawn: "This invitation was withdrawn. Close this and refresh.",
    share_linked_table: "It uses data of an external read-only table and cannot be shared now.",
    share_unavailable:
      "One of its queries does not work, or a slot it uses is gone: it cannot be shared now.",
  },

  changes: "Changed since you last confirmed",
  moreRows: "A query changed: they may see more rows than before.",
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

  invitations: "Invitations",
  noInvitations: "No open invitation.",
  nobodyYet: "Nobody has accepted yet",
  madeAt: (at) => `Made ${at}`,
  invitationWaiting: (until) => `Waits to be accepted; it expires ${until}.`,
  invitationAccepted:
    "Accepted: it waits for you to confirm it, and nothing is shared before that.",
  invitationStalled: "The last confirmation did not finish: confirm it once more.",
  acceptedBlocked: "Accepted, but it cannot be confirmed now, for the reason above.",
  invitationExpired: "Expired: nothing was shared.",
  shares: "Accounts",
  noShares: "It is shared with nobody.",
  accountUnknown: "An account that cannot be found",
  confirmedAt: (at) => `Confirmed ${at}`,
  shareStates: {
    active: "They can see it.",
    not_opened: "They have not opened it yet.",
    expired: "Not opened for 30 days, and expired: they can be added again.",
    paused: "Paused: what would be shared changed, and they cannot see it until you resume it.",
    source_removed: "Its data source is gone: they cannot see it now.",
    restored:
      "Ended by a restore from a backup: they cannot see it, and it has to be shared again.",
    account_unknown:
      "Which account this was cannot be found, most likely because it was closed; nobody can use this share.",
  },

  withdraw: "Withdraw",
  withdrawInvitation:
    "Withdraws this invitation: its link no longer works. To invite someone again, make another.",
  withdrawShare: (a) =>
    `“${a}” can no longer see this Artifact. What they already saw cannot be taken back.`,
  withdrawn: "Withdrawn.",
  takeOff: "Take off the list",
  takeOffWhat: "Nobody can use this share any more: this only takes it off the list.",
  takenOff: "Taken off the list.",
  withdrawGone: "It is no longer there. Close this and refresh.",
  withdrawNoAnswer:
    "No answer came, and it may have been withdrawn already. Close this and refresh to see how it stands.",

  deleteShared: (n) =>
    n === 1
      ? "It is shared with 1 account, which can no longer see it once it is deleted."
      : `It is shared with ${n} accounts, which can no longer see it once it is deleted.`,
  deleteChecking: "Looking whether it is shared…",
  deleteUnread:
    "It could not be read whether it is shared. If it is, the others can no longer see it once it is deleted.",
};
