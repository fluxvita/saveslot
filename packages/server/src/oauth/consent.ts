// The authorization page (docs/zh-CN/spec/05-surfaces.md §15 «Remote authorization»): `GET /oauth/authorize`
// shows the request to the user who is signed in, `POST /oauth/authorize` takes the answer.
//
// Who the user is comes from the identity provider (02-architecture §12): signing in, its cookie and
// its form are the provider's. The page asks it for the current user and, when there is none, for
// the response that starts a sign-in with the whole request as the way back. Every request,
// GET or POST, is checked again from its query (client document, redirect URI, PKCE, scopes,
// resource): nothing of an earlier check is trusted.
//
// The answer form carries a one-time token bound to the provider's sign-in (`session`) and to the
// request the page was shown for (its query): a page of one sign-in cannot be answered under
// another, a sign-out leaves its forms useless, and a token cannot answer another request. Pages are
// never framed, never cached, send a referrer only to this service (so that a form posted here
// carries its `Origin`), and the way back to the client carries none. The consent page's forms may
// go to this service and to the origin of the request's redirect URI: a browser checks a redirect
// after the answer against `form-action` too. So the answer goes back to an `https` redirect URI by a
// page that refreshes to it (`handOff`), not by a redirect, and a callback that sends the browser on
// to another origin is not stopped. Whatever a client or a user wrote is escaped.
// Cookies and form fields are read through Maps and URLSearchParams only.

import { createHash, randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  type AuthorizationRequest,
  CODE_SECONDS,
  checkAuthorizationRequest,
  connectionNameOk,
  connectionNameTaken,
  consentScopes,
  DCR_CLIENTS_PER_USER,
  DEFAULT_SCOPES,
  escapeHtml,
  type IdentityProvider,
  type IdentityRequest,
  type IdentityResponse,
  issueCode,
  type OAuthDeps,
  PAGE_ICON,
  PAGE_MARK,
  redirectWith,
  resolveClient,
  SCOPES,
  type Scope,
  type SetCookie,
  type SlotChoices,
  type SlotRange,
  safeReturnTo,
  setCookieHeader,
  slotChoices,
  type TenantId,
  tokenHash,
  validLoginHint,
} from "@fluxvita/saveslot-service";
import { requestUrl } from "../request-host.ts";
import { HANDHELD_IMAGE } from "./handheld.ts";
import { type KnownAppNotice, type KnownApps, knownApp, noticeFor } from "./known-apps.ts";
import { langOf, type OAuthTexts, oauthTexts } from "./texts.ts";

/** The authorization page's path. */
const OAUTH_AUTHORIZE = "/oauth/authorize";
/** The scopes the page marks as the ones to think twice about (05 §15 «Defaults of the authorization page»). */
const THINK_TWICE: readonly Scope[] = ["saveslot.schema", "saveslot.delete"];
/** The answer form's body limit. */
export const CONSENT_BODY_MAX_BYTES = 16 * 1024;
/** How long an answer form stays good. */
export const FORM_SECONDS = 10 * 60;

export interface ConsentContext {
  readonly deps: OAuthDeps;
  readonly identity: IdentityProvider;
  readonly now: () => string;
  /** The source address of a request (behind trusted proxies). */
  readonly remote: (req: IncomingMessage) => string;
  readonly warn: (event: string, fields: Readonly<Record<string, string>>) => void;
  /** The apps the deployment knows (`SAVESLOT_KNOWN_APPS`); none when not given. */
  readonly knownApps?: KnownApps;
}

/** The cookies of a request, by name; the first of a name wins. */
export function cookiesOf(header: string | undefined): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i <= 0) continue;
    const name = part.slice(0, i).trim();
    if (name !== "" && !out.has(name)) out.set(name, part.slice(i + 1).trim());
  }
  return out;
}

/** The first value of each name of a query or form, as the provider reads it. */
export function fieldsOf(params: URLSearchParams): Map<string, string> {
  const out = new Map<string, string>();
  for (const [k, v] of params) if (!out.has(k)) out.set(k, v);
  return out;
}

export function headersOf(req: IncomingMessage): Map<string, string> {
  const out = new Map<string, string>();
  for (const [k, v] of Object.entries(req.headers)) {
    if (typeof v === "string") out.set(k, v);
    else if (Array.isArray(v)) out.set(k, v.join(", "));
  }
  return out;
}

/**
 * The pages' one script, in every page and allowed by its hash alone: a form answers once. The first
 * submit marks the form sent and shows the busy text of the button that sent it (`data-busy`); a
 * second submit while the answer is on its way is dropped, so a second tap cannot send the used
 * token again. The mark lasts `SENT_SECONDS`: an answer that hands the page to the system (a
 * callback with a scheme of an app) leaves the page where it is, and a later click then goes
 * through and gets the page again with a new token. The submitter is never disabled: a disabled
 * button drops its `decision` from the form. A page taken back from the browser's history is
 * loaded again, with a new token.
 */
export const SENT_SECONDS = 10;
export const PAGE_SCRIPT =
  'document.querySelector("input[name=name]")?.addEventListener("input",e=>{document.querySelector("summary span").textContent=e.target.value});' +
  'for(const f of document.forms)f.addEventListener("submit",e=>{if(f.classList.contains("sent")){e.preventDefault();return}f.classList.add("sent");const b=e.submitter,t=b&&b.textContent;if(b&&b.dataset.busy)b.textContent=b.dataset.busy;setTimeout(()=>{f.classList.remove("sent");if(b)b.textContent=t},' +
  `${SENT_SECONDS * 1000})});addEventListener("pageshow",e=>{if(e.persisted)location.reload()})`;
const SCRIPT_SOURCE = `'sha256-${createHash("sha256").update(PAGE_SCRIPT).digest("base64")}'`;

/**
 * The pages' content security policy; `formSource`, a source `form-action` allows besides 'self';
 * `script`, the fixed script a page has besides the one of every page, allowed by its hash too.
 */
function contentSecurityPolicy(formSource?: string, script?: string): string {
  const scripts =
    script === undefined
      ? SCRIPT_SOURCE
      : `${SCRIPT_SOURCE} 'sha256-${createHash("sha256").update(script).digest("base64")}'`;
  const forms = formSource === undefined ? "'self'" : `'self' ${formSource}`;
  return `default-src 'none'; script-src ${scripts}; style-src 'unsafe-inline'; img-src data:; form-action ${forms}; frame-ancestors 'none'; base-uri 'none'`;
}

/** Headers of every page of the authorization server. */
export const PAGE_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store",
  pragma: "no-cache",
  "content-security-policy": contentSecurityPolicy(),
  "x-frame-options": "DENY",
  "x-content-type-options": "nosniff",
  "referrer-policy": "same-origin",
} as const;

