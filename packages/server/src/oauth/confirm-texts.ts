// Every static text of the confirmation page for the user in person (docs/spec/05-surfaces.md
// «Confirmation page for the user in person»), in English and in Chinese, chosen as the other pages
// choose (`langOf`). No text holds a token; names and values are passed in, and the page escapes
// them where it is made.

import type { Lang } from "./texts.ts";

export interface ConfirmTexts {
  readonly htmlLang: string;
  readonly title: string;
  readonly signedInAs: (name: string) => string;
  readonly decline: string;
  readonly otherAccount: string;
  readonly gone: string;
  readonly expired: string;
  readonly used: string;
  readonly tooSoon: string;
  readonly formAgain: string;
  readonly shownAgain: string;
  readonly form: string;
  readonly user: string;
  readonly tenant: string;
  readonly freshLogin: string;
  readonly declined: string;
  readonly failed: (code: string) => string;
  readonly internal: string;
  /** `pending_item`'s words. */
  readonly item: {
    readonly lead: string;
    readonly askedBy: (connection: string) => string;
    readonly askedAndWrittenBy: (connection: string) => string;
    /** Issued to the web viewer, not a connection (13-web-viewer/02-sessions §3). */
    readonly fromViewer: string;
    readonly writtenBy: (writer: string) => string;
    readonly agentText: (who: string) => string;
    readonly what: (type: string, reason: string) => string;
    readonly slot: (slot: string) => string;
    readonly target: (table: string, row: string) => string;
    readonly current: string;
    readonly proposal: string;
    readonly revokes: string;
    readonly reverts: (op: string) => string;
    readonly removes: string;
    readonly fills: string;
    readonly revertedWrites: string;
    readonly candidate: (i: string) => string;
    readonly previous: string;
    readonly effective: string;
    readonly related: string;
    /** A `schema_change` item: the changes to the slot's structure, one line each. */
    readonly schemaChanges: (draft: string, sv: string) => string;
    readonly change: (code: string, target: string) => string;
    readonly losesData: string;
    readonly rowsAffected: (n: string) => string;
    readonly changed: string;
    readonly closed: (how: string) => string;
    readonly resolved: (decision: string) => string;
    readonly superseded: (reason: string) => string;
    readonly mismatch: string;
    readonly done: (decision: string) => string;
    readonly onlyYou: string;
    readonly nothingToChoose: string;
    /** Before the choices: an undo that can no longer be confirmed (04-contract `decisions_refused`). */
    readonly creationNotUndone: string;
    /** The same where the entity would have no day left, or a required field no value. */
    readonly leftWithout: (
      what: "row_left_absent" | "required_left_empty",
      confirm: boolean,
      /** The fields, where the item says. */
      fields: readonly string[],
    ) => string;
    /** The same of a decision or reason not known here. */
    readonly notNow: (decision: string) => string;
    readonly decision: Readonly<Record<string, string>>;
  };
}

const EN: ConfirmTexts = {
  htmlLang: "en",
  title: "Confirm in SaveSlot",
  signedInAs: (name) => `Signed in as ${name}.`,
  decline: "Decline",
  otherAccount: "This link belongs to another account.",
  gone: "This link is not valid. Ask for the item to be shown again to get a new one.",
  expired: "This link has expired or was replaced by a newer one. Nothing was done.",
  used: "This link has been used. Nothing more was done.",
  tooSoon: "That was too quick after the page opened. Read it, then choose again.",
  formAgain: "The page expired. Read it again, then choose.",
  shownAgain: "The page was opened again elsewhere. Read it here, then choose.",
  form: "The answer could not be read. Nothing was done.",
  user: "This account is not active.",
  tenant: "Your SaveSlot is not ready yet. Try again later.",
  freshLogin:
    "This confirmation needs a new sign-in, which this version cannot check yet. Nothing was done.",
  declined: "Declined. Nothing was done.",
  failed: (code) => `It was not done (${code}). Nothing was changed.`,
  internal: "Something went wrong inside SaveSlot. Whether it was done is not known.",
  item: {
    lead: "An Agent asks you to decide on this item yourself: only you can.",
    askedBy: (c) => `Asked by the connection ${c}.`,
    askedAndWrittenBy: (c) => `Asked by the connection ${c}, which also made the write in it.`,
    fromViewer: "Opened from the web viewer.",
    writtenBy: (w) => `The write in this item was made by ${w}.`,
    agentText: (who) => `Written by ${who}:`,
    what: (type, reason) => `Item type: ${type} (${reason})`,
    slot: (slot) => `Slot: ${slot}`,
    target: (table, row) => `Row: ${table} ${row}`,
    current: "Value in effect now",
    proposal: "Proposed",
    revokes: "Remove the row",
    reverts: (op) => `Undo write ${op}`,
    removes: "Confirming would remove these values",
    fills: "and would give a value again where there is none",
    revertedWrites: "These later writes would change",
    candidate: (i) => `Candidate ${i}`,
    previous: "Going back would restore",
    effective: "In effect now",
    related: "Rows it may duplicate",
    schemaChanges: (draft, sv) =>
      `Changes to the slot's structure (draft ${draft}, to version ${sv})`,
    change: (code, target) => `${code}: ${target}`,
    losesData: "loses data",
    rowsAffected: (n) => `Rows affected: ${n}`,
    changed:
      "The item changed since this link was made. What it shows now is below; check it before you choose.",
    closed: (how) => `This item is closed: ${how}. Nothing was done.`,
    resolved: (d) => `resolved (${d})`,
    superseded: (r) => `superseded (${r})`,
    mismatch:
      "The item changed since this page was shown, so nothing was done. Here it is as it is now.",
    done: (d) => `Done: ${d}.`,
    onlyYou: "Only you can choose these",
    notNow: (decision) => `This cannot be done now: ${decision}.`,
    leftWithout: (what, confirm, fields) =>
      `${confirm ? "This can no longer be confirmed" : "Going back to before is not possible"}: it would leave ${
        what === "row_left_absent"
          ? "the entity without a value on any day"
          : `a required field without a value${fields.length > 0 ? ` (${fields.join(", ")})` : ""}`
      }. ${
        confirm
          ? "You can reject it. To change a value, write it; to have the row or entity gone, revoke it."
          : "Choose one of the others."
      }`,
    creationNotUndone:
      "This can no longer be confirmed: after a deletion, what it would undo is the write that creates the row or entity, which cannot be undone. You can reject it. To change a value, write it; to have the row or entity gone, revoke it.",
    nothingToChoose: "There is nothing left for you to decide here.",
    decision: {
      confirm: "Confirm",
      reject: "Reject",
      take_candidate: "Take this candidate",
      take_previous: "Go back to before",
      revoke: "Revoke",
      keep_effective: "Keep what is in effect",
      keep: "Keep",
    },
  },
};

