// The confirmation page for the user in person (docs/spec/05-surfaces.md «Confirmation page for
// the user in person»), server mode only: `GET /confirm/{token}` shows what a kind renders of its
// object to the user of the account the token belongs to, signed in in this browser, with the
// kind's choices and Decline; `POST /confirm/{token}` takes the choice. `GET /oauth/confirm/{handle}`
// is the way back after a login: the login's `return_to` carries that handle, never the token.
//
// One mechanism for every kind. What a kind defines (`ConfirmationKindHandler`): what the page shows
// of the object, what a choice executes and what happens when the object's version no longer
// matches, how the result is shown after the `POST`, and whether it needs a fresh login. This
// version has one kind, `pending_item` (`PENDING_ITEM`). The kind is read from the token's record,
// never from the request.
//
// Signing in is the identity provider's, as on the authorization page (consent.ts), and so are the
// one-time form tokens (`web_forms`), bound here to the sign-in and to this token. A `POST`:
// `Origin` checked as the login page's (present and not this service's, or `null`: 403); signed in
// as a user of the token's account (another: 403); the click delay (within
// `CONFIRM_CLICK_DELAY_MS` of the page being shown: refused, the token not used); the form token,
// bound to the choices the page offered, and the choice one of them or Decline; then the token is
// used, once, whatever follows: Decline executes nothing, a choice runs what the kind executes.
// Whether a token is used or expired is said only to a user of its account, after the login. The pages carry the login page's headers (02-architecture; no script, no style,
// nothing loaded), with `Cross-Origin-Opener-Policy: same-origin`. The token is only in the path:
// the routes are logged by name, never by path.

import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  CONFIRM_CLICK_DELAY_MS,
  CONFIRM_PATH,
  CONFIRM_RETURN_PATH,
  type ConfirmationEntry,
  type Confirmations,
  ContractError,
  type CursorKeys,
  confirmationLive,
  escapeHtml,
  type IdentityRequest,
  kernelCall,
  type Operation,
  PAGE_HEADERS,
  PAGE_ICON,
  type Principal,
  runOperation,
  type ServedTenant,
  type TenantId,
  tokenHash,
  type UserId,
} from "@fluxvita/saveslot-service";
import { requestUrl } from "../request-host.ts";
import type { ConfirmationKindHandler, KindCall, KindOutcome } from "./confirm-kinds.ts";
import { type ConfirmTexts, confirmTexts } from "./confirm-texts.ts";
import {
  type ConsentContext,
  cookiesOf,
  FORM_SECONDS,
  fieldsOf,
  headersOf,
  identityResponse,
  readForm,
  redirect,
} from "./consent.ts";
import { originGuard } from "./origin.ts";
import { PENDING_ITEM } from "./pending-item-kind.ts";
import { langOf, oauthTexts } from "./texts.ts";

/** A user of a tenant, as a caller with a user session's rights (`serverUserCaller`). */
export type UserCallerOf = (
  tenant: TenantId,
  user: UserId,
) => { use<T>(fn: (t: ServedTenant, principal: Principal) => Promise<T>): Promise<T> };

export interface ConfirmPageContext extends ConsentContext {
  /** The tokens; absent, the routes are not there. */
  readonly confirmations?: Confirmations;
  /** What the kinds read and execute run with the signed-in user's session. */
  readonly userCaller?: UserCallerOf;
  readonly cursors?: CursorKeys;
  readonly windows?: { readonly requestKey: number; readonly idempotencyKey: number };
  /** Tests only: the kinds, in place of this version's. */
  readonly kinds?: ReadonlyMap<string, ConfirmationKindHandler>;
}

/** The Decline button's value: it executes nothing. */
const DECLINE = "decline";

/** The page's headers: the login page's, with the opener policy; never cached. */
function send(res: ServerResponse, status: number, html: string): number {
  res.writeHead(status, {
    ...Object.fromEntries(PAGE_HEADERS),
    "content-type": "text/html; charset=utf-8",
    "cross-origin-opener-policy": "same-origin",
    "content-length": Buffer.byteLength(html),
  });
  res.end(html);
  return status;
}

function page(t: ConfirmTexts, body: string): string {
  return `<!doctype html>
<html lang="${t.htmlLang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${PAGE_ICON}<title>${escapeHtml(t.title)}</title></head>
<body><main><h1>${escapeHtml(t.title)}</h1>
${body}
</main></body></html>
`;
}

const say = (t: ConfirmTexts, res: ServerResponse, status: number, message: string) =>
  send(res, status, page(t, `<p role="alert">${escapeHtml(message)}</p>`));

/**
 * What a page's one-time form token is bound to: the sign-in, this token's record, and the choices
 * the page offered (`offered`, the values in its order), so that the form's list cannot be changed.
 */
const formBinding = (session: string, e: ConfirmationEntry, offered: string) =>
  `${session} confirm ${e.hash} ${offered}`;