/**
 * The source of a redirect URI that already matched the client's, as `form-action` writes it: the
 * origin of an `http` or `https` URI, the scheme of another (`com.example.app:`). Undefined for one
 * that is neither, so nothing of the URI but these is ever written into a header.
 */
export function redirectSource(redirectUri: string): string | undefined {
  let u: URL;
  try {
    u = new URL(redirectUri);
  } catch {
    return undefined;
  }
  if (u.protocol === "http:" || u.protocol === "https:") {
    return /^https?:\/\/[A-Za-z0-9.:[\]-]+$/.test(u.origin) ? u.origin : undefined;
  }
  return /^[a-z][a-z0-9+.-]*:$/.test(u.protocol) ? u.protocol : undefined;
}

/** The brand mark: four bars around an amber centre. */
const CHECK_ICON =
  '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const CROSS_ICON =
  '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg>';
const ARROW_ICON =
  '<svg class="arrow" width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 8h9M9 4.5L12.5 8 9 11.5"/></svg>';

/**
 * The pages' look: a white card on a softly lit ground, the handheld at its corner, amber for the
 * one main button. Everything is in the page itself: it loads no font, style or image.
 */
export const STYLE = `*{box-sizing:border-box}
::selection{background:#fbe3a6;color:#161a2b}
html{color-scheme:light;min-height:100%;background:#fcfbf8}
body{margin:0;min-height:100vh;display:flex;flex-direction:column;color:#161a2b;font:14.5px/1.6 Geist,-apple-system,BlinkMacSystemFont,"PingFang SC","Noto Sans SC","Microsoft YaHei",sans-serif;-webkit-font-smoothing:antialiased}
a{color:#8a5a08;text-underline-offset:3px;text-decoration-thickness:1px;transition:color .12s}
a:hover{color:#161a2b}
header{display:flex;align-items:center;gap:8px;padding:16px 24px;font-size:19px;font-weight:600;letter-spacing:-.02em}
header svg{flex:none}
.account{margin-left:auto;min-width:0;text-align:right;font-size:14px;letter-spacing:normal;overflow-wrap:anywhere}
.account button,.account button:hover{max-width:100%;padding:8px 0;background:none;box-shadow:none;font-size:inherit;font-weight:500;text-align:right}
.account button:after,summary:after{content:"";flex:none;width:6px;height:6px;border:solid currentColor;border-width:0 1.5px 1.5px 0;transform:rotate(45deg);margin:-4px 2px 0 4px}
.account span{display:block;color:#8a5a08;font-size:13px}
#account{inset:56px 20px auto auto;margin:0}
#account:not(:popover-open){display:none}
#account:popover-open{display:block}
main{flex:1;display:grid;justify-items:center;align-items:start;padding:clamp(64px,9vh,88px) 16px 56px;overflow-x:clip}
.card{position:relative;min-width:0;width:min(100%,456px);display:flex;flex-direction:column;gap:16px;padding:32px;background:#fff;border-radius:20px;box-shadow:0 0 0 1px rgba(22,26,43,.1)}
.handheld{position:absolute;right:-34px;top:-72px;width:84px;pointer-events:none}
.screen{position:absolute;right:-22px;top:-48px;width:65px;height:42px;display:grid;place-items:center;font:700 15px/1 monospace;color:#f2c35a;pointer-events:none}
h1{margin:0;font-size:23px;font-weight:600;line-height:1.25;letter-spacing:-.02em;overflow-wrap:anywhere}
p{margin:0}
.sub{font-size:15px;color:#5b5d65;overflow-wrap:anywhere}
.sub strong{color:#161a2b;font-weight:600}
.app{display:flex;align-items:center;gap:12px}
.app img{flex:none;width:32px;height:32px;border-radius:8px}
.card>.host{font-weight:600;overflow-wrap:anywhere;margin-top:-12px}
small,summary span{font-size:13px;font-weight:400;color:#626570}
form .actions button{flex:1;padding:12px 8px}
form .actions .primary{flex:2}
.note{padding:12px 16px;border-radius:10px;background:#f6f4f0;font-size:14px}
.note.bad{background:#fbe0dd}
.note code{font:13px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;white-space:nowrap}
.notice{overflow-wrap:anywhere}
form{display:flex;flex-direction:column;gap:16px;margin:0}
.field{display:grid;gap:6px;font-size:13px;font-weight:700}
input[type=text]{width:100%;font:inherit;font-size:15px;font-weight:500;color:inherit;background:#fff;border:1px solid #e6e4df;border-radius:10px;padding:11px 14px;outline:0}
input[type=text]:focus-visible{outline:3px solid #161a2b;outline-offset:2px}
fieldset{margin:0;padding:0;border:0;min-width:0}
legend{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:4px 12px;width:100%;padding:0;margin-bottom:4px;font-size:15px;font-weight:600}
.scope{display:flex;align-items:center;gap:12px;padding:11px 0;border-bottom:1px solid #f0ede7;cursor:pointer}
.scope:has(:disabled){cursor:default}
.scope span{flex:1}
input[type=checkbox],input[type=radio]{width:18px;height:18px;margin:0;accent-color:#161a2b;flex:none}
input[type=checkbox]:disabled{appearance:none;display:grid;place-items:center;opacity:1;color:inherit}
input[type=checkbox]:disabled:after{content:"✓";font-weight:700}
.risk{border-radius:6px;background:#fcebe8;color:#a33225;font-size:12px;font-weight:600;padding:1px 6px;flex:none}
.slots{padding-left:30px}
.range:has(input[value=all]:checked) .slots{display:none}
.list{max-height:270px;overflow-y:auto}
.slots .scope bdi{flex:1;min-width:0;overflow-wrap:anywhere}
.slots small{display:block}
.list+small{padding-top:8px}
.range .note{margin-bottom:4px}
details summary{display:flex;align-items:center;gap:8px;cursor:pointer;font-size:14px;list-style:none}
summary::-webkit-details-marker{display:none}
summary span{max-width:58%;margin-left:auto;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
details[open] summary span{visibility:hidden}
details[open] summary:after{transform:rotate(225deg);margin-top:4px}
details .field{margin:10px 0 6px}
.actions{display:flex;flex-direction:row-reverse;gap:10px;margin-top:4px}
button,.actions a{display:inline-flex;align-items:center;justify-content:center;gap:6px;font:inherit;font-size:15px;font-weight:700;line-height:1.2;color:#161a2b;text-decoration:none;padding:11px 20px;border:0;border-radius:10px;background:#fff;box-shadow:inset 0 0 0 1px rgba(22,26,43,.16);cursor:pointer;transition:background .12s,box-shadow .12s}
button:hover,.actions a:hover{color:#161a2b;box-shadow:inset 0 0 0 1px rgba(22,26,43,.28)}
button:active,.actions a:active{background:#f6f4f0}
button.primary,.handoff:not(.denied) .actions a{background:#f2b33d;box-shadow:none}
button.primary:hover,.handoff:not(.denied) .actions a:hover{background:#dda436;box-shadow:none}
button.primary:active,.handoff:not(.denied) .actions a:active{background:#cf972b;box-shadow:none}
.actions a .arrow{flex:none;transition:transform .16s cubic-bezier(.16,1,.3,1)}
.actions a:hover .arrow{transform:translateX(2px)}
form.sent button{opacity:.6;cursor:progress}
.handoff{display:flex;flex-direction:column}
.handoff h1{margin:0 0 14px}
.status{width:44px;height:44px;border-radius:50%;display:grid;place-items:center;margin-bottom:12px;animation:pop .26s cubic-bezier(.16,1,.3,1)}
.status.ok{background:#dcf3e4;color:#146c39}
.status.no{background:#f0ede7;color:#5b5d65}
.dest{display:flex;align-items:center;gap:10px;padding:12px 14px;border-radius:12px;background:#f6f4f0;font-size:14px;font-weight:600;color:#161a2b}
.dest .host{min-width:0;overflow-wrap:anywhere}
.spin{flex:none;width:16px;height:16px;border-radius:50%;border:2px solid rgba(22,26,43,.14);border-top-color:#161a2b;animation:spin .75s linear infinite}
.fallback{display:grid;grid-template-rows:0fr;opacity:0;visibility:hidden;pointer-events:none;animation:reveal .32s cubic-bezier(.16,1,.3,1) 2s forwards}
.fallback>div{overflow:hidden}
.fallback .actions{margin:16px -6px -6px;padding:6px}
@keyframes pop{from{opacity:.5;transform:scale(.92)}to{opacity:1;transform:none}}
@keyframes spin{to{transform:rotate(360deg)}}
@keyframes reveal{0%{grid-template-rows:0fr;opacity:0;visibility:visible;pointer-events:none}100%{grid-template-rows:1fr;opacity:1;visibility:visible;pointer-events:auto}}
@media (prefers-reduced-motion:reduce){.status,.spin,.fallback{animation:none}.fallback{grid-template-rows:1fr;opacity:1;visibility:visible;pointer-events:auto}.actions a .arrow{transition:none}.actions a:hover .arrow{transform:none}}
:focus-visible{outline:3px solid #161a2b;outline-offset:3px}
@media (max-width:760px){
header{padding:12px 16px;font-size:16px}
.account{font-size:12px}
main{padding:58px 14px 24px;grid-template-columns:minmax(0,1fr)}
.card{padding:24px 20px}
.handheld{right:10px;top:-60px;width:56px}
.screen{right:18px;top:-44px;width:44px;height:28px;font-size:10px}
h1{font-size:clamp(17px,5.1vw,22px)}
.actions button,.actions a{flex:1}
}`;

