// The words of a page whose sign-in ended while it was open (docs/spec/13-web-viewer/
// 02-sessions.md §2.3).

import type { ViewerLocale } from "./i18n.ts";

interface AgainStrings {
  readonly title: string;
  /** Not saved, or asked for and not done: why it did not sign in by itself. */
  readonly kept: string;
  readonly elsewhere: string;
  readonly here: string;
  readonly hereLoses: string;
  readonly later: string;
  /** The session is good, and its verified address is of too long ago. */
  readonly address: string;
  /** An operation that waits for confirmation does not outlast it. */
  readonly voids: string;
  /** What is typed in the sharing dialog is lost by it. */
  readonly typeAgain: string;
  readonly signIn: string;
}

const STRINGS: Readonly<Record<ViewerLocale, AgainStrings>> = {
  "zh-CN": {
    title: "登录已过期",
    kept: "这一页还有没保存的内容，或没办完的操作，所以没有自动登录。在新标签页里登录后，回到这里接着用，写的内容都在。",
    elsewhere: "在新标签页登录",
    here: "在这一页登录",
    hereLoses: "在这一页登录会离开这里，没保存的内容会丢。",
    later: "先不登录",
    address: "你登录已超过 12 小时。为了确认邮箱还是你的，需要重新登录一次。",
    voids: "有操作还在等确认，重新登录后它会作废。",
    typeAgain: "登录后会回到这里，已填的邮箱需要再填一次。",
    signIn: "重新登录",
  },
  en: {
    title: "Your sign-in expired",
    kept: "Something on this page is not saved, or not done yet, so the page did not sign in by itself. Sign in in a new tab, then come back here and go on: what you typed is still here.",
    elsewhere: "Sign in in a new tab",
    here: "Sign in on this page",
    hereLoses: "Signing in on this page leaves it, and what is not saved is lost.",
    later: "Not now",
    address:
      "You signed in more than 12 hours ago. Sign in once more to confirm that your email address is still yours.",
    voids: "An operation is waiting for confirmation: signing in again voids it.",
    typeAgain: "You come back here afterwards, and type the address you entered once more.",
    signIn: "Sign in again",
  },
};

export const againStrings = (locale: ViewerLocale): AgainStrings => STRINGS[locale];
