// Every static text of the authorization pages (docs/zh-CN/spec/05-surfaces.md §15 «Remote authorization»), here
// and nowhere else, in English and in Chinese: a page is in Chinese when the browser's first
// language starts with `zh`, in English otherwise. No text holds a token; what a client says of
// itself, a user's name and a connection's name are passed in and escaped where the page is made.
//
// Words: to a person, "connection instance" (as the CLI says), and "saveslot".

import type { pageLanguage, Scope } from "@fluxvita/saveslot-service";

export type Lang = ReturnType<typeof pageLanguage>;

/** The page's language, as the identity provider's pages choose it. */
export { pageLanguage as langOf } from "@fluxvita/saveslot-service";

export interface OAuthTexts {
  readonly htmlLang: string;
  /** What goes between two sentences: a space in English, nothing in Chinese. */
  readonly gap: string;
  readonly title: string;
  readonly signedInAs: (name: string) => string;
  /** The consent page's action that ends this sign-in and signs in again (05 §15). */
  readonly switchAccount: string;
  /** Next to it, when the client's `login_hint` is not the account signed in; escaped by the caller. */
  readonly hintDiffers: (hint: string) => string;
  /** The page that, once "use another account" is answered, moves on to sign in again; its link. */
  readonly switching: string;
  readonly switchingLink: string;
  /** `client` and `host` are escaped by the caller. */
  readonly asksAccess: (client: string, host: string) => string;
  readonly redirectsTo: (host: string) => string;
  /** An app on the deployment's list (known-apps.ts); `app` is HTML. */
  readonly knownAsks: (app: string) => string;
  /** A known app with the company that runs it; both escaped by the caller. */
  readonly knownAsksRunBy: (app: string, operator: string) => string;
  /** A dynamically registered client: who it says it is, `name` escaped by the caller. */
  readonly calledItself: (name: string) => string;
  readonly unnamed: string;
  /** Where its code goes, as its identity: `who` from the two above, the rest escaped. */
  readonly dynamicWeb: (who: string, host: string) => string;
  readonly dynamicLocal: (who: string) => string;
  readonly dynamicApp: (who: string, scheme: string) => string;
  readonly dynamicNote: string;
  readonly cliAsks: string;
  readonly nameLabel: string;
  readonly nameHint: string;
  readonly scopesLabel: string;
  readonly scope: Readonly<Record<Scope, string>>;
  readonly allSlots: string;
  readonly allow: string;
  readonly allowCli: string;
  /** What the main button says once pressed, while the answer is on its way. */
  readonly allowing: string;
  readonly allowingCli: string;
  /** The page that, once the form is answered, takes the browser back to the app; and its link. */
  readonly handOff: string;
  readonly handOffDenied: string;
  readonly handOffLink: string;
  readonly deny: string;
  readonly errorTitle: string;
  readonly errors: {
    readonly client: string;
    readonly clientUnknown: string;
    readonly registrationOff: string;
    readonly clientLimited: string;
    readonly clientBusy: string;
    readonly redirect: string;
    readonly tooLong: string;
    /** The web viewer's login entry asked without its one `code_challenge`. */
    readonly webRequest: string;
    readonly form: string;
    /** On the page shown again for a form that expired or was already sent. */
    readonly formAgain: string;
    readonly user: string;
    readonly tenant: string;
    readonly name: string;
    readonly nameTaken: string;
    readonly scopes: string;
    readonly tooManyApps: string;
    readonly internal: string;
    /**
     * A sign-in refused on the identity provider's own paths, external login or local accounts:
     * expired, used already, or begun in another browser or from another page.
     */
    readonly signIn: string;
  };
  /** The device code's verification page (`saveslot login --device`). */
  readonly device: {
    readonly title: string;
    readonly explain: string;
    readonly codeLabel: string;
    readonly codeHint: string;
    readonly approve: string;
    readonly approving: string;
    readonly deny: string;
    readonly wrongCode: string;
    readonly limited: string;
    readonly approved: string;
    readonly denied: string;
  };
}

