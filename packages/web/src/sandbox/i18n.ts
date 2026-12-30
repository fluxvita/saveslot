// The words of the sandboxed page and of the relay page (docs/spec/12-artifacts/07-public-links.md
// «8. The sandboxed page, the relay page and the endpoints»). Where something cannot be seen they
// say so and never why: the service does not say either.

import type { ViewerLocale } from "@fluxvita/saveslot-ui";

export interface SandboxStrings {
  readonly loading: string;
  readonly untitled: string;
  /** Above what a user published, apart from it. */
  readonly byAUser: string;
  readonly from: (name: string) => string;
  readonly fromNone: string;
  readonly unverified: string;
  readonly whoLooked: string;
  readonly gone: string;
  readonly goneWhat: string;
  readonly notAvailable: string;
  readonly notAvailableWhat: string;
  readonly unreadTitle: string;
  readonly unread: string;
  readonly notUpdated: (at: string) => string;
  readonly notUpdatedForChoice: (at: string) => string;
  readonly again: string;
  readonly noLink: string;
  readonly noLinkWhat: string;

  readonly opening: string;
  readonly signIn: string;
  readonly signInWhat: string;
  readonly notYours: string;
  readonly signedInAs: (name: string) => string;
  readonly noEmail: string;
  readonly otherAccount: string;
}

const ZH: SandboxStrings = {
  loading: "正在加载…",
  untitled: "分享的页面",
  byAUser: "这是用户发布的内容，不代表本站。",
  from: (name) => `分享的人：${name}`,
  fromNone: "分享的人：一位 SaveSlot 用户",
  unverified: "名字由对方自己填写，没有核实过。",
  whoLooked: "分享的人看得到谁看过、什么时候看的。",
  gone: "现在看不到这个页面",
  goneWhat: "可以再试一次，或者问给你链接的人。",
  notAvailable: "这个页面现在看不了",
  notAvailableWhat: "以后可能会恢复，可以问给你链接的人。",
  unreadTitle: "读不到",
  unread: "暂时读不到，稍后再试。",
  notUpdated: (at) => `没能更新，显示的内容截至 ${at}。`,
  notUpdatedForChoice: (at) => `没能按新的选择更新，显示的仍是之前选择的结果，截至 ${at}。`,
  again: "再试一次",
  noLink: "链接不完整",
  noLinkWhat: "请用收到的完整链接打开。",

  opening: "正在打开…",
  signIn: "登录后查看",
  signInWhat: "这个页面没有对所有人公开。如果分享给了你，登录之后就能看到。",
  notYours: "这个页面没有分享给你登录的账户",
  signedInAs: (name) => `现在登录的是 ${name}。`,
  noEmail: "这个账户没有验证过的邮箱。请先验证邮箱，再回到这个链接重新登录。",
  otherAccount: "换一个账户登录",
};

const EN: SandboxStrings = {
  loading: "Loading…",
  untitled: "A shared page",
  byAUser: "This was published by a user and does not speak for this site.",
  from: (name) => `Shared by: ${name}`,
  fromNone: "Shared by a SaveSlot user",
  unverified: "The name is the one they gave themselves; it has not been verified.",
  whoLooked: "The person who shared it can see who looked, and when.",
  gone: "This page cannot be seen now",
  goneWhat: "You can try again, or ask the person who gave you the link.",
  notAvailable: "This page is not available now",
  notAvailableWhat: "It may come back; you can ask the person who gave you the link.",
  unreadTitle: "Could not be read",
  unread: "It could not be read just now; try again later.",
  notUpdated: (at) => `Could not be updated. What is shown is as of ${at}.`,
  notUpdatedForChoice: (at) =>
    `Could not be updated for your new choice. What is shown is still for the one before, as of ${at}.`,
  again: "Try again",
  noLink: "This link is not complete",
  noLinkWhat: "Open the whole link you were given.",

  opening: "Opening…",
  signIn: "Sign in to view",
  signInWhat:
    "This page is not open to everyone. If it is shared with you, you can see it once you sign in.",
  notYours: "This page is not shared with the account you are signed in with",
  signedInAs: (name) => `You are signed in as ${name}.`,
  noEmail:
    "This account has no verified email address. Verify one first, then come back to this link and sign in again.",
  otherAccount: "Sign in with another account",
};

export const sandboxStrings = (locale: ViewerLocale): SandboxStrings =>
  locale === "zh-CN" ? ZH : EN;
