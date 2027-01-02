// The words of the kind `operation` of the confirmation page (docs/spec/13-web-viewer/
// 08-reverification.md «The confirmation page»), in English and in Chinese: what the page of every
// operation says, and what each operation says of itself. Names and values are passed in; the page
// escapes them where it is made.

import type { Asker, PendingKind } from "@fluxvita/saveslot-service";
import type { Lang } from "./texts.ts";

/** What one operation says of itself. */
export interface OperationWords {
  readonly title: string;
  readonly action: string;
  readonly consequence: string;
}

interface Started {
  readonly ago: number;
  readonly left: number;
  readonly at: string;
}

/** What sharing an Artifact says besides (12-artifacts/06-sharing «8. In effect at once»). */
export interface ShareTexts {
  readonly artifact: string;
  readonly columns: string;
  readonly params: string;
  readonly noParams: string;
  readonly account: string;
  readonly code: string;
  readonly codeHint: string;
  /** The other account can no longer be read: the page cannot say who it is. */
  readonly nobody: string;
  /** It could not be read just now; it may be there. */
  readonly unread: string;
  readonly changes: string;
  readonly query: (name: string) => string;
  readonly param: (name: string) => string;
  readonly before: string;
  readonly after: string;
  readonly absent: string;
  readonly moreRows: string;
  readonly columnsAdded: string;
  readonly columnsRemoved: string;
  readonly tables: string;
  readonly timezone: string;
  readonly link: string;
  readonly lostLink: string;
}

export interface OperationTexts {
  /** By the front end that asked. */
  readonly started: Readonly<Record<Asker["from"], (o: Started) => string>>;
  /** The link back to it. */
  readonly back: Readonly<Record<Asker["from"], string>>;
  readonly refuse: string;
  readonly refused: string;
  readonly gone: string;
  readonly again: string;
  readonly signInAgain: string;
  /** After signing in again brought no newer sign-in. */
  readonly notAgain: string;
  /** Beside signing in again; `file`: an export, which is written to one. */
  readonly orCommandLine: (id: string, file: boolean) => string;
  readonly commandLine: (id: string) => string;
  readonly unsure: string;
  /** An export that failed before its first line: no file was given. */
  readonly noFile: string;
  readonly changed: string;
  readonly closed: string;
  readonly notNow: string;
  readonly exportAfter: (seq: number) => string;
  readonly exportPending: string;
  /** Under what an export's page says of itself: the other way. */
  readonly downloadOr: (id: string) => string;
  readonly downloadBegan: string;
  readonly name: string;
  readonly shortened: (all: number) => string;
  readonly permissions: string;
  readonly slots: string;
  readonly slot: string;
  readonly added: string;
  readonly allSlots: string;
  readonly autoAdded: string;
  readonly autoRemoved: string;
  readonly undoConfirms: string;
  readonly undoApplies: string;
  readonly inPerson: string;
  readonly anyone: string;
  readonly once: string;
  readonly token: string;
  readonly lostToken: string;
  readonly done: string;
  readonly share: ShareTexts;
  readonly of: Readonly<Record<PendingKind, OperationWords>>;
}

const min = (n: number) => `${n} ${n === 1 ? "minute" : "minutes"}`;

const startedEn = (where: string, o: Started) =>
  `Started from ${where} about ${min(o.ago)} ago; expires in about ${min(o.left)} (${o.at}). If you did not start it, refuse it.`;
const startedZh = (where: string, o: Started) =>
  `由${where}在约 ${o.ago} 分钟前发起，约 ${o.left} 分钟后过期（${o.at}）。不是你刚才发起的，就拒绝。`;