/**
 * A page of the authorization server: `body` is HTML made by the caller, escaped where it must be,
 * and goes in the card. `screen`, a few ASCII letters for the handheld's screen.
 */
export function page(
  t: OAuthTexts,
  body: string,
  title: string = t.title,
  screen = "",
  head = "",
  account?: { readonly userName: string; readonly hint?: string | undefined },
): string {
  const menu =
    account === undefined
      ? ""
      : `<div class="account"><button type="button" popovertarget="account"><bdi>${escapeHtml(account.userName)}</bdi></button>${account.hint === undefined ? "" : `<span>${escapeHtml(t.hintDiffers(account.hint))}</span>`}</div>`;
  return `<!doctype html>
<html lang="${t.htmlLang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${PAGE_ICON}${head}<title>${escapeHtml(title)}</title>
<style>${STYLE}</style>
</head><body><header>${PAGE_MARK}SaveSlot${menu}</header>
<main><div class="card"><img class="handheld" src="${HANDHELD_IMAGE}" alt="">${screen === "" ? "" : `<span class="screen" aria-hidden="true">${escapeHtml(screen)}</span>`}
${body}
</div></main><script>${PAGE_SCRIPT}</script></body></html>`;
}

export function sendPage(
  res: ServerResponse,
  status: number,
  html: string,
  cookies: readonly SetCookie[] = [],
  extra: readonly (readonly [string, string])[] = [],
  o: { readonly formSource?: string | undefined; readonly script?: string } = {},
): number {
  res.writeHead(status, {
    ...Object.fromEntries(extra),
    ...PAGE_HEADERS,
    ...(o.formSource === undefined && o.script === undefined
      ? {}
      : { "content-security-policy": contentSecurityPolicy(o.formSource, o.script) }),
    "content-length": Buffer.byteLength(html),
    ...(cookies.length === 0 ? {} : { "set-cookie": cookies.map(setCookieHeader) }),
  });
  res.end(html);
  return status;
}

export function errorPage(
  res: ServerResponse,
  t: OAuthTexts,
  status: number,
  message: string,
  cookies: readonly SetCookie[] = [],
): number {
  return sendPage(
    res,
    status,
    page(t, `<h1>${escapeHtml(t.errorTitle)}</h1><p class="sub">${escapeHtml(message)}</p>`),
    cookies,
  );
}

export function redirect(
  res: ServerResponse,
  location: string,
  cookies: readonly SetCookie[] = [],
): number {
  res.writeHead(302, {
    location,
    "cache-control": "no-store",
    "referrer-policy": "no-referrer",
    ...(cookies.length === 0 ? {} : { "set-cookie": cookies.map(setCookieHeader) }),
  });
  res.end();
  return 302;
}

/**
 * The answer to a consent form that goes back to the client. For an `https` redirect URI it is a page
 * that moves on to it by a refresh, with a link for a browser that does not refresh: a 302 answering a
 * form has each redirect after it checked against the form page's `form-action`, so a callback that
 * sends the browser on to another origin (www.cursor.com to cursor.com, agent.meta.ai to muse.ai) is
 * stopped and the code never reaches the client; a refresh is not the form's navigation. The page
 * sends no referrer, as the 302 did not. Any other redirect URI (a loopback `http` one, a scheme of an
 * app) gets the 302.
 */