/** The kinds this version has, by name. */
export const CONFIRMATION_KIND_HANDLERS: ReadonlyMap<string, ConfirmationKindHandler> = new Map([
  [PENDING_ITEM.kind, PENDING_ITEM],
]);

/**
 * Answers `/confirm/{token}` and `/oauth/confirm/{handle}`; undefined when the path is neither, or
 * the deployment has no confirmations. The status sent otherwise.
 */
export async function handleConfirm(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ConfirmPageContext,
  path: string,
): Promise<number | undefined> {
  const confirmations = ctx.confirmations;
  if (confirmations === undefined) return undefined;
  const isPage = path.startsWith(CONFIRM_PATH);
  const isReturn = path.startsWith(CONFIRM_RETURN_PATH);
  if (!isPage && !isReturn) return undefined;
  const t = confirmTexts(langOf(req.headers["accept-language"]));
  const allowed = isPage ? "GET, POST" : "GET";
  if (req.method !== "GET" && !(isPage && req.method === "POST")) {
    res.writeHead(405, { allow: allowed, "cache-control": "no-store" });
    res.end();
    return 405;
  }
  // The login page's `Origin` check, before anything is read or used.
  if (req.method === "POST") {
    const refused = originGuard(req, new URL(ctx.deps.external).origin);
    if (refused !== undefined) {
      res.writeHead(refused.status, refused.headers);
      res.end(refused.body);
      return refused.status;
    }
  }
  const rest = path.slice(isPage ? CONFIRM_PATH.length : CONFIRM_RETURN_PATH.length);
  const entry = isPage ? await confirmations.byToken(rest) : await confirmations.byReturn(rest);
  if (entry === undefined) return say(t, res, 404, t.gone);

  const now = ctx.now();
  const form = req.method === "POST" ? await readForm(req) : undefined;
  const url = requestUrl(req);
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
  if (who === undefined) {
    // Not signed in: to the same login as the authorization page, back by the handle only.
    if (req.method === "POST") return say(t, res, 403, t.form);
    // Whether it was used or has expired is said after the login, to its account's user only.
    const back = confirmations.returnOf(entry);
    if (back === undefined) return say(t, res, 410, t.expired);
    // A refused sign-in gets the same page as on the authorization page.
    return identityResponse(
      res,
      await ctx.identity.beginLogin(ident, `${CONFIRM_RETURN_PATH}${back}`),
      oauthTexts(langOf(req.headers["accept-language"])),
    );
  }
  // Another account's link: that, and nothing of it.
  if (who.user !== entry.account) return say(t, res, 403, t.otherAccount);
  if ((await ctx.identity.userState(who.user)) !== "active") return say(t, res, 403, t.user);
  const tenant = await ctx.deps.control.tenantOf(who.user);
  if (tenant === undefined || tenant.state !== "active" || tenant.id !== entry.tenant) {
    return say(t, res, 403, t.tenant);
  }
  if (!confirmationLive(entry, now)) return say(t, res, 410, stateOf(t, entry));
  if (isReturn) {
    const token = confirmations.tokenOf(entry);
    if (token === undefined) return say(t, res, 410, t.expired);
    return redirect(res, `${CONFIRM_PATH}${token}`);
  }

  const kind = (ctx.kinds ?? CONFIRMATION_KIND_HANDLERS).get(entry.kind);
  // A kind this version does not have: an error not handled, answered 500.
  if (kind === undefined) throw new Error("a confirmation of a kind this version does not have");
  if (kind.needsFreshLogin === true) {
    // TODO: a kind that needs a fresh login is to be confirmed only under a login that began after
    // its object was made, one login one object (05-surfaces «Confirmation page for the user in
    // person»). The identity provider does not say when a login began, so this cannot be checked
    // yet: such a kind is refused, never let through.
    return say(t, res, 403, t.freshLogin);
  }
  const userCaller = ctx.userCaller;
  const cursors = ctx.cursors;
  const windows = ctx.windows;
  if (userCaller === undefined || cursors === undefined || windows === undefined) {
    throw new Error("the confirmation page has no way to act as the user");
  }
  const caller = userCaller(entry.tenant, entry.account);
  const run = (operation: Operation, body: Readonly<Record<string, unknown>>) =>
    caller.use((served, principal) =>
      runOperation({
        tenant: served,
        cursors,
        operation,
        call: kernelCall({ principal, tenant: served, operation, body, now, windows, cursors }),
        warn: ctx.warn,
      }),
    );
  const nameOf = (principal: string) =>
    caller.use(async (served) => {
      const r = await served.store.read((tx) =>
        tx.query<{ name: string | null }>("SELECT name FROM principals WHERE id = $1", [principal]),
      );
      return r.rows[0]?.name ?? undefined;
    });
  const call = (e: ConfirmationEntry): KindCall => ({ entry: e, user: who, t, now, run, nameOf });

  /** The page for `e`, with a new form token; recorded as shown now. */
  const show = async (e: ConfirmationEntry, status: number, notice?: string): Promise<number> => {
    const view = await kind.show(call(e));
    const parts: string[] = [];
    if (notice !== undefined) parts.push(`<p role="alert">${escapeHtml(notice)}</p>`);
    parts.push(view.html);
    if (!view.open) return send(res, status === 200 ? 200 : status, page(t, parts.join("\n")));
    const token = confirmations.tokenOf(e);
    if (token === undefined || !(await confirmations.show(e, now))) {
      return say(t, res, 410, t.expired);
    }
    const formToken = randomBytes(32).toString("base64url");
    const offered = view.choices.map((c) => c.value).join(" ");
    await ctx.deps.store.putForm(
      tokenHash(formToken),
      formBinding(who.session, e, offered),
      new Date(Date.parse(now) + FORM_SECONDS * 1000).toISOString(),
    );
    parts.push(
      `<form method="post" action="${CONFIRM_PATH}${escapeHtml(token)}" autocomplete="off">`,
      `<input type="hidden" name="form_token" value="${escapeHtml(formToken)}">`,
      `<input type="hidden" name="offered" value="${escapeHtml(offered)}">`,
      `<p>${escapeHtml(t.signedInAs(who.name))}</p>`,
      ...view.choices.map(
        (c) =>
          `<p><button type="submit" name="choice" value="${escapeHtml(c.value)}">${escapeHtml(c.label)}</button></p>`,
      ),
      `<p><button type="submit" name="choice" value="${DECLINE}">${escapeHtml(t.decline)}</button></p>`,
      "</form>",
    );
    return send(res, status, page(t, parts.join("\n")));
  };

  if (req.method === "GET") return show(entry, 200);

  // POST. The click delay first: refused, the token not used, the page shown again.
  if (
    entry.shownAt === undefined ||
    Date.parse(now) - Date.parse(entry.shownAt) < CONFIRM_CLICK_DELAY_MS
  ) {
    return show(entry, 400, t.tooSoon);
  }
  const formTokens = form?.getAll("form_token");
  if (form === undefined || formTokens === undefined || formTokens.length !== 1) {
    return say(t, res, 403, t.form);
  }
  const offeredFields = form.getAll("offered");
  const offered = offeredFields.length === 1 ? (offeredFields[0] as string) : undefined;
  if (
    offered === undefined ||
    !(await ctx.deps.store.useForm(
      tokenHash(formTokens[0] as string),
      formBinding(who.session, entry, offered),
      now,
    ))
  ) {
    // Expired, sent already, of another sign-in or token, or its choices changed: nothing is done,
    // the page again.
    return show(entry, 400, t.formAgain);
  }
  const choices = form.getAll("choice");
  if (choices.length !== 1) return say(t, res, 400, t.form);
  const choice = choices[0] as string;
  // Only a choice the page offered, or Decline: a kind never executes what it did not show.
  if (choice !== DECLINE && !offered.split(" ").includes(choice)) return say(t, res, 400, t.form);
  // The token is used now, once, whatever follows (05-surfaces: "`POST` always consumes the
  // token").
  const used = await confirmations.use(entry, now);
  if (used === undefined) {
    const again = await confirmations.byToken(confirmations.tokenOf(entry) ?? "");
    if (again === undefined) return say(t, res, 410, t.expired);
    // Still live: the page was shown again meanwhile (another tab, a reload), which starts the
    // click delay again. The page again, with a new form, rather than sending the user back for a
    // new link.
    if (confirmationLive(again, now)) return show(again, 400, t.shownAgain);
    return say(t, res, 410, stateOf(t, again));
  }
  if (choice === DECLINE) return say(t, res, 200, t.declined);
  let outcome: KindOutcome;
  try {
    outcome = await kind.execute(call(used), choice);
  } catch (e) {
    if (e instanceof ContractError) return say(t, res, 409, t.failed(e.code));
    throw e;
  }
  if ("done" in outcome) {
    return send(res, 200, page(t, kind.result(call(used), choice, outcome.result)));
  }
  if ("refused" in outcome) return say(t, res, 409, t.failed(outcome.refused));
  if ("closed" in outcome) return send(res, 409, page(t, outcome.html));
  if (!kind.renewOnMismatch) return say(t, res, 409, t.item.mismatch);
  // The version no longer matches: a new token at the version now, the content shown again.
  const renewed = await confirmations.issueEntry(
    {
      tenant: used.tenant,
      account: used.account,
      kind: kind.kind,
      object: used.object,
      version: outcome.version,
      issuer: used.issuer,
    },
    now,
  );
  return show(renewed, 409, t.item.mismatch);
}

/** What the page says of a token that is not live. */
function stateOf(t: ConfirmTexts, e: ConfirmationEntry): string {
  return e.usedAt !== undefined ? t.used : t.expired;
}
