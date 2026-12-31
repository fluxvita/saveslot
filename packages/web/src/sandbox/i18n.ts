// The words of the sandboxed page and of the relay page (docs/spec/12-artifacts/07-public-links.md
// «8. The sandboxed page, the relay page and the endpoints»). Where something cannot be seen they
// say so and never why: the service does not say either.

import type { ViewerLocale } from "@fluxvita/saveslot-ui";

export interface SandboxStrings {
  readonly loading: string;
  readonly untitled: string;
  /** Short badge on a public page's top attribution strip. */
  readonly publicBadge: string;
  readonly copyLink: string;
  readonly copied: string;
  readonly copyByHand: string;
  /** Above what a user published, apart from it. */
  readonly byAUser: string;
  readonly from: (name: string) => string;
  readonly fromNone: string;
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
  readonly tryLinkAgain: string;
  readonly noLink: string;
  readonly noLinkWhat: string;

  readonly opening: string;
  readonly signIn: string;
  readonly signInWhat: string;
  readonly notYours: string;
  readonly signedInLabel: string;
  readonly signedInAs: (name: string) => string;
  readonly noEmail: string;
  readonly verifyEmail: string;
  readonly otherAccount: string;
}

const ZH: SandboxStrings = {
  loading: "正在加载…",
  untitled: "分享的页面",
  publicBadge: "公开链接",
  copyLink: "复制链接",
  copied: "已复制",
  copyByHand: "无法自动复制，请手动复制：",
  byAUser: "用户发布，不代表本站",
  from: (name) => `由 ${name} 分享`,
  fromNone: "由一位 SaveSlot 用户分享",
  whoLooked: "分享者可见访问记录",
  gone: "现在看不到这个页面",
  goneWhat: "可再试一次，或联系分享者。",
  notAvailable: "这个页面暂时看不了",
  notAvailableWhat: "稍后可能恢复，可联系分享者。",
  unreadTitle: "暂时读不到",
  unread: "暂时读不到，请稍后再试。",
  notUpdated: (at) => `未能更新，当前为 ${at} 的内容。`,
  notUpdatedForChoice: (at) => `未能按新条件更新，仍显示之前结果（${at}）。`,
  again: "再试一次",
  tryLinkAgain: "重新检查链接",
  noLink: "链接不完整",
  noLinkWhat: "请用收到的完整链接打开。",

  opening: "正在打开…",
  signIn: "登录后查看",
  signInWhat: "此页面未公开，用受邀账户登录后即可查看。",
  notYours: "当前账户无权查看",
  signedInLabel: "当前登录",
  signedInAs: (name) => `当前登录：${name}`,
  noEmail: "此账户尚未验证邮箱，请先验证后再回到此链接重新登录。",
  verifyEmail: "前往验证邮箱",
  otherAccount: "换个账户登录",
};

const EN: SandboxStrings = {
  loading: "Loading…",
  untitled: "A shared page",
  publicBadge: "Public link",
  copyLink: "Copy link",
  copied: "Copied",
  copyByHand: "Could not copy automatically. Copy here:",
  byAUser: "User-published · does not speak for this site",
  from: (name) => `Shared by ${name}`,
  fromNone: "Shared by a SaveSlot user",
  whoLooked: "Sharer can see who viewed & when",
  gone: "This page cannot be seen now",
  goneWhat: "Try again, or ask the person who shared it.",
  notAvailable: "This page is not available now",
  notAvailableWhat: "It may come back later; ask the person who shared it.",
  unreadTitle: "Could not be read",
  unread: "Could not be read right now; try again later.",
  notUpdated: (at) => `Could not be updated. Showing data from ${at}.`,
  notUpdatedForChoice: (at) => `Could not update for new filter. Still showing ${at}.`,
  again: "Try again",
  tryLinkAgain: "Try link again",
  noLink: "Incomplete link",
  noLinkWhat: "Open the full link you received.",

  opening: "Opening…",
  signIn: "Sign in to view",
  signInWhat: "This page is private. Sign in with the invited account to view it.",
  notYours: "Not shared with this account",
  signedInLabel: "Signed in as",
  signedInAs: (name) => `Signed in as ${name}`,
  noEmail:
    "This account has no verified email address. Verify it first, then return and sign in again.",
  verifyEmail: "Verify email",
  otherAccount: "Sign in with another account",
};

export const sandboxStrings = (locale: ViewerLocale): SandboxStrings =>
  locale === "zh-CN" ? ZH : EN;