export function handOff(
  res: ServerResponse,
  t: OAuthTexts,
  location: string,
  approved = true,
): number {
  if (!location.startsWith("https://")) return redirect(res, location);
  const to = escapeHtml(location);
  let host = "";
  try {
    host = new URL(location).host;
  } catch {}
  const heading = approved ? t.handOff : t.handOffDenied;
  const dest =
    host === ""
      ? ""
      : `<div class="dest"><span class="spin" aria-hidden="true"></span><span class="host">${escapeHtml(host)}</span></div>`;
  const body = `<div class="handoff${approved ? "" : " denied"}" role="status"><span class="status ${approved ? "ok" : "no"}" aria-hidden="true">${approved ? CHECK_ICON : CROSS_ICON}</span><h1>${escapeHtml(heading)}</h1>${dest}<div class="fallback"><div><div class="actions"><a href="${to}" rel="noreferrer">${escapeHtml(t.handOffLink)}${ARROW_ICON}</a></div></div></div></div>`;
  return sendPage(
    res,
    200,
    page(
      t,
      body,
      t.title,
      approved ? "OK" : "",
      `<meta name="referrer" content="no-referrer"><meta http-equiv="refresh" content="0;url=${to}">`,
    ),
  );
}

/**
 * The answer to "use another account": the sign-in ended (`cookies` clear it), a page that moves on
 * to `location`, a path of this service, by a refresh. Not a redirect: every redirect after a form's
 * answer is checked against the page's `form-action`, and the sign-in the next request starts may
 * send the browser to the platform's login address, another origin.
 */
export function moveOn(
  res: ServerResponse,
  t: OAuthTexts,
  location: string,
  cookies: readonly SetCookie[],
): number {
  const to = escapeHtml(location);
  const body = `<div class="handoff" role="status"><h1>${escapeHtml(t.switching)}</h1><div class="fallback"><div><div class="actions"><a href="${to}">${escapeHtml(t.switchingLink)}${ARROW_ICON}</a></div></div></div></div>`;
  return sendPage(
    res,
    200,
    page(t, body, t.title, "", `<meta http-equiv="refresh" content="0;url=${to}">`),
    cookies,
  );
}

/**
 * An identity provider's refusal, which comes with no page (what failed is not said), given one a
 * person can read: the same for every refusal of its kind, with what to do next. Any other answer
 * is as it was.
 */
export function withRefusalPage(r: IdentityResponse, t: OAuthTexts): IdentityResponse {
  if (r.kind !== "page" || r.html !== "" || r.status < 400) return r;
  const message =
    r.status === 429
      ? t.errors.clientLimited
      : r.status >= 500
        ? t.errors.internal
        : t.errors.signIn;
  return {
    ...r,
    html: page(t, `<h1>${escapeHtml(t.errorTitle)}</h1><p class="sub">${escapeHtml(message)}</p>`),
  };
}

export function identityResponse(
  res: ServerResponse,
  answer: IdentityResponse,
  t: OAuthTexts,
): number {
  const r = withRefusalPage(answer, t);
  if (r.kind === "redirect") return redirect(res, r.location, r.cookies);
  if (r.kind === "page") return sendPage(res, r.status, r.html, r.cookies, r.headers);
  // A status is answered only to the provider's own paths; a sign-in sent here has none.
  res.writeHead(r.status, { ...Object.fromEntries(r.headers ?? []), "content-length": 0 });
  res.end();
  return r.status;
}

/** An answer form of at most `CONSENT_BODY_MAX_BYTES`; undefined when it is not one. */
export async function readForm(req: IncomingMessage): Promise<URLSearchParams | undefined> {
  const type = (req.headers["content-type"] ?? "").split(";")[0]?.trim().toLowerCase();
  if (type !== "application/x-www-form-urlencoded") return undefined;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req as AsyncIterable<Buffer>) {
    size += c.length;
    if (size > CONSENT_BODY_MAX_BYTES) return undefined;
    chunks.push(c);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
}

/**
 * What the page fills in for a connection: a name not yet used in the tenant (the client's, or it
 * with a number after it), and the slot range.
 */
async function defaultsOf(
  ctx: ConsentContext,
  tenant: TenantId,
  r: AuthorizationRequest,
): Promise<Pick<Shown, "name" | "range">> {
  if (r.client.builtIn) return {};
  const wanted = knownApp(ctx.knownApps, r.client, r.redirectUri)?.name ?? r.client.name;
  return ctx.deps.pool.use(tenant, async (t) => {
    const range = rangeDefault(await slotChoices(t.store, r.client.id));
    const base = connectionNameOk(wanted) ? wanted : "Agent";
    if (!(await connectionNameTaken(t.store, base))) return { name: base, range };
    for (let i = 2; i < 100; i++) {
      const n = `${base} (${i})`;
      if (connectionNameOk(n) && !(await connectionNameTaken(t.store, n)))
        return { name: n, range };
    }
    return { name: base, range };
  });
}

/** What an answer form's token is bound to: the sign-in, and the request the page was shown for. */
function formBinding(session: string, query: string): string {
  return `${session} ${tokenHash(query)}`;
}

/**
 * Who a dynamically registered client is, as the page can say it: where its code goes — the
 * redirect's host, this computer (loopback), or the app its scheme opens — and its name only as
 * its own claim, never a link. HTML, every part escaped.
 */
function dynamicAsks(t: OAuthTexts, name: string, redirectUri: string): string {
  const who = escapeHtml(name === "" ? t.unnamed : t.calledItself(name));
  const u = new URL(redirectUri);
  if (u.protocol === "https:") return t.dynamicWeb(who, `<strong>${escapeHtml(u.host)}</strong>`);
  if (u.protocol === "http:") return t.dynamicLocal(who);
  return t.dynamicApp(who, `<strong>${escapeHtml(u.protocol)}</strong>`);
}

/**
 * Where the code goes (05 §15), for a client with a client ID document and for any app on the
 * deployment's list: the ID's host vouches for the name, not for the callback, which may be any
 * program on this computer listening on loopback; a listed entry may name several hosts. A
 * dynamically registered client not on the list already says it in `dynamicAsks`.
 */
function returnsTo(t: OAuthTexts, redirectUri: string): string {
  const u = new URL(redirectUri);
  const where =
    u.protocol === "https:"
      ? t.returnsWeb(`<strong>${escapeHtml(u.host)}</strong>`)
      : u.protocol === "http:"
        ? t.returnsLocal(`<strong>${escapeHtml(u.host)}</strong>`)
        : t.returnsApp(`<strong>${escapeHtml(u.protocol)}</strong>`);
  return `<p class="sub returns">${where}</p>`;
}

/** The slot range as the page shows it: what can be chosen, and what is. */
interface RangeShown {
  readonly slots: SlotChoices["slots"];
  /** The choice made: none when the form sent had none. */
  readonly choice?: "all" | "chosen";
  readonly ticked: readonly string[];
  /** Filled in from the connection the app has now, this many of its slots gone. */
  readonly follows?: { readonly gone: number };
}

/**
 * What the page fills in (05 §15 «Choosing the slot range»): all; or, when the connection this
 * client registered last covers only some slots, those that are left, so that authorizing again
 * does not widen unnoticed.
 */