const EN: OAuthTexts = {
  htmlLang: "en",
  gap: " ",
  title: "Authorize access to SaveSlot",
  signedInAs: (name) => `Signed in as ${name}.`,
  switchAccount: "Use another account",
  hintDiffers: (hint) => `This app asked for ${hint}.`,
  switching: "Signing in again",
  switchingLink: "Continue",
  asksAccess: (client, host) => `${client} (${host}) wants access to your SaveSlot.`,
  redirectsTo: (host) => `You will return to ${host}.`,
  knownAsks: (app) => `${app} wants access to your SaveSlot.`,
  knownAsksRunBy: (app, operator) => `${app}, run by ${operator}, wants access to your SaveSlot.`,
  calledItself: (name) => `An app calling itself “${name}”`,
  unnamed: "An unnamed app",
  dynamicWeb: (who, host) => `${who} wants access to your SaveSlot. It returns to ${host}.`,
  dynamicLocal: (who) => `${who}, on this computer, wants access to your SaveSlot.`,
  dynamicApp: (who, scheme) =>
    `${who}, opened on this device by ${scheme}, wants access to your SaveSlot.`,
  dynamicNote:
    "This app registered itself, and SaveSlot hasn't checked its name. Authorize only if you just started connecting from that app yourself.",
  cliAsks: "The SaveSlot command line wants to sign in as you.",
  nameLabel: "Connection instance name",
  nameHint: "Shown in history, pending items and the read audit.",
  scopesLabel: "Permissions",
  scope: {
    "saveslot.read": "Read records (required)",
    "saveslot.write": "Write records",
    "saveslot.schema": "Create slots and change their structure",
    "saveslot.delete": "Delete records",
    "saveslot.artifact": "Make, change and delete live boards and reports",
  },
  allSlots: "Applies to every slot, including new ones.",
  allow: "Authorize",
  allowCli: "Sign in",
  allowing: "Authorizing…",
  allowingCli: "Signing in…",
  handOff: "Returning to the app…",
  handOffDenied: "Access denied",
  handOffLink: "Continue",
  deny: "Deny",
  errorTitle: "This request can't be used",
  errors: {
    client: "This app's client ID isn't one SaveSlot can use.",
    clientUnknown:
      "This app's registration expired or isn't valid here. Remove SaveSlot in the app, then add it again.",
    registrationOff:
      "This SaveSlot server doesn't take apps that register themselves. Ask whoever runs it how to connect this app.",
    clientLimited: "Too many requests. Try again later.",
    clientBusy: "SaveSlot is busy. Try again in a moment.",
    redirect: "The app asked to return to an address it didn't register. Nothing was sent.",
    tooLong: "The request is too long.",
    webRequest:
      "This sign-in link for the web viewer isn't complete. Open the viewer again and sign in from there.",
    form: "This form expired or was already sent. Start again from the app.",
    formAgain: "This page expired. Confirm again.",
    user: "This account can't authorize access.",
    tenant: "This account has no SaveSlot data yet.",
    name: "Use a name of 1 to 100 characters, without line breaks.",
    nameTaken: "That name is taken. Choose another.",
    scopes: "These permissions weren't offered in this request.",
    tooManyApps:
      "50 self-registered apps are connected already. Revoke ones you don't use, then try again.",
    internal: "Something went wrong. Try again later.",
    signIn:
      "This sign-in can't be finished. It may have expired or been used already, or have come from another browser or page. Close this page and connect again from the app.",
  },
  device: {
    title: "Sign in the SaveSlot command line",
    explain:
      "This gives the command line full access to your SaveSlot. Approve only if you ran saveslot login --device yourself and the code matches your terminal.",
    codeLabel: "Code from your terminal",
    codeHint: "8 letters, e.g. BCDF-GHJK.",
    approve: "Sign in the command line",
    approving: "Signing in…",
    deny: "Deny",
    wrongCode: "Code not found. Check your terminal: codes last 10 minutes.",
    limited: "Too many wrong codes. Try again later.",
    approved: "Signed in. You can close this page and return to your terminal.",
    denied: "Sign-in denied.",
  },
};

