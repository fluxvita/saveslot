// The words of sharing (docs/spec/13-web-viewer/05-browsing.md «Shared with me»). A page of what
// someone else shares says that something cannot be seen, never why: the service does not say either.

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
}

export const SHARED_ZH: SharedStrings = {
  heading: "分享给我的",
  subtitle: "别的账户分享给你看的 Artifact。名字是分享的人自己填的，SaveSlot 没有核实过。",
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
};
