// The texts of the page for accepting an invitation (docs/zh-CN/spec/05-surfaces.md §15 "The page
// for accepting an invitation"), in English and in Chinese as the authorization pages' (texts.ts).
// Names people chose are passed in and escaped where the page is made.

import type { Lang } from "./texts.ts";

export interface InviteTexts {
  readonly title: string;
  /** While the script hands the token over; when there is none; and with no script. */
  readonly opening: string;
  readonly noToken: string;
  readonly noScript: string;
  readonly from: string;
  /** In place of the name, when the person who sent it filled in none. */
  readonly noName: string;
  readonly tenant: string;
  readonly until: string;
  readonly you: string;
  readonly seesName: string;
  readonly notYet: string;
  readonly accept: string;
  readonly accepting: string;
  readonly decline: string;
  readonly again: string;
  readonly accepted: string;
  readonly acceptedNote: string;
  readonly code: string;
  readonly codeNote: string;
  readonly declined: string;
  readonly gone: string;
  readonly own: string;
  readonly hasAlready: string;
  readonly unavailable: string;
}

const EN: InviteTexts = {
  title: "Invitation to SaveSlot",
  opening: "Opening the invitation…",
  noToken: "Open the invitation link again: this page has none to show.",
  noScript: "Turn on JavaScript for this page, then open the invitation link again.",
  from: "Invited by (the name they gave)",
  noName: "They gave no name. Find out who sent you this link before you accept.",
  tenant: "Their SaveSlot (the name they gave it)",
  until: "Good until",
  you: "You accept as",
  seesName: "The person who invited you will see this name.",
  notYet:
    "Accepting doesn't let you see anything yet. The person who invited you has to confirm, so tell them once you accept.",
  accept: "Accept",
  accepting: "Accepting…",
  decline: "Decline",
  again: "This page expired or your account name changed. Check it, then answer again.",
  accepted: "Accepted, waiting for the other person to confirm",
  acceptedNote: "You can't see anything until they confirm. Tell the person who invited you.",
  code: "Code",
  codeNote: "They see the same code. Tell it to them, so that they know it was you.",
  declined: "You declined. Nothing was recorded, and the link still works.",
  gone: "This link can no longer be used. Ask for a new one.",
  own: "This invitation is from your own account. Send the link to the person you want to invite.",
  hasAlready: "You already have what this invitation gives.",
  unavailable: "This invitation can't be opened right now. Try again in a moment.",
};

const ZH: InviteTexts = {
  title: "SaveSlot 邀请",
  opening: "正在打开邀请…",
  noToken: "请重新打开邀请链接：这个页面里没有可以显示的邀请。",
  noScript: "请为这个页面开启 JavaScript，再重新打开邀请链接。",
  from: "邀请人（对方自己填的名字）",
  noName: "对方没有填名字。接受之前，先弄清楚是谁把链接给你的。",
  tenant: "对方的 SaveSlot（对方起的名字）",
  until: "有效期至",
  you: "你将以这个账户接受",
  seesName: "邀请你的人会看到这个名字。",
  notYet: "接受之后还看不到任何内容，要等邀请你的人确认。接受后请告诉对方。",
  accept: "接受",
  accepting: "正在接受…",
  decline: "拒绝",
  again: "这个页面已过期，或者你的账户名变了。请核对后重新选择。",
  accepted: "已接受，等对方确认",
  acceptedNote: "对方确认之前，你看不到任何内容。请告诉邀请你的人。",
  code: "短码",
  codeNote: "对方看到的是同一个短码。把它告诉对方，对方就知道接受的人是你。",
  declined: "你已拒绝。没有留下任何记录，链接仍然可用。",
  gone: "这个链接已经不能用了，请对方重新发一个。",
  own: "这是你自己的账户发出的邀请。请把链接发给你想邀请的人。",
  hasAlready: "这个邀请给的内容，你已经有了。",
  unavailable: "暂时打不开这个邀请，请稍后再试。",
};

export const inviteTexts = (lang: Lang): InviteTexts => (lang === "zh" ? ZH : EN);