const EN: OperationTexts = {
  started: {
    viewer: (o) => startedEn("the web viewer", o),
    console: (o) => startedEn("your provider's web app", o),
  },
  back: { viewer: "Back to the web viewer", console: "Back to your provider's web app" },
  refuse: "Refuse",
  refused: "Refused. This request is closed and nothing was done.",
  gone: "This link is not valid. Go back to where you started and start again.",
  again: "Sign in again before this is done, so that no other page can do it for you.",
  signInAgain: "Sign in again to continue",
  notAgain:
    "You came back with a sign-in from before, so this cannot be done yet. Sign in again in full: the sign-in page has to check that it is you, with your password or a code, for example. Going on there without that is not enough.",
  orCommandLine: (id, file) =>
    `It can also be done on the command line: saveslot approve ${id}${file ? " -o <file> [--encrypt]" : ""}`,
  commandLine: (id) =>
    `This can only be done on the command line here. Run: saveslot approve ${id}. You can still refuse it on this page.`,
  unsure:
    "No result came back; it may have been done. Go back to where you started and check the list before you start again.",
  noFile:
    "The download could not begin, so no file was given. Go back to where you started and start again.",
  changed:
    "This changed after you started, so nothing was done. Go back to where you started, look at it as it is now, then start again.",
  closed: "This request is no longer waiting. Nothing more was done.",
  notNow: "Your SaveSlot could not be reached just now, so nothing was done. You can try again.",
  exportAfter: (seq) => `Only what was written after position ${seq}.`,
  exportPending: "Includes what waits to be deleted.",
  downloadOr: (id) =>
    `For an encrypted file, or a large one over a poor connection, use the command line instead: saveslot approve ${id} -o <file> [--encrypt].`,
  downloadBegan:
    "The download was started from here before; your browser says whether it finished. If the file is not whole, go back to where you started and start again.",
  name: "Name (typed when this was started, not written by SaveSlot)",
  shortened: (all) => `Shortened: it has ${all} characters.`,
  permissions: "Permissions",
  slots: "Slots",
  slot: "Slot",
  added: "Added",
  allSlots: "All slots, including ones created later",
  autoAdded: "Schema changes that will take effect without being confirmed, added",
  autoRemoved: "Schema changes that will need to be confirmed, added",
  undoConfirms: "Only you will be able to confirm an undo or a revoke of what another wrote",
  undoApplies: "An undo or a revoke of what another wrote will no longer wait for you",
  inPerson: "Only you will be able to confirm a schema change that takes something away",
  anyone:
    "Any connection that may change the schema will be able to confirm one that takes something away",
  once: "Shown only this once. Copy it now.",
  token: "Token",
  lostToken: "If you lose it, revoke this connection and issue another.",
  done: "Done.",
  share: {
    artifact: "Artifact",
    columns: "Columns they will see, by query",
    params: "Parameters they can switch",
    noParams: "None",
    account: "Who accepted (the name of their account, not written by SaveSlot)",
    code: "Their code",
    codeHint:
      "The page where they accepted shows the same code. Ask them for it some other way; if it differs, or this is not the person you mean, refuse.",
    nobody:
      "Who accepted can no longer be read. Refuse it, look at the list of shares, then start again.",
    unread:
      "Who accepted could not be read just now. Nothing was done: open this page again in a moment.",
    changes: "Changed since you last confirmed",
    query: (name) => `Query ${name}`,
    param: (name) => `Parameter ${name}`,
    before: "Before",
    after: "Now",
    absent: "Not there",
    moreRows: "A query changed: they may see more rows than before.",
    columnsAdded: "Columns added",
    columnsRemoved: "Columns removed",
    tables: "Tables whose definition changed",
    timezone: "The time zone of the slot changed.",
    link: "Link to send them",
    lostLink: "If you did not copy it, withdraw this invitation and make another.",
  },
  of: {
    "connections.issue": {
      title: "Issue a new connection",
      action: "Issue",
      consequence: "Whoever holds the token can do the above until you revoke this connection.",
    },
    "connections.update": {
      title: "Let a connection use more slots",
      action: "Allow",
      consequence: "This connection can use the added slots at once, their past history included.",
    },
    "policy.set": {
      title: "Change a slot's policy",
      action: "Change",
      consequence:
        "Schema changes, undos and revokes made from now on follow the new policy, and so does who may confirm what is still pending. What already took effect does not change.",
    },
    export: {
      title: "Export all of your data",
      action: "Download",
      consequence:
        "The file goes to this browser: the data and the source data in full of every slot. The file is not encrypted; do not leave it on a computer that others use. It can be downloaded once: if it breaks off, start again where you started.",
    },
    "artifact.share_invite": {
      title: "Invite someone to see an Artifact",
      action: "Make the invitation",
      consequence:
        "After they accept, nothing is shared until you confirm once more. From then on they see live results, data written later included, and titles and text an Agent changes later at once. What they saw before you withdraw it cannot be taken back.",
    },
    "artifact.share_confirm": {
      title: "Let another account see an Artifact",
      action: "Share",
      consequence:
        "They see live results, data written later included, and titles and text an Agent changes later at once. What they saw before you withdraw it cannot be taken back.",
    },
  },
};

