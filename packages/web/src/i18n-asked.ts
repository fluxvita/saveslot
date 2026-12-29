// The words of the operations a person asks for here and confirms elsewhere (docs/spec/13-web-viewer/
// 05-browsing.md «Operations that need confirmation»). None may say that nothing happened when it may
// have, nor that something did when it only waits.

import type { AutoApplyClass, Scope } from "@fluxvita/saveslot-contract";

/** A command is between backticks (./components/Words.tsx). */
export interface AskedStrings {
  readonly submit: string;
  readonly notYet: string;
  readonly noAnswer: string;
  /** Of a narrowing, which is done at once. */
  readonly noAnswerNarrow: string;
  readonly tooMany: (seconds: number | undefined) => string;
  readonly unreadFirst: string;
  /** A narrowing that had become a widening by the time it was written. */
  readonly recordedWider: string;

  readonly issue: string;
  readonly issueFor: string;
  readonly issueName: string;
  readonly issueScopes: string;
  readonly issueReadNeeded: string;
  readonly issueRange: string;
  readonly issueAll: string;
  readonly issueSome: string;
  readonly issueChoose: string;
  readonly issueNoRange: string;
  readonly issueToken: string;
  readonly scopes: Readonly<Record<Scope, string>>;

  readonly widen: string;
  readonly widenAsk: (name: string) => string;
  readonly widenAdd: string;
  readonly widenNothing: string;
  readonly widenIsAll: string;
  readonly widenDeleting: string;
  readonly connectionGone: string;

  readonly policy: string;
  readonly policyChange: string;
  readonly policyAsk: (slot: string) => string;
  readonly policyAuto: string;
  readonly policyAutoAll: string;
  readonly policyAutoNone: string;
  readonly policyAutoNote: string;
  readonly policyUndo: string;
  readonly policyUndoOn: string;
  readonly policyUndoOff: string;
  readonly policyMine: string;
  readonly policyMineOn: string;
  readonly policyMineOff: string;
  /** A thing of the policy with how it is. */
  readonly policyOnlyYou: string;
  readonly policyElse: (how: string) => string;
  readonly policyIs: (what: string, how: string) => string;
  readonly policyWhat: string;
  readonly policyNoChange: string;
  readonly policyNoLonger: (what: string) => string;
  readonly policyFromNow: (what: string) => string;
  readonly classes: Readonly<Record<AutoApplyClass, string>>;

  readonly export: string;
  readonly exportWhat: string;
  readonly exportWhere: string;

  readonly heading: string;
  readonly titleIssue: (name: string) => string;
  readonly titleUpdate: (name: string) => string;
  readonly titlePolicy: (name: string) => string;
  readonly titleInvite: (artifact: string) => string;
  readonly titleShare: (account: string) => string;
  readonly waiting: (until: string) => string;
  readonly openPage: string;
  readonly signInFirst: string;
  readonly orTerminal: string;
  readonly inTerminal: string;
  readonly reload: string;
  readonly unread: string;
  /** With `unread`: the status as an earlier one. */
  readonly wasWaiting: (until: string) => string;
  readonly wasExecuting: string;
  readonly executing: string;
  readonly doneIssue: (name: string) => string;
  readonly doneUpdate: (name: string) => string;
  readonly donePolicy: (name: string) => string;
  readonly doneExport: string;
  readonly doneInvite: string;
  readonly doneShare: (account: string) => string;
  readonly failed: string;
  readonly failedIssue: string;
  readonly failedPolicy: string;
  readonly failedExport: string;
  readonly failedInvite: string;
  readonly failedShare: string;
  readonly failedReason: string;
  readonly notDone: Readonly<Record<"rejected" | "expired" | "voided", string>>;
  readonly unknown: string;
  readonly unknownPolicy: string;
  readonly unknownExport: string;
  readonly unknownShare: string;

  readonly leaveWaiting: (n: number) => string;
  readonly leaveExecuting: (n: number) => string;
  readonly leaveUnread: string;
  readonly leaveNone: string;
}