function rangeDefault({ slots, limited }: SlotChoices): RangeShown {
  return limited === undefined
    ? { slots, choice: "all", ticked: [] }
    : { slots, choice: "chosen", ticked: limited.slots, follows: { gone: limited.gone } };
}

/**
 * The range a form gives, `bad` when its field is not one the page has. Whatever is missing or
 * gone is a `problem` to show the page again with, never all.
 */
function rangeSent(
  t: OAuthTexts,
  form: URLSearchParams,
  slots: SlotChoices["slots"],
):
  | "bad"
  | { readonly shown: RangeShown; readonly problem: string }
  | { readonly shown: RangeShown; readonly range: SlotRange } {
  const sent = form.getAll("range");
  const [choice] = sent;
  if (sent.length > 1 || (choice !== undefined && choice !== "all" && choice !== "chosen")) {
    return "bad";
  }
  const asked = [...new Set(form.getAll("slot"))];
  const ticked = slots.filter((s) => asked.includes(s.id)).map((s) => s.id);
  if (choice === undefined) return { shown: { slots, ticked }, problem: t.errors.range };
  const shown: RangeShown = { slots, choice, ticked };
  if (choice === "all") return { shown, range: "all" };
  if (asked.length === 0) return { shown, problem: t.errors.noSlot };
  if (ticked.length < asked.length) return { shown, problem: t.errors.slotGone };
  return { shown, range: ticked };
}

/** The range's part of the form. */
function rangeHtml(t: OAuthTexts, r: RangeShown, creates: boolean): string {
  const legend = `<legend>${escapeHtml(t.rangeLabel)}</legend>`;
  // No slot yet, and no narrower connection: nothing to choose.
  if (r.slots.length === 0 && r.choice === "all") {
    return `<fieldset>${legend}<p class="sub">${escapeHtml(t.allSlots)}</p><input type="hidden" name="range" value="all"></fieldset>`;
  }
  const choice = (value: "all" | "chosen", label: string) =>
    `<label class="scope"><input type="radio" name="range" value="${value}"${r.choice === value ? " checked" : ""}><span>${escapeHtml(label)}</span></label>`;
  const slots = r.slots.map(
    (s) =>
      `<label class="scope"><input type="checkbox" name="slot" value="${escapeHtml(s.id)}"${r.ticked.includes(s.id) ? " checked" : ""}><bdi>${escapeHtml(s.name)}</bdi></label>`,
  );
  const f = r.follows;
  const why =
    f === undefined
      ? ""
      : `<p class="note">${escapeHtml(t.follows)}${f.gone === 0 ? "" : `<br>${escapeHtml(t.slotsGone(f.gone))}`}</p>`;
  const limits = (creates ? [t.laterNot, t.noCreate] : [t.laterNot])
    .map((x) => `<small>${escapeHtml(x)}</small>`)
    .join("");
  return `<fieldset class="range">${legend}${why}${choice("all", t.allSlots)}${choice("chosen", t.chosenSlots)}<div class="slots">${slots.length === 0 ? "" : `<div class="list">${slots.join("")}</div>`}${limits}</div></fieldset>`;
}

interface Shown {
  readonly request: AuthorizationRequest;
  readonly query: string;
  readonly userName: string;
  readonly session: string;
  readonly name?: string;
  readonly ticked?: readonly string[];
  /** For a connection: its slot range. */
  readonly range?: RangeShown;
  readonly problem?: string;
  /** The problem is with the name sent: the name field opens. */
  readonly nameProblem?: boolean;
  /** 200 when not given. */
  readonly status?: number;
  /** The client's `login_hint`, when it is not the account signed in (`hintOf`). */
  readonly hint?: string;
  /** Cookies the page's answer sets too: a used `prompt=login` marker taken out. */
  readonly cookies?: readonly SetCookie[];
}

/**
 * The request's `login_hint` when the page should say it is not the account signed in (05 §15).
 * Undefined when there is none, when it is that account (case and surrounding space aside), or when
 * `validLoginHint` refuses it: the page does not show it.
 */
export function hintOf(query: URLSearchParams, name: string): string | undefined {
  const hint = validLoginHint(query.get("login_hint") ?? undefined);
  if (hint === undefined) return undefined;
  return hint.toLowerCase() === name.trim().toLowerCase() ? undefined : hint;
}

/** How long a `prompt=login` request waits for its new sign-in: as long as the sign-in's own state. */
const REAUTH_SECONDS = 10 * 60;
/** The cookie that carries the `prompt=login` requests' one-time markers through their sign-ins. */
const REAUTH_COOKIE = "saveslot_reauth";
/**
 * The most markers the cookie keeps, the newest first: requests of one browser waiting for their
 * sign-ins at the same time (two connectors added together), without letting a client that sends a
 * browser through many requests grow the cookie without bound.
 */
const REAUTH_MAX = 4;
/** Hex characters of the request's hash an entry is looked up by. */
const REAUTH_KEY = 16;

/**
 * What a `prompt=login` marker is bound to: the login the browser had when the request came (its
 * `session` hashed, `-` for none), and the request. A marker of one request cannot be used for
 * another, and a marker whose recorded login was altered is not found.
 */
function reauthBinding(before: string, query: string): string {
  return `reauth ${before} ${tokenHash(query)}`;
}

/** One request's entry in the cookie: its marker, the login it recorded, the key it is found by. */
interface ReauthEntry {
  readonly marker: string;
  readonly before: string;
  readonly key: string;
}

/** The key a request's entry is found by: the start of its hash, which is all the lookup needs. */
function reauthKey(query: string): string {
  return tokenHash(query).slice(0, REAUTH_KEY);
}

function reauthName(ctx: ConsentContext): string {
  return ctx.deps.external.startsWith("https://") ? `__Host-${REAUTH_COOKIE}` : REAUTH_COOKIE;
}

/** The entries the browser brought, `marker.before.key` apart by `~`; one not of that shape is left out. */
function reauthEntries(ctx: ConsentContext, ident: IdentityRequest): ReauthEntry[] {
  const out: ReauthEntry[] = [];
  for (const part of (ident.cookies.get(reauthName(ctx)) ?? "").split("~")) {
    const [marker, before, key, ...rest] = part.split(".");
    if (marker === undefined || before === undefined || key === undefined || rest.length > 0) {
      continue;
    }
    if (marker !== "" && before !== "" && key.length === REAUTH_KEY) {
      out.push({ marker, before, key });
    }
  }
  return out.slice(0, REAUTH_MAX);
}

/** The cookie holding `entries`; cleared when there are none. */
function reauthCookie(ctx: ConsentContext, entries: readonly ReauthEntry[]): SetCookie {
  return {
    name: reauthName(ctx),
    value: entries.map((e) => `${e.marker}.${e.before}.${e.key}`).join("~"),
    maxAgeSeconds: entries.length === 0 ? 0 : REAUTH_SECONDS,
    path: "/",
    secure: ctx.deps.external.startsWith("https://"),
  };
}