const ZH: ConfirmTexts = {
  htmlLang: "zh-CN",
  title: "在 SaveSlot 里确认",
  signedInAs: (name) => `已登录：${name}。`,
  decline: "不处理",
  otherAccount: "这个链接属于另一个账户。",
  gone: "这个链接无效。请让 Agent 再显示一次这个事项，拿新的链接。",
  expired: "这个链接已过期，或已被更新的链接取代。什么也没做。",
  used: "这个链接已经用过。没有再做什么。",
  tooSoon: "页面打开后点得太快了。请先看清内容，再选一次。",
  formAgain: "页面已过期。请再看一遍，然后选择。",
  shownAgain: "这个页面在别处又打开了一次。请在这里看清内容，再选择。",
  form: "读不懂这次提交。什么也没做。",
  user: "这个账户未启用。",
  tenant: "你的 SaveSlot 还没准备好，请稍后再试。",
  freshLogin: "这项确认需要重新登录，这个版本还不能核对。什么也没做。",
  declined: "已选择不处理。什么也没做。",
  failed: (code) => `没有完成（${code}）。什么也没改。`,
  internal: "SaveSlot 内部出错了，不知道是否已完成。",
  item: {
    lead: "有个 Agent 请你亲自处理这个事项：只有你能处理。",
    askedBy: (c) => `发起的连接：${c}。`,
    askedAndWrittenBy: (c) => `发起的连接：${c}，事项里的写入也是它做的。`,
    fromViewer: "从网页查看界面打开。",
    writtenBy: (w) => `事项里的写入是 ${w} 做的。`,
    agentText: (who) => `由 ${who} 写入：`,
    what: (type, reason) => `事项类型：${type}（${reason}）`,
    slot: (slot) => `数据空间（slot）：${slot}`,
    target: (table, row) => `行：${table} ${row}`,
    current: "现在生效的值",
    proposal: "提议",
    revokes: "撤销这一行",
    reverts: (op) => `撤回写入 ${op}`,
    removes: "确认会移除这些值",
    fills: "并会在没有值的地方重新给出值",
    revertedWrites: "这些后来的写入会随之改变",
    candidate: (i) => `候选 ${i}`,
    previous: "退回后会恢复为",
    effective: "现在生效",
    related: "可能重复的行",
    schemaChanges: (draft, sv) => `空间结构的改动（草稿 ${draft}，改到版本 ${sv}）`,
    change: (code, target) => `${code}：${target}`,
    losesData: "会丢数据",
    rowsAffected: (n) => `受影响的行：${n}`,
    changed: "这个链接生成后事项变了。下面是它现在的样子，请先看清再选。",
    closed: (how) => `这个事项已关闭：${how}。什么也没做。`,
    resolved: (d) => `已处理（${d}）`,
    superseded: (r) => `已被取代（${r}）`,
    mismatch: "页面显示之后事项变了，所以什么也没做。下面是它现在的样子。",
    done: (d) => `已完成：${d}。`,
    onlyYou: "只有你能选这些",
    notNow: (decision) => `现在不能这样处理：${decision}。`,
    leftWithout: (what, confirm, fields) =>
      `${confirm ? "这一项已不能确认" : "不能退回到之前"}：${
        what === "row_left_absent"
          ? "这样实体会一天都没有值"
          : `这样会有必填字段没有值${fields.length > 0 ? `（${fields.join("、")}）` : ""}`
      }。${confirm ? "可以拒绝。要改某个值，请直接写入；整行或整个实体不要了，请改用撤销。" : "请选其他处理方式。"}`,
    creationNotUndone:
      "这一项已不能确认：一次删除之后，它要撤回的是创建这一行或实体的写入，不能撤回。可以拒绝。要改某个值，请直接写入；整行或整个实体不要了，请改用撤销。",
    nothingToChoose: "这里已经没有需要你决定的了。",
    decision: {
      confirm: "确认",
      reject: "拒绝",
      take_candidate: "采用这个候选",
      take_previous: "退回到之前",
      revoke: "撤销",
      keep_effective: "保留现在生效的",
      keep: "保留",
    },
  },
};

export function confirmTexts(lang: Lang): ConfirmTexts {
  return lang === "zh" ? ZH : EN;
}