const ZH: OperationTexts = {
  started: {
    viewer: (o) => startedZh("网页查看界面", o),
    console: (o) => startedZh("服务提供方的网页", o),
  },
  back: { viewer: "回到网页查看界面", console: "回到服务提供方的网页" },
  refuse: "拒绝",
  refused: "已拒绝，这一项作废。什么也没做。",
  gone: "这个链接无效。请回到发起的地方重新发起。",
  again: "执行之前要重新登录一次，防止别的页面替你点。",
  signInAgain: "重新登录后继续",
  notAgain:
    "刚才沿用了之前的登录，所以还不能执行。请完整地重新登录一次：登录页要重新验证是你本人才算，例如让你输入密码或验证码。在那里不经验证直接继续是不够的。",
  orCommandLine: (id, file) =>
    `也可以在命令行执行：saveslot approve ${id}${file ? " -o <文件> [--encrypt]" : ""}`,
  commandLine: (id) =>
    `这里只能在命令行执行这项操作。请运行：saveslot approve ${id}。在这一页上仍然可以拒绝。`,
  unsure: "没有收到结果，可能已经执行了。先回到发起的地方看列表，再决定要不要重新发起。",
  noFile: "下载没能开始，没有给出文件。回到发起的地方重新发起。",
  changed: "发起之后这里变了，所以什么也没做。请回到发起的地方看现在的样子，再重新发起。",
  closed: "这一项已经不在等待。没有再做什么。",
  notNow: "刚才没能打开你的 SaveSlot，所以什么也没做。可以再试一次。",
  exportAfter: (seq) => `只含第 ${seq} 位之后写下的。`,
  exportPending: "含等待删除的内容。",
  downloadOr: (id) =>
    `要加密，或者文件大、网络不稳，改用命令行：saveslot approve ${id} -o <文件> [--encrypt]。`,
  downloadBegan:
    "下载已经从这里开始过，有没有下完看浏览器。文件不完整的话，回到发起的地方重新发起。",
  name: "名字（发起时填的，不是 SaveSlot 写的）",
  shortened: (all) => `已截短：全文 ${all} 个字符。`,
  permissions: "权限",
  slots: "数据空间（slot）",
  slot: "数据空间",
  added: "新加的",
  allSlots: "全部数据空间，含以后新建的",
  autoAdded: "以后不经确认就生效的结构改动，新加",
  autoRemoved: "以后要确认才生效的结构改动，新加",
  undoConfirms: "撤回或撤销别人写下的内容，以后只有你能确认",
  undoApplies: "撤回或撤销别人写下的内容，以后不再等你确认",
  inPerson: "拿掉东西的结构改动，以后只有你能确认",
  anyone: "拿掉东西的结构改动，以后任何能改结构的连接都能确认",
  once: "只显示这一次，现在就抄下来。",
  token: "令牌",
  lostToken: "没抄下来就吊销这个连接，重新签发。",
  done: "已完成。",
  share: {
    artifact: "Artifact",
    columns: "对方会看到的列，按查询列出",
    params: "对方能切换的参数",
    noParams: "没有",
    account: "接受邀请的人（对方账户的名字，不是 SaveSlot 写的）",
    code: "对方的短码",
    codeHint:
      "对方接受邀请的页面上有同一个短码。请用别的方式向对方核对；对不上，或者不是你要给的人，就拒绝。",
    nobody: "已经读不到是谁接受的。先拒绝，看一下分享列表，再重新发起。",
    unread: "暂时读不到是谁接受的。什么都没有做，过一会儿再打开这个页面。",
    changes: "上次确认之后改了什么",
    query: (name) => `查询 ${name}`,
    param: (name) => `参数 ${name}`,
    before: "原来",
    after: "现在",
    absent: "没有",
    moreRows: "查询改过，对方看到的行可能变多。",
    columnsAdded: "多出的列",
    columnsRemoved: "去掉的列",
    tables: "定义改过的表",
    timezone: "这个数据空间的时区改了。",
    link: "发给对方的链接",
    lostLink: "没抄下来就撤回这份邀请，重新发一份。",
  },
  of: {
    "connections.issue": {
      title: "签发一个新的连接",
      action: "签发",
      consequence: "拿到令牌的程序从此能做上面这些，直到你吊销这个连接。",
    },
    "connections.update": {
      title: "放宽一个连接能用的数据空间（slot）",
      action: "放宽",
      consequence: "这个连接马上能用新加的空间，含它们以前的历史。",
    },
    "policy.set": {
      title: "改一个数据空间（slot）的策略",
      action: "改策略",
      consequence:
        "之后提交的 schema 改动、撤回与撤销照新的策略；还没处理的事项由谁来确认，也从现在起照它。已经生效的不变。",
    },
    export: {
      title: "导出你的全部数据",
      action: "下载",
      consequence:
        "文件直接下载到这个浏览器，含全部数据空间的数据和源数据原文。文件没有加密，别留在别人也用的电脑上。只能下载一次：中途断了，要回到发起的地方重新发起。",
    },
    "artifact.share_invite": {
      title: "邀请别人看一个 Artifact",
      action: "发出邀请",
      consequence:
        "对方接受之后，还要你再确认一次才生效。生效后对方看到的是实时结果，以后写入的数据也看得到；Agent 以后改的标题与文字，对方立刻看到。撤回之前已经看到的收不回来。",
    },
    "artifact.share_confirm": {
      title: "让另一个账户看到一个 Artifact",
      action: "分享",
      consequence:
        "对方看到的是实时结果，以后写入的数据也看得到；Agent 以后改的标题与文字，对方立刻看到。撤回之前已经看到的收不回来。",
    },
  },
};

export const operationTexts = (lang: Lang): OperationTexts => (lang === "zh" ? ZH : EN);
