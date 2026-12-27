// Every static text of the authorization pages (docs/zh-CN/spec/05-surfaces.md §15 «Remote authorization»), here
// and nowhere else, in English and in Chinese: a page is in Chinese when the browser's first
// language starts with `zh`, in English otherwise. No text holds a token; what a client says of
// itself, a user's name and a connection's name are passed in and escaped where the page is made.

import type { pageLanguage, Scope } from "@fluxvita/saveslot-service";

export type Lang = ReturnType<typeof pageLanguage>;

/** The page's language, as the identity provider's pages choose it. */
export { pageLanguage as langOf } from "@fluxvita/saveslot-service";

export interface OAuthTexts {
  readonly htmlLang: string;
  readonly title: string;
  /** The consent page's action that ends this sign-in and signs in again (05 §15). */
  readonly switchAccount: string;
  /** Next to it, when the client's `login_hint` is not the account signed in; escaped by the caller. */
  readonly hintDiffers: (hint: string) => string;
  /** The page that, once "Switch account" is selected, moves on to sign in again; its link. */
  readonly switching: string;
  readonly switchingLink: string;
  readonly asksAccess: (client: string) => string;
  readonly operator: (name: string) => string;
  readonly risk: string;
  readonly required: string;
  /** A dynamically registered client: who it says it is, `name` escaped by the caller. */
  readonly calledItself: (name: string) => string;
  readonly unnamed: string;
  /** Where its code goes, as its identity: `who` from the two above, the rest escaped. */
  readonly dynamicWeb: (who: string, host: string) => string;
  readonly dynamicLocal: (who: string) => string;
  readonly dynamicApp: (who: string, scheme: string) => string;
  readonly dynamicNote: string;
  /**
   * Where a client with a client ID document sends the code (05 §15): its ID's host is not its
   * callback's, which may be a program on this computer. `host` and `scheme` escaped by the caller.
   */
  readonly returnsWeb: (host: string) => string;
  readonly returnsLocal: (host: string) => string;
  readonly returnsApp: (scheme: string) => string;
  readonly cliAsks: string;
  readonly nameLabel: string;
  readonly scopesLabel: string;
  readonly scope: Readonly<Record<Scope, string>>;
  /** The slot range (05-surfaces §15 «Choosing the slot range»). */
  readonly rangeLabel: string;
  readonly allSlots: string;
  readonly chosenSlots: string;
  /** Of a range chosen: what is not in it. */
  readonly laterNot: string;
  /** Of a range chosen, when creating slots is offered. */
  readonly noCreate: string;
  /** Why some slots are ticked already. */
  readonly follows: string;
  readonly slotsGone: (n: number) => string;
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
    /** As `formAgain`, where what was filled in is back to its defaults. */
    readonly formDefaults: string;
    readonly range: string;
    readonly noSlot: string;
    readonly slotGone: string;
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
    /** The warning, split around the command, which the page shows as code that does not wrap. */
    readonly explain: readonly [before: string, after: string];
    readonly codeLabel: string;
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
  title: "Authorize access to SaveSlot",
  switchAccount: "Switch account",
  hintDiffers: (hint) => `This app asked for ${hint}.`,
  switching: "Signing in again",
  switchingLink: "Continue",
  asksAccess: (client) => `Allow ${client} to access SaveSlot`,
  operator: (name) => `Operated by ${name}`,
  risk: "High risk",
  required: "Required",
  calledItself: (name) => `An app calling itself “${name}”`,
  unnamed: "An unnamed app",
  dynamicWeb: (who, host) => `${who} · ${host}`,
  dynamicLocal: (who) => `${who} · This computer`,
  dynamicApp: (who, scheme) => `${who} · This device · ${scheme}`,
  dynamicNote:
    "SaveSlot hasn't verified this app’s name. Continue only if you started this connection.",
  returnsWeb: (host) => `Returns to ${host}`,
  returnsLocal: (host) => `Returns to ${host} on this computer`,
  returnsApp: (scheme) => `Returns to ${scheme} on this device`,
  cliAsks: "Sign in to the SaveSlot CLI",
  nameLabel: "Connection name",
  scopesLabel: "Permissions",
  scope: {
    "saveslot.read": "Read records",
    "saveslot.write": "Write records",
    "saveslot.schema": "Create slots and change their structure",
    "saveslot.delete": "Delete records",
    "saveslot.artifact": "Create, edit and delete boards and reports",
  },
  rangeLabel: "Slot range",
  allSlots: "All slots, including ones created later",
  chosenSlots: "Only the slots chosen",
  laterNot: "Slots created later are not included.",
  noCreate: "With only some slots, the app can't create new ones.",
  follows: "Filled in from the connection this app has now.",
  slotsGone: (n) => (n === 1 ? "1 of its slots is gone." : `${n} of its slots are gone.`),
  allow: "Allow access",
  allowCli: "Sign in",
  allowing: "Authorizing…",
  allowingCli: "Signing in…",
  handOff: "Returning to the app…",
  handOffDenied: "Access denied",
  handOffLink: "Continue",
  deny: "Deny",
  errorTitle: "This request can't be used",
  errors: {
    client: "SaveSlot doesn't recognize this app’s client ID.",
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
    formDefaults: "This page expired and is back to its defaults. Check it, then confirm again.",
    range: "Choose which slots the app can use.",
    noSlot: "Tick at least one slot, or choose all.",
    slotGone: "A slot you chose is gone. Check the slots, then try again.",
    user: "This account can't authorize access.",
    tenant: "This account has no SaveSlot data yet.",
    name: "Use a name of 1 to 100 characters, without line breaks.",
    nameTaken: "That name is taken. Choose another.",
    scopes: "These permissions weren't offered in this request.",
    tooManyApps:
      "50 self-registered apps are connected already. Revoke ones you don't use, then try again.",
    internal: "Something went wrong. Try again later.",
    signIn: "Sign-in failed. Reconnect from the app.",
  },
  device: {
    title: "Sign in to the SaveSlot CLI",
    explain: [
      "This gives the command line full access to your SaveSlot. Approve only if you ran ",
      " yourself and the code matches your terminal.",
    ],
    codeLabel: "Terminal code",
    approve: "Sign in",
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
  title: "授权访问 SaveSlot",
  switchAccount: "切换账户",
  hintDiffers: (hint) => `应用要求的账户：${hint}。`,
  switching: "正在重新登录",
  switchingLink: "继续",
  asksAccess: (client) => `授权 ${client} 访问 SaveSlot`,
  operator: (name) => `运营方：${name}`,
  risk: "高风险",
  required: "必需",
  calledItself: (name) => `一个自称“${name}”的应用`,
  unnamed: "未命名应用",
  dynamicWeb: (who, host) => `${who} · ${host}`,
  dynamicLocal: (who) => `${who} · 本机`,
  dynamicApp: (who, scheme) => `${who} · 本机 ${scheme}`,
  dynamicNote: "应用名称未经核实，仅在你主动发起连接时授权。",
  returnsWeb: (host) => `完成后回到 ${host}`,
  returnsLocal: (host) => `完成后回到本机的 ${host}`,
  returnsApp: (scheme) => `完成后回到本机应用 ${scheme}`,
  cliAsks: "登录 SaveSlot 命令行",
  nameLabel: "连接名称",
  scopesLabel: "权限",
  scope: {
    "saveslot.read": "读取记录",
    "saveslot.write": "写入记录",
    "saveslot.schema": "创建数据空间、修改结构",
    "saveslot.delete": "删除记录",
    "saveslot.artifact": "创建、编辑和删除看板与报告",
  },
  rangeLabel: "数据空间范围",
  allSlots: "全部数据空间，含以后新建的",
  chosenSlots: "只有选中的数据空间",
  laterNot: "以后新建的不在内。",
  noCreate: "只给一部分时，应用不能新建数据空间。",
  follows: "已照这个应用现在的连接选好。",
  slotsGone: (n) => `其中 ${n} 个已经不在了。`,
  allow: "允许访问",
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
    clientUnknown: "应用登记无效或已过期，请在应用中移除 SaveSlot 后重新添加。",
    registrationOff: "此服务器不接受应用自行登记，请联系管理员。",
    clientLimited: "请求太多，请稍后再试。",
    clientBusy: "SaveSlot 正忙，请稍后再试。",
    redirect: "应用要求回到一个未登记的地址，没有发送任何内容。",
    tooLong: "请求太长。",
    webRequest: "登录链接不完整，请从网页查看器重新登录。",
    form: "表单已过期或已提交，请回到应用重新开始。",
    formAgain: "页面已过期，请再确认一次。",
    formDefaults: "页面已过期，各项已回到默认。请核对后再确认。",
    range: "请选择应用能用哪些数据空间。",
    noSlot: "请至少勾选一个数据空间，或选择全部。",
    slotGone: "选中的数据空间有的已经不在了。请核对后再试。",
    user: "这个账户不能授权访问。",
    tenant: "这个账户还没有 SaveSlot 数据。",
    name: "名字需 1 到 100 个字符，不能换行。",
    nameTaken: "这个名字已被使用，请换一个。",
    scopes: "提交的权限不在这次请求的范围内。",
    tooManyApps: "自己登记的应用已接入 50 个。先吊销不用的连接，再试一次。",
    internal: "出了点问题，请稍后再试。",
    signIn: "登录未完成，请回到应用重新连接。",
  },
  device: {
    title: "登录 SaveSlot 命令行",
    explain: ["命令行将完全访问你的 SaveSlot。只在你自己运行了 ", "、且代码与终端一致时批准。"],
    codeLabel: "终端代码",
    approve: "登录",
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
