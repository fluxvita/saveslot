// The web viewer's login entry on the service origin, `GET /oauth/web?code_challenge=…`
// (13-web-viewer/02-sessions §2.1 step 2): as the authorization page, it sends a browser that is not
// signed in to the identity provider's login, with this request as the way back; signed in, it
// issues a one-time code bound to the login and to `code_challenge`, and sends the whole page back
// to the viewer origin with the code in the fragment. A login with less than a code's lifetime left
// signs in again first; a disabled account, or a user with no active tenant, gets the login page's
// error page and no code.

import type { IncomingMessage, ServerResponse } from "node:http";
import {
  type IdentityRequest,
  safeReturnTo,
  UserSessionError,
  WEB_CODE_SECONDS,
  type WebSessions,
} from "@fluxvita/saveslot-service";
import { requestUrl } from "../request-host.ts";
import {
  type ConsentContext,
  cookiesOf,
  errorPage,
  fieldsOf,
  headersOf,
  identityResponse,
  redirect,
} from "./consent.ts";
import { langOf, oauthTexts } from "./texts.ts";

/** The path of the web viewer's login entry. */
export const WEB_LOGIN_PATH = "/oauth/web";

/** A `code_challenge`: S256 of a verifier, 43 base64url characters (RFC 7636 §4.2). */
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/;

/** The web viewer, as its login entry needs it. */
export interface WebLoginDeps {
  /** The viewer origin, as a browser writes it in `Origin`: where the code is sent. */
  readonly origin: string;
  readonly sessions: Pick<WebSessions, "issueCode">;
}

export async function handleWebLogin(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ConsentContext & { readonly web: WebLoginDeps },
): Promise<number> {
  const t = oauthTexts(langOf(req.headers["accept-language"]));
  if (req.method !== "GET") {
    res.writeHead(405, { allow: "GET", "cache-control": "no-store" });
    res.end();
    return 405;
  }
  const url = requestUrl(req);
  const challenge = url.searchParams.get("code_challenge");
  if (challenge === null || !CHALLENGE.test(challenge) || url.searchParams.size !== 1) {
    return errorPage(res, t, 400, t.errors.webRequest);
  }
  const returnTo = safeReturnTo(`${WEB_LOGIN_PATH}?code_challenge=${challenge}`);
  if (returnTo === undefined) return errorPage(res, t, 400, t.errors.tooLong);
  const now = ctx.now();
  const ident: IdentityRequest = {
    method: req.method,
    path: url.pathname,
    query: fieldsOf(url.searchParams),
    headers: headersOf(req),
    cookies: cookiesOf(req.headers.cookie),
    remote: ctx.remote(req),
  };
  const who = await ctx.identity.currentUser(ident);
  const signedIn =
    who !== undefined && Date.parse(who.expiresAt) - Date.parse(now) >= WEB_CODE_SECONDS * 1000;
  if (who === undefined || !signedIn) {
    return identityResponse(res, await ctx.identity.beginLogin(ident, returnTo), t);
  }
  if ((await ctx.identity.userState(who.user)) !== "active") {
    return errorPage(res, t, 403, t.errors.user);
  }
  const tenant = await ctx.deps.control.tenantOf(who.user);
  if (tenant === undefined || tenant.state !== "active") {
    return errorPage(res, t, 403, t.errors.tenant);
  }
  let code: string;
  try {
    code = await ctx.web.sessions.issueCode(ctx.identity, {
      user: who.user,
      login: who.session,
      challenge,
      now,
    });
  } catch (e) {
    // The login ended between reading it and issuing: signed in again first.
    if (!(e instanceof UserSessionError)) throw e;
    if (e.code === "account_inactive") return errorPage(res, t, 403, t.errors.user);
    return identityResponse(res, await ctx.identity.beginLogin(ident, returnTo), t);
  }
  // The whole page goes back; the code only in the fragment, never sent to a server or a referrer.
  return redirect(res, `${ctx.web.origin}/#code=${encodeURIComponent(code)}`);
}