/**
 * A `prompt=login` request back from its sign-in (05 §15): `new` when the browser brings the
 * request's marker and a login other than the one it had when the request came, `same` when it
 * brings the marker and still that login (the sign-in did not happen), `none` when it brings no
 * marker of this request, used or expired ones included. Only this request's entry is looked at,
 * so other requests' markers waiting in the same cookie are neither used nor lost; that entry is
 * used and taken out either way (`left`: the entries to keep, `cookie` when they changed). Every
 * sign-in makes a new login with a new random ID, so a login other than the one recorded is one
 * that began after the request; the browser holds one login cookie at a time.
 */
async function reauthOf(
  ctx: ConsentContext,
  entries: readonly ReauthEntry[],
  session: string,
  query: string,
  now: string,
): Promise<{ verdict: "new" | "same" | "none"; left: ReauthEntry[]; cookie?: SetCookie }> {
  const key = reauthKey(query);
  const mine = entries.find((e) => e.key === key);
  if (mine === undefined) return { verdict: "none", left: [...entries] };
  const left = entries.filter((e) => e.key !== key);
  const cookie = reauthCookie(ctx, left);
  if (
    !(await ctx.deps.store.useForm(tokenHash(mine.marker), reauthBinding(mine.before, query), now))
  ) {
    return { verdict: "none", left, cookie };
  }
  return { verdict: mine.before === tokenHash(session) ? "same" : "new", left, cookie };
}

/**
 * A new `prompt=login` marker for this request, kept until its sign-in comes back; the cookie with
 * it first, before the other requests' entries (`kept`, an older entry of this request left out),
 * the oldest dropped past `REAUTH_MAX`.
 */
async function newReauth(
  ctx: ConsentContext,
  kept: readonly ReauthEntry[],
  session: string | undefined,
  query: string,
  now: string,
): Promise<SetCookie> {
  const marker = randomBytes(32).toString("base64url");
  const before = session === undefined ? "-" : tokenHash(session);
  await ctx.deps.store.putForm(
    tokenHash(marker),
    reauthBinding(before, query),
    new Date(Date.parse(now) + REAUTH_SECONDS * 1000).toISOString(),
  );
  const key = reauthKey(query);
  return reauthCookie(
    ctx,
    [{ marker, before, key }, ...kept.filter((e) => e.key !== key)].slice(0, REAUTH_MAX),
  );
}

/** `r` with `cookie` set too; a status answer, which sets none, as it is. */
function withCookie(r: IdentityResponse, cookie: SetCookie): IdentityResponse {
  if (r.kind === "status") return r;
  return { ...r, cookies: [...(r.cookies ?? []), cookie] };
}

/** Whether a raw `name=value` pair of a query is a `prompt` field. */
function isPromptPair(pair: string): boolean {
  const eq = pair.indexOf("=");
  const name = eq === -1 ? pair : pair.slice(0, eq);
  try {
    return decodeURIComponent(name.replaceAll("+", " ")) === "prompt";
  } catch {
    return false;
  }
}

/**
 * `query` with no `prompt`, every other field byte for byte as it was: re-encoding the rest could
 * push the address past `RETURN_TO_MAX` (05 §15).
 */
export function withoutPrompt(query: string): string {
  return query
    .split("&")
    .filter((pair) => pair !== "" && !isPromptPair(pair))
    .join("&");
}

/** `query` with `prompt=login` in place of any `prompt`, every other field byte for byte as it was. */
function withPromptLogin(query: string): string {
  const rest = withoutPrompt(query);
  return rest === "" ? "prompt=login" : `${rest}&prompt=login`;
}

/** What `/oauth/authorize` does for the request's `prompt` (05 §15). */
export type Prompt =
  | { readonly none: true }
  | { readonly none: false; readonly login: boolean }
  | "invalid";

/**
 * The request's `prompt` (OpenID Connect Core §3.1.2.1), the first one given: values apart by
 * spaces; `none` with any other is `invalid`; a value it does not know is left aside. `consent` and
 * `select_account` change nothing: the consent page is always shown, with its "use another account".
 */
export function promptOf(query: URLSearchParams): Prompt {
  const values = new Set((query.get("prompt") ?? "").split(" ").filter((v) => v !== ""));
  if (values.has("none")) return values.size === 1 ? { none: true } : "invalid";
  return { none: false, login: values.has("login") };
}

/** A known app's notice as HTML: every character escaped, its one link the only markup. */
function noticeHtml(n: KnownAppNotice): string {
  if (n.link === undefined) return escapeHtml(n.text);
  const { at, url } = n.link;
  return `${escapeHtml(n.text.slice(0, at))}<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(url)}</a>${escapeHtml(n.text.slice(at + url.length))}`;
}

/** Last submitter in the form so Enter keeps the primary action. */
export function switchAccount(t: OAuthTexts): string {
  return `<button type="submit" id="account" popover name="decision" value="switch" formnovalidate>${escapeHtml(t.switchAccount)}</button>`;
}