const ZH: OAuthTexts = {
  htmlLang: "zh-CN",
  gap: "",
  title: "授权访问 SaveSlot",
  signedInAs: (name) => `当前登录：${name}。`,
  switchAccount: "换一个账户登录",
  hintDiffers: (hint) => `应用要求的账户：${hint}。`,
  switching: "正在重新登录",
  switchingLink: "继续",
  asksAccess: (client, host) => `${client}（${host}）请求访问你的 SaveSlot。`,
  redirectsTo: (host) => `完成后回到 ${host}。`,
  knownAsks: (app) => `${app} 请求访问你的 SaveSlot。`,
  knownAsksRunBy: (app, operator) => `${operator}运营的 ${app} 请求访问你的 SaveSlot。`,
  calledItself: (name) => `一个自称“${name}”的应用`,
  unnamed: "一个未命名的应用",
  dynamicWeb: (who, host) => `${who}请求访问你的 SaveSlot，授权后回到 ${host}。`,
  dynamicLocal: (who) => `这台电脑上${who}请求访问你的 SaveSlot。`,
  dynamicApp: (who, scheme) => `这台设备上用 ${scheme} 打开的${who}请求访问你的 SaveSlot。`,
  dynamicNote:
    "这个应用是自己登记的，SaveSlot 没有核实它的名称。只有你自己刚刚在那个应用里发起了连接，才同意。",
  cliAsks: "SaveSlot 命令行请求以你的身份登录。",
  nameLabel: "连接实例名称",
  nameHint: "会显示在历史、待处理事项和读取审计里。",
  scopesLabel: "权限",
  scope: {
    "saveslot.read": "读取记录（必需）",
    "saveslot.write": "写入记录",
    "saveslot.schema": "新建 slot、修改结构",
    "saveslot.delete": "删除记录",
    "saveslot.artifact": "新建、修改、删除持续更新的看板与报告",
  },
  allSlots: "适用于全部 slot，含以后新建的。",
  allow: "授权",
  allowCli: "登录",
  allowing: "正在授权…",
  allowingCli: "正在登录…",
  handOff: "正在回到应用…",
  handOffDenied: "已拒绝授权",
  handOffLink: "继续",
  deny: "拒绝",
  errorTitle: "这个请求无法使用",
  errors: {
    client: "无法识别这个应用的客户端 ID。",
    clientUnknown: "这个应用的登记已过期或在这里无效。请在应用里移除 SaveSlot，再重新添加。",
    registrationOff: "这台 SaveSlot 服务器不接受应用自行登记。请问它的管理员这个应用该怎么连接。",
    clientLimited: "请求太多，请稍后再试。",
    clientBusy: "SaveSlot 正忙，请稍后再试。",
    redirect: "应用要求回到一个未登记的地址，没有发送任何内容。",
    tooLong: "请求太长。",
    webRequest: "这个网页查看界面的登录链接不完整。请重新打开查看界面，从那里登录。",
    form: "表单已过期或已提交，请回到应用重新开始。",
    formAgain: "页面已过期，请再确认一次。",
    user: "这个账户不能授权访问。",
    tenant: "这个账户还没有 SaveSlot 数据。",
    name: "名字需 1 到 100 个字符，不能换行。",
    nameTaken: "这个名字已被使用，请换一个。",
    scopes: "提交的权限不在这次请求的范围内。",
    tooManyApps: "自己登记的应用已接入 50 个。先吊销不用的连接，再试一次。",
    internal: "出了点问题，请稍后再试。",
    signIn:
      "这次登录无法完成：可能已经过期、已经用过，或来自另一个浏览器或页面。请关掉这个页面，回到应用里重新连接。",
  },
  device: {
    title: "登录 SaveSlot 命令行",
    explain:
      "这会让命令行完全访问你的 SaveSlot。只在你自己运行了 saveslot login --device、且代码与终端一致时批准。",
    codeLabel: "终端里的代码",
    codeHint: "8 个字母，如 BCDF-GHJK。",
    approve: "登录命令行",
    approving: "正在登录…",
    deny: "拒绝",
    wrongCode: "代码无效。请核对终端，代码 10 分钟内有效。",
    limited: "错误次数太多，请稍后再试。",
    approved: "已登录。可以关闭此页，回到终端。",
    denied: "已拒绝登录。",
  },
};

/** The texts of the pages in `lang`. */
export function oauthTexts(lang: Lang): OAuthTexts {
  return lang === "zh" ? ZH : EN;
}