export const ASKED_ZH: AskedStrings = {
  submit: "提交，等待确认",
  notYet: "按下之后还不会执行：要在这一页之外确认一次。",
  noAnswer: "没有收到回答，不知道这项操作有没有记下。内容不改、再按一次，不会重复记下。",
  noAnswerNarrow:
    "没有收到回答，它的范围可能已经收窄。请先关闭并刷新列表，看现在的范围，再决定要不要重试。",
  tooMany: (n) =>
    `请求太多，或等待确认的操作已满。${n === undefined ? "请稍后" : `请在 ${n} 秒后`}再试；在终端运行 \`saveslot approve\` 可以看到等待确认的操作，确认或拒绝其中几项就能腾出名额。`,
  unreadFirst: "读不到现在的状态，所以还不能提交。请关闭后重试。",
  recordedWider: "它的范围刚才已经变小，这样改成了放宽，所以还没有执行，正在等你确认。",

  issue: "签发连接",
  issueFor:
    "这里签发的令牌，给自己写的程序用（连接器、脚本）。接入现成的 Agent，请在终端运行 `saveslot connect`，或在那个 Agent 里授权，不用在这里签发。",
  issueName: "名字",
  issueScopes: "权限",
  issueReadNeeded: "每个连接都要有 saveslot.read：写入之前也要先读。",
  issueRange: "数据空间范围",
  issueAll: "全部，含以后新建的",
  issueSome: "只限选中的空间",
  issueChoose: "选择数据空间",
  issueNoRange: "请先选范围。",
  issueToken: "新令牌只在你确认的地方显示一次，这一页拿不到它。",
  scopes: {
    "saveslot.read": "读取数据、历史和来源",
    "saveslot.write": "写入、更正和撤销记录",
    "saveslot.schema": "建立和修改表结构",
    "saveslot.delete": "删除数据，不再另外问你",
    "saveslot.artifact": "新建、修改和删除 Artifact",
  },

  widen: "放宽范围",
  widenAsk: (name) =>
    `让「${name}」多访问一些数据空间，含它们以前的历史。这里只能加；要减少，请用「收窄范围」。`,
  widenAdd: "加入",
  widenNothing: "没有别的空间可以加入，只能改成全部。",
  widenIsAll: "它现在已经能访问全部空间。",
  widenDeleting:
    "正在等待删除的空间不会列在这里，已在范围里的会一并移出。之后若撤回那次删除，要用命令行加回：",
  connectionGone: "这个连接已经不在了，或已被吊销、停用。请关闭后刷新。",

  policy: "策略",
  policyChange: "改策略",
  policyAsk: (slot) =>
    `「${slot}」里哪些事不经确认就生效。之后提交的结构改动、撤回与撤销照新的策略；还没处理的事项由谁来确认，也从那时起照它。已经生效的不变。`,
  policyAuto: "不经确认就生效的结构改动",
  policyAutoAll: "全部八类",
  policyAutoNone: "没有，都要确认",
  policyAutoNote: "要重建已有数据的表的改动，总要确认。",
  policyUndo: "撤回或撤销别人写的内容",
  policyUndoOn: "等你确认",
  policyUndoOff: "直接生效",
  policyMine: "删掉或改掉东西的结构改动",
  policyMineOn: "只有你能确认",
  policyMineOff: "能改结构的连接也能确认",
  policyOnlyYou: "要你本人确认的",
  policyElse: (how) => `不勾：${how}`,
  policyIs: (what, how) => `${what}：${how}`,
  policyWhat: "这次改动",
  policyNoChange: "还没有改动。",
  policyNoLonger: (x) => `以后不再经人确认：${x}`,
  policyFromNow: (x) => `从此要确认：${x}`,
  classes: {
    add_table: "新增基础表",
    add_derived_table: "新增派生表",
    add_optional_field: "新增可选字段",
    description: "只改说明与别名",
    rename_unused: "给没人在用的东西改名",
    loosen_constraint: "放宽约束",
    duplicate_keys: "改疑似重复的判据",
    restructure_unused: "改没人在用、从未写入的表的结构",
  },

  export: "导出",
  exportWhat: "导出全部数据空间的数据和源数据原文。不含等待删除的内容、Artifact 和读取记录。",
  exportWhere: "确认之后，文件由确认的地方给你，不经过这一页。",

  heading: "等待确认的操作",
  titleIssue: (n) => `签发连接「${n}」`,
  titleUpdate: (n) => `改「${n}」的数据空间范围`,
  titlePolicy: (n) => `改「${n}」的策略`,
  titleInvite: (n) => `邀请别人看「${n}」`,
  titleShare: (n) => `分享给「${n}」`,
  waiting: (until) => `还没有执行，等你确认。${until} 过期。`,
  openPage: "打开确认页",
  signInFirst: "确认时要重新登录一次。确认页在新标签页打开。",
  orTerminal: "也可以在终端运行",
  inTerminal: "请在终端运行",
  reload: "重新载入这一页后，这里不再显示它；它仍会等到过期。",
  unread: "读不到它现在的状态，正在重试。",
  wasWaiting: (until) => `上次读到时，它还在等你确认，${until} 过期。`,
  wasExecuting: "上次读到时，它正在执行。",
  executing: "正在执行，还没有结果。",
  doneIssue: (n) =>
    `已签发「${n}」。令牌只在你确认的地方显示了一次；没存下来，就吊销这个连接再签发。`,
  doneUpdate: (n) => `已改「${n}」的数据空间范围。`,
  donePolicy: (n) => `已改「${n}」的策略。`,
  doneExport: "下载已开始，有没有写完看确认的地方：浏览器或终端。",
  doneInvite: "邀请已发出。链接在确认的那一页上，只显示一次；没有抄下来就撤回这份邀请，另发一份。",
  doneShare: (n) => `「${n}」现在看得到了。`,
  failed: "没有得到成功的结果，但它可能已经生效。先看连接列表，再决定要不要重新发起。",
  failedIssue: "列表里已有这个连接、而你没见到它的令牌时，吊销它再签发。",
  failedPolicy: "没有得到成功的结果，但它可能已经生效。先看下面当前的策略，再决定要不要重新发起。",
  failedExport: "没有得到成功的结果，但文件可能已经写出。先看写出的文件，再决定要不要重新发起。",
  failedInvite:
    "没有得到成功的结果，但邀请可能已经发出。先看分享里的邀请；有、而你没拿到链接的，撤回它再发。",
  failedShare: "没有得到成功的结果，但它可能已经生效。先看分享的列表，再决定要不要重新发起。",
  failedReason: "如果有原因，在你确认的地方。",
  notDone: {
    rejected: "已拒绝，没有执行。需要时可以重新发起。",
    expired: "已过期，没有执行。需要时可以重新发起。",
    voided: "已作废，没有执行。需要时可以重新发起。",
  },
  unknown: "查不到这项操作了，不知道结果。先看连接列表，再决定要不要重新发起。",
  unknownPolicy: "查不到这项操作了，不知道结果。先看下面当前的策略，再决定要不要重新发起。",
  unknownExport: "查不到这项操作了，不知道结果。先看有没有写出的文件，再决定要不要重新发起。",
  unknownShare: "查不到这项操作了，不知道结果。先看分享的列表，再决定要不要重新发起。",

  leaveWaiting: (n) => `有 ${n} 项操作还在等待确认，退出后会作废，不会执行。`,
  leaveExecuting: (n) => `有 ${n} 项操作正在执行，退出不会停下它，会照常执行完。`,
  leaveUnread: "有的操作读不到现在的状态：还在等待的会作废，正在执行的会照常执行完。",
  leaveNone: "已经没有等待确认的操作。",
};