/** The consent page, with a new one-time form token. */
async function consentPage(
  ctx: ConsentContext,
  res: ServerResponse,
  t: OAuthTexts,
  s: Shown,
): Promise<number> {
  const form = randomBytes(32).toString("base64url");
  const now = ctx.now();
  await ctx.deps.store.putForm(
    tokenHash(form),
    formBinding(s.session, s.query),
    new Date(Date.parse(now) + FORM_SECONDS * 1000).toISOString(),
  );
  const r = s.request;
  const action = `${OAUTH_AUTHORIZE}?${escapeHtml(s.query)}`;
  const parts: string[] = [];
  const known = knownApp(ctx.knownApps, r.client, r.redirectUri);
  if (r.client.builtIn) {
    parts.push(`<h1>${escapeHtml(t.cliAsks)}</h1>`);
  } else if (known !== undefined) {
    // An app on the deployment's list, by a host the page vouches for (05 §15 «Apps the deployment knows»): its
    // name and icon from the list, not what the client says about itself.
    parts.push(
      `<h1 class="app"><img src="${escapeHtml(known.icon)}" alt="" width="32" height="32"><span>${escapeHtml(t.asksAccess(known.name))}</span></h1>`,
    );
    if (known.operator !== undefined)
      parts.push(`<p class="sub">${escapeHtml(t.operator(known.operator))}</p>`);
    parts.push(returnsTo(t, r.redirectUri));
    // The deployment's notice on what the app gets and how to withdraw (05 §15): plain text, its
    // one link the only markup.
    const notice = noticeFor(known, t.htmlLang === "zh-CN" ? "zh" : "en");
    if (notice !== undefined) parts.push(`<p class="note notice">${noticeHtml(notice)}</p>`);
  } else if (r.client.dynamic) {
    parts.push(`<h1>${escapeHtml(t.title)}</h1>`);
    parts.push(`<p class="sub">${dynamicAsks(t, r.client.name, r.redirectUri)}</p>`);
    parts.push(`<p class="note">${escapeHtml(t.dynamicNote)}</p>`);
  } else {
    parts.push(
      // The host is the client's only identity, the name is its own claim (05 §15): the host is
      // shown at least as plainly as the name.
      `<h1>${escapeHtml(t.asksAccess(r.client.name))}</h1><p class="host">${escapeHtml(r.client.host ?? "")}</p>`,
      returnsTo(t, r.redirectUri),
    );
  }
  if (s.problem !== undefined) {
    parts.push(`<p class="note bad" role="alert">${escapeHtml(s.problem)}</p>`);
  }
  // The browser does not put back what was ticked or typed on a page shown before: a page opened
  // again shows its defaults.
  parts.push(`<form method="post" action="${action}" autocomplete="off">`);
  parts.push(`<input type="hidden" name="form_token" value="${escapeHtml(form)}">`);
  if (!r.client.builtIn) {
    const offered = r.scopes ?? DEFAULT_SCOPES;
    // Every scope the client asked for is ticked, whatever kind of client it is (05 §15 «授权页的
    // 默认值»): the user unticks what they will not give. Making schemas and deleting stay marked
    // as the ones to think twice about.
    const ticked = s.ticked ?? offered;
    parts.push(`<fieldset><legend>${escapeHtml(t.scopesLabel)}</legend>`);
    for (const scope of SCOPES.filter((x) => offered.includes(x))) {
      if (scope === "saveslot.read") {
        // Always granted (contract §12): shown ticked, sent as a hidden field.
        parts.push(
          `<label class="scope"><input type="checkbox" checked disabled><span>${escapeHtml(t.scope[scope])}</span><small>${escapeHtml(t.required)}</small></label>`,
          `<input type="hidden" name="scope" value="saveslot.read">`,
        );
      } else {
        const risk = THINK_TWICE.includes(scope) ? `<b class="risk">${escapeHtml(t.risk)}</b>` : "";
        parts.push(
          `<label class="scope"><input type="checkbox" name="scope" value="${scope}"${ticked.includes(scope) ? " checked" : ""}><span>${escapeHtml(t.scope[scope])}</span>${risk}</label>`,
        );
      }
    }
    parts.push(
      "</fieldset>",
      ...(s.range === undefined
        ? []
        : [rangeHtml(t, s.range, offered.includes("saveslot.schema"))]),
      // The name is filled in already; a problem with the one sent shows it open.
      `<details${s.nameProblem === true ? " open" : ""}><summary>${escapeHtml(t.nameLabel)}<span>${escapeHtml(s.name ?? "")}</span></summary>`,
      `<label class="field"><input type="text" name="name" maxlength="100" required value="${escapeHtml(s.name ?? "")}" aria-label="${escapeHtml(t.nameLabel)}"></label></details>`,
    );
  }
  parts.push(
    '<div class="actions">',
    `<button type="submit" class="primary" name="decision" value="allow" data-busy="${escapeHtml(r.client.builtIn ? t.allowingCli : t.allowing)}">${escapeHtml(r.client.builtIn ? t.allowCli : t.allow)}</button>`,
    `<button type="submit" name="decision" value="deny">${escapeHtml(t.deny)}</button>`,
    "</div>",
    switchAccount(t),
    "</form>",
  );
  return sendPage(
    res,
    s.status ?? 200,
    page(t, parts.join("\n"), t.title, "", "", s),
    s.cookies ?? [],
    [],
    { formSource: redirectSource(r.redirectUri) },
  );
}

/**
 * Answers `GET` and `POST /oauth/authorize`; gives the status sent. Other methods: 405.
 */
export async function handleAuthorize(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ConsentContext,
): Promise<number> {
  const t = oauthTexts(langOf(req.headers["accept-language"]));
  if (req.method !== "GET" && req.method !== "POST") {
    res.writeHead(405, { allow: "GET, POST", "cache-control": "no-store" });
    res.end();
    return 405;
  }
  const url = requestUrl(req);
  const query = url.search.slice(1);
  // The whole request goes through the sign-in as the way back: refused here when it cannot.
  const returnTo = safeReturnTo(`${OAUTH_AUTHORIZE}?${query}`);
  if (returnTo === undefined) return errorPage(res, t, 400, t.errors.tooLong);
  const now = ctx.now();

  const checked = await checkAuthorizationRequest({
    query: new URLSearchParams(query),
    external: ctx.deps.external,
    resolveClient: (id) => resolveClient(ctx.deps, id, now, ctx.remote(req)),
  });
  if ("kind" in checked) {
    if (checked.kind === "redirect") return redirect(res, checked.to);
    // Bounded fetches: not the client's fault, so not its error page.
    if (checked.client === "fetch_limited") return errorPage(res, t, 429, t.errors.clientLimited);
    if (checked.client === "fetch_busy") return errorPage(res, t, 503, t.errors.clientBusy);
    if (checked.client === "client_unknown") return errorPage(res, t, 400, t.errors.clientUnknown);
    if (checked.client === "registration_off") {
      return errorPage(res, t, 400, t.errors.registrationOff);
    }
    return errorPage(
      res,
      t,
      400,
      checked.reason === "client" ? t.errors.client : t.errors.redirect,
    );
  }
  const r = checked;
  // Read on the request that shows a page; an answer comes from a page shown already.
  const prompt: Prompt =
    req.method === "GET" ? promptOf(url.searchParams) : { none: false, login: false };
  // The client's redirect URI checked: what is wrong with `prompt` goes back to it, as OIDC gives.
  const refuse = (error: string, cookies: readonly SetCookie[] = []) =>
    redirect(
      res,
      redirectWith(r.redirectUri, { error, state: r.state, iss: ctx.deps.external }),
      cookies,
    );
  if (prompt === "invalid") return refuse("invalid_request");

  const form = req.method === "POST" ? await readForm(req) : undefined;
  const ident: IdentityRequest = {
    method: req.method,
    path: url.pathname,
    query: fieldsOf(url.searchParams),
    headers: headersOf(req),
    cookies: cookiesOf(req.headers.cookie),
    remote: ctx.remote(req),
    ...(form === undefined ? {} : { form: fieldsOf(form) }),
  };
  const who = await ctx.identity.currentUser(ident);
  // A login that ends before a code could be redeemed would give a code that fails at the token
  // endpoint: sign in again first, on GET and on the answer alike.
  const signedIn =
    who !== undefined && Date.parse(who.expiresAt) - Date.parse(now) >= CODE_SECONDS * 1000;
  // `none`: no page. A sign-in would be needed, or else the consent, which is always asked.
  if (prompt.none) return refuse(signedIn ? "consent_required" : "login_required");
  // `login`: a login the browser had when the request came is not used. The way back is the same
  // request, `prompt` and all; a one-time marker the request sets tells it, on its return, from a
  // first arrival, and the consent page is shown only under a login that began after the request.
  // Each `prompt=login` request has its own entry in the cookie, so requests waiting at once do
  // not use or overwrite each other's markers.
  const entries = prompt.login ? reauthEntries(ctx, ident) : [];
  const reauth =
    prompt.login && signedIn
      ? await reauthOf(ctx, entries, who.session, query, now)
      : { verdict: "none" as const, left: entries };
  const used = reauth.cookie === undefined ? [] : [reauth.cookie];
  // Back without a new login: the re-authentication OIDC asks for could not be done.
  if (reauth.verdict === "same") {
    return refuse("login_required", used);
  }
  if (who === undefined || !signedIn || (prompt.login && reauth.verdict !== "new")) {
    const loginHint = validLoginHint(url.searchParams.get("login_hint") ?? undefined);
    const begun = await ctx.identity.beginLogin(ident, returnTo, {
      client: r.client.id,
      ...(prompt.login ? { promptLogin: true } : {}),
      ...(loginHint === undefined ? {} : { loginHint }),
    });
    return identityResponse(
      res,
      prompt.login
        ? withCookie(begun, await newReauth(ctx, reauth.left, who?.session, query, now))
        : begun,
      t,
    );
  }
  if ((await ctx.identity.userState(who.user)) !== "active") {
    return errorPage(res, t, 403, t.errors.user, used);
  }
  const tenant = await ctx.deps.control.tenantOf(who.user);
  if (tenant === undefined || tenant.state !== "active") {
    return errorPage(res, t, 403, t.errors.tenant, used);
  }

  // The client's `login_hint`, said on the page when it is not this account.
  const shownHint = hintOf(url.searchParams, who.name);
  const hint = shownHint === undefined ? {} : { hint: shownHint };

  if (req.method === "GET") {
    return consentPage(ctx, res, t, {
      request: r,
      query,
      userName: who.name,
      session: who.session,
      ...hint,
      cookies: used,
      ...(await defaultsOf(ctx, tenant.id, r)),
    });
  }

  // POST: the answer. The form token first: a form not shown to this sign-in is refused.
  const token = form?.getAll("form_token");
  if (form === undefined || token === undefined || token.length !== 1) {
    return errorPage(res, t, 403, t.errors.form);
  }
  if (
    !(await ctx.deps.store.useForm(
      tokenHash(token[0] as string),
      formBinding(who.session, query),
      now,
    ))
  ) {
    // Expired, already used (a second tap), or of another page or sign-in: nothing is done, and the
    // page is shown again with a new token and its defaults, not with what that form held, which
    // whoever sent it chose.
    return consentPage(ctx, res, t, {
      request: r,
      query,
      userName: who.name,
      session: who.session,
      ...hint,
      ...(await defaultsOf(ctx, tenant.id, r)),
      problem: r.client.builtIn ? t.errors.formAgain : t.errors.formDefaults,
      status: 400,
    });
  }
  const decision = form.getAll("decision");
  if (
    decision.length !== 1 ||
    (decision[0] !== "allow" && decision[0] !== "deny" && decision[0] !== "switch")
  ) {
    return errorPage(res, t, 400, t.errors.form);
  }
  if (decision[0] === "switch") {
    // "Use another account": this sign-in ends, and the same request starts a new one with
    // `prompt=login` so an external login prompts for an account rather than reusing its session;
    // nothing goes back to the client.
    const next = safeReturnTo(`${OAUTH_AUTHORIZE}?${withPromptLogin(query)}`) ?? returnTo;
    return moveOn(res, t, next, await ctx.identity.endLogin(ident));
  }
  if (decision[0] === "deny") {
    return handOff(
      res,
      t,
      redirectWith(r.redirectUri, {
        error: "access_denied",
        state: r.state,
        iss: ctx.deps.external,
      }),
      false,
    );
  }

  let scopes: Scope[];
  let name: string | undefined;
  let range: SlotRange | undefined;
  if (r.client.builtIn) {
    scopes = [...SCOPES];
  } else {
    const ticked = form.getAll("scope");
    const given = consentScopes(ticked, r.scopes);
    if (given === undefined) return errorPage(res, t, 400, t.errors.scopes);
    scopes = given;
    const names = form.getAll("name");
    const wanted = names.length === 1 ? (names[0] as string).trim() : "";
    const { slots, taken } = await ctx.deps.pool.use(tenant.id, async (o) => ({
      slots: (await slotChoices(o.store, r.client.id)).slots,
      taken: connectionNameOk(wanted) && (await connectionNameTaken(o.store, wanted)),
    }));
    const sent = rangeSent(t, form, slots);
    if (sent === "bad") return errorPage(res, t, 400, t.errors.form);
    // Shown again with all that was filled in, the range too: it does not go back to all unnoticed.
    const again = (problem: string, nameProblem: boolean) =>
      consentPage(ctx, res, t, {
        request: r,
        query,
        userName: who.name,
        session: who.session,
        ...hint,
        name: wanted,
        ticked: given,
        range: sent.shown,
        problem,
        nameProblem,
      });
    if (!connectionNameOk(wanted)) return again(t.errors.name, true);
    if (taken) return again(t.errors.nameTaken, true);
    if ("problem" in sent) return again(sent.problem, false);
    name = wanted;
    range = sent.range;
    // A user's dynamically registered clients in use are bounded (05 §15): a new one past the
    // bound is refused, one already in use is not counted against itself.
    if (
      r.client.dynamic &&
      (await ctx.deps.store.dynamicClientsGranted(tenant.id, r.client.id, now)) >=
        DCR_CLIENTS_PER_USER
    ) {
      return errorPage(res, t, 403, t.errors.tooManyApps);
    }
  }

  const code = await issueCode(ctx.deps, {
    client: r.client,
    redirectUri: r.redirectUri,
    codeChallenge: r.codeChallenge,
    resource: r.resource,
    user: who.user,
    login: who.session,
    ...(who.sid === undefined ? {} : { loginSid: who.sid }),
    tenant: tenant.id,
    ...(r.scopes === undefined ? {} : { requestedScopes: r.scopes }),
    scopes,
    ...(name === undefined ? {} : { name }),
    range,
    now,
  });
  return handOff(
    res,
    t,
    redirectWith(r.redirectUri, { code, state: r.state, iss: ctx.deps.external }),
  );
}