const s = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export const ASKED_EN: AskedStrings = {
  submit: "Submit for confirmation",
  notYet: "This does not do it yet: it has to be confirmed once, outside this page.",
  noAnswer:
    "No answer came, so it is not known whether this was recorded. Sent again unchanged, it is not recorded twice.",
  noAnswerNarrow:
    "No answer came, and the range may have been narrowed already. Close this, refresh the list and look at the range before trying again.",
  tooMany: (n) =>
    `Too many requests, or too many operations waiting for confirmation. Try again ${n === undefined ? "later" : `in ${s(n, "second", "seconds")}`}. Running \`saveslot approve\` in a terminal lists the operations that wait; confirming or refusing some of them makes room.`,
  unreadFirst:
    "How it stands now could not be read, so nothing can be sent. Close this and try again.",
  recordedWider:
    "Its range had just become smaller, so this would widen it: not done yet, it waits for you to confirm it.",

  issue: "Issue connection",
  issueFor:
    "A token issued here is for a program of your own (a connector, a script). To connect an existing agent, run `saveslot connect` in a terminal or authorize it from that agent; nothing has to be issued here.",
  issueName: "Name",
  issueScopes: "Scopes",
  issueReadNeeded: "Every connection needs saveslot.read: a write reads first.",
  issueRange: "Slot range",
  issueAll: "All, later ones included",
  issueSome: "Only the slots chosen",
  issueChoose: "Choose slots",
  issueNoRange: "Choose a range first.",
  issueToken: "The new token is shown once, where you confirm it. This page does not get it.",
  scopes: {
    "saveslot.read": "Read data, history and sources",
    "saveslot.write": "Write, correct and revoke records",
    "saveslot.schema": "Create tables and change their structure",
    "saveslot.delete": "Delete data, without asking you again",
    "saveslot.artifact": "Create, change and delete Artifacts",
  },

  widen: "Widen range",
  widenAsk: (name) =>
    `Lets “${name}” reach more slots, their past history included. Slots can only be added here; to take some away, use “Narrow range”.`,
  widenAdd: "Add",
  widenNothing: "There is no other slot to add; the range can only become all.",
  widenIsAll: "It can reach every slot already.",
  widenDeleting:
    "A slot waiting to be deleted is not listed here, and one in the range is taken out of it. If that deletion is cancelled later, give the slot back on the command line:",
  connectionGone:
    "This connection is no longer there, or is revoked or disabled. Close this and refresh.",

  policy: "Policy",
  policyChange: "Change policy",
  policyAsk: (slot) =>
    `What takes effect in “${slot}” without being confirmed. Schema changes, undos and revokes made after it is changed follow the new policy, and so does who may confirm what is still pending. What already took effect does not change.`,
  policyAuto: "Schema changes that take effect without confirmation",
  policyAutoAll: "All eight kinds",
  policyAutoNone: "None: each is confirmed",
  policyAutoNote: "A change that rebuilds a table with data always has to be confirmed.",
  policyUndo: "An undo or a revoke of what another wrote",
  policyUndoOn: "Waits for you",
  policyUndoOff: "Takes effect at once",
  policyMine: "A schema change that removes or alters something",
  policyMineOn: "Only you can confirm it",
  policyMineOff: "A connection that may change the schema can confirm it too",
  policyOnlyYou: "What only you can confirm",
  policyElse: (how) => `Not ticked: ${how}`,
  policyIs: (what, how) => `${what}: ${how}`,
  policyWhat: "What this changes",
  policyNoChange: "Nothing is changed yet.",
  policyNoLonger: (x) => `No longer confirmed by a person: ${x}`,
  policyFromNow: (x) => `To be confirmed from now on: ${x}`,
  classes: {
    add_table: "Adding a base table",
    add_derived_table: "Adding a derived table",
    add_optional_field: "Adding an optional field",
    description: "Changing only descriptions and aliases",
    rename_unused: "Renaming something nobody uses",
    loosen_constraint: "Loosening a constraint",
    duplicate_keys: "Changing the criteria for suspected duplicates",
    restructure_unused: "Restructuring a table that nobody uses and that was never written",
  },

  export: "Export",
  exportWhat:
    "Exports the data and the source data in full of every slot, without what waits to be deleted, Artifacts and the read records.",
  exportWhere: "Where you confirm it, you are given the file; it does not come to this page.",

  heading: "Operations to confirm",
  titleIssue: (n) => `Issue the connection “${n}”`,
  titleUpdate: (n) => `Change the slot range of “${n}”`,
  titlePolicy: (n) => `Change the policy of “${n}”`,
  titleInvite: (n) => `Invite someone to see “${n}”`,
  titleShare: (n) => `Share with “${n}”`,
  waiting: (until) => `Not done yet: it waits for you to confirm it. It expires at ${until}.`,
  openPage: "Open the confirmation page",
  signInFirst: "You sign in again to confirm it. The page opens in a new tab.",
  orTerminal: "Or run in a terminal:",
  inTerminal: "Run in a terminal:",
  reload: "Once this page is loaded again it is not shown here; it still waits until it expires.",
  unread: "How it stands now could not be read; trying again.",
  wasWaiting: (until) => `When last read, it waited for you to confirm it, until ${until}.`,
  wasExecuting: "When last read, it was being carried out.",
  executing: "Being carried out; there is no result yet.",
  doneIssue: (n) =>
    `“${n}” is issued. Its token was shown once, where you confirmed it; if you did not keep it, revoke this connection and issue another.`,
  doneUpdate: (n) => `The slot range of “${n}” is changed.`,
  donePolicy: (n) => `The policy of “${n}” is changed.`,
  doneExport:
    "The download has begun; whether the file is whole is said where you confirmed it, by the browser or the terminal.",
  doneInvite:
    "The invitation is made. Its link is on the page where you confirmed it, shown once; if you did not copy it, withdraw this invitation and make another.",
  doneShare: (n) => `“${n}” can see it now.`,
  failed:
    "No successful result came back, but it may have taken effect. Look at the list of connections before asking again.",
  failedIssue:
    "When the connection is in the list and you did not see its token, revoke it and issue another.",
  failedPolicy:
    "No successful result came back, but it may have taken effect. Look at the policy below before asking again.",
  failedExport:
    "No successful result came back, but the file may have been written. Look at the file before asking again.",
  failedInvite:
    "No successful result came back, but the invitation may have been made. Look under Sharing; when it is there and you did not get its link, withdraw it and make another.",
  failedShare:
    "No successful result came back, but it may have taken effect. Look under Sharing before asking again.",
  failedReason: "The reason, if there is one, is where you confirmed it.",
  notDone: {
    rejected: "Refused: it was not done. You can ask for it again.",
    expired: "Expired: it was not done. You can ask for it again.",
    voided: "Voided: it was not done. You can ask for it again.",
  },
  unknown:
    "This operation can no longer be looked up, so its result is not known. Look at the list of connections before asking again.",
  unknownPolicy:
    "This operation can no longer be looked up, so its result is not known. Look at the policy below before asking again.",
  unknownExport:
    "This operation can no longer be looked up, so its result is not known. Look for the file before asking again.",
  unknownShare:
    "This operation can no longer be looked up, so its result is not known. Look under Sharing before asking again.",

  leaveWaiting: (n) =>
    `${s(n, "operation still waits", "operations still wait")} for confirmation. Signing out voids ${n === 1 ? "it" : "them"}: not done.`,
  leaveExecuting: (n) =>
    `${s(n, "operation is", "operations are")} being carried out. Signing out does not stop ${n === 1 ? "it" : "them"}.`,
  leaveUnread:
    "How some operations stand could not be read: those that still wait are voided, and those being carried out go on to their end.",
  leaveNone: "No operation waits for confirmation any more.",
};
