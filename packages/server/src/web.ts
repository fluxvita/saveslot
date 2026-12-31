// The web viewer's `/web` in server mode (13-web-viewer/02-sessions §2.2, §3, §5): its session
// endpoints, and what `/web/…` changes from `/v1/…` (./api.ts runs those as their `/v1` route).
// Local mode's differ (03-local-access §2, §3), at the end of this file.
//
// - The credential is the cookie `__Host-saveslot-web` only: a request with `Authorization`, or
//   with more than one cookie of that name, is refused (`unauthenticated`).
// - Every non-GET request's `Origin` is the viewer origin (`origin_mismatch` otherwise), and every
//   one but the redemption carries the session's CSRF token in `X-CSRF-Token` (`csrf_mismatch`):
//   an HMAC of the session token, never stored. A GET that carries it is checked the same way.
// - A 401 has no OAuth challenge; its body gives the login address, as `GET /web/session` does.
// - `POST /web/logout` voids this session and ends the login it came from, by the session's own
//   user and login (`endLoginById`), never by anything the request names.

import type { IncomingMessage, ServerResponse } from "node:http";
import {
  type AuthFailure,
  ContractError,
  csrfMatches,
  csrfOf,
  type DerivedKeys,
  type IdentityProvider,
  type LocalWebSessions,
  type Operation,
  type SetCookie,
  setCookieHeader,
  WEB_SESSION_KEPT_SECONDS,
  WEB_SESSION_MAX_SECONDS,
  WebCodeError,
  type WebSessionRow,
  type WebSessions,
} from "@fluxvita/saveslot-service";
import { header, readBody, send } from "./http-io.ts";

/** The session as the page is given it (02-sessions §5); /web is not in the operation contract. */
export interface WebSession {
  readonly user: { readonly id: string; readonly name: string };
  readonly mode: "local" | "server";
  readonly expires_at: string;
  readonly csrf?: string;
  readonly login?: string;
  readonly features: readonly string[];
  readonly help_url?: string;
  readonly home_url?: string;
  readonly confirms_in_browser?: false;
  readonly version: string;
}

/** The web session's cookie on the viewer origin (02-sessions §2.2). */
export const WEB_COOKIE = "__Host-saveslot-web";

/** The web viewer's `/web`, when it is turned on: server mode's, or local mode's. */
export type WebApi = ServerWebApi | LocalWebApi;

/** Server mode's `/web`: a cookie and a CSRF token, on the viewer origin. */
export interface ServerWebApi {
  readonly mode?: "server";
  /** The viewer origin, as a browser writes it in `Origin`. */
  readonly origin: string;
  /** The login entry a 401 and the session name (`<service origin>/oauth/web`). */
  readonly login: string;
  readonly sessions: Pick<WebSessions, "redeem" | "renew" | "forget">;
  readonly identity: Pick<IdentityProvider, "inLogin" | "endLoginById">;
  /** The key for the CSRF token, derived from the handle key (`WEB_CSRF_PURPOSE`). */
  readonly csrf: DerivedKeys;
  /** Tests only: the operations a web session may call, in place of `WEB_OPERATIONS`. */
  readonly operations?: ReadonlySet<Operation>;
  /** `SAVESLOT_WEB_HELP_URL`, when given. */
  readonly helpUrl?: string;
  readonly homeUrl?: string;
  /** This saveslot's version, as `/ready` gives it: the page's layout editor reads it. */
  readonly version: string;
}

/** The session cookie's value, and whether the request sent more than one of the name. */
export function webCookie(req: IncomingMessage): {
  readonly token?: string;
  readonly many: boolean;
} {
  let token: string | undefined;
  let n = 0;
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i <= 0 || part.slice(0, i).trim() !== WEB_COOKIE) continue;
    n++;
    token ??= part.slice(i + 1).trim();
  }
  return { ...(token !== undefined && token !== "" ? { token } : {}), many: n > 1 };
}

/** A `/web`-only error (02-sessions §5): `{"error": {code, message, reason?}}`. */
export function sendWebError(
  req: IncomingMessage,
  res: ServerResponse,
  status: number,
  code: string,
  message: string,
  reason?: string,
): number {
  send(req, res, status, { error: { code, message, ...(reason !== undefined ? { reason } : {}) } });
  return status;
}

/** The 401 of `/web`: no OAuth challenge, the login address in the body (02-sessions §3, §5). */
export function sendWebUnauthenticated(
  req: IncomingMessage,
  res: ServerResponse,
  failure: AuthFailure,
  web: Pick<ServerWebApi, "login"> | undefined,
): number {
  send(req, res, 401, {
    error: { code: failure.code, message: "there is no web session", reason: failure.reason },
    // Local mode has no login: `saveslot open` gives a new code (02-sessions §5).
    ...(web !== undefined ? { login: web.login } : {}),
  });
  return 401;
}

/** Whether a non-GET request comes from the viewer origin (both modes, 02-sessions §5). */
export function fromViewer(req: IncomingMessage, web: Pick<ServerWebApi, "origin">): boolean {
  return header(req, "origin") === web.origin;
}

/** Whether the request's `X-CSRF-Token` is the session `token`'s. */
export function csrfGood(
  req: IncomingMessage,
  web: Pick<ServerWebApi, "csrf">,
  token: string,
): boolean {
  return csrfMatches(web.csrf, token, header(req, "x-csrf-token"));
}

/** The session as the page is given it (02-sessions §5 `WebSession`). */
export function webSessionOut(
  web: Pick<ServerWebApi, "csrf" | "login" | "helpUrl" | "homeUrl" | "version">,
  token: string,
  s: WebSessionRow,
): WebSession {
  return {
    user: { id: s.user, name: s.name },
    mode: "server",
    expires_at: s.expiresAt,
    csrf: csrfOf(web.csrf, token),
    login: web.login,
    features: [],
    ...(web.helpUrl !== undefined ? { help_url: web.helpUrl } : {}),
    ...(web.homeUrl !== undefined ? { home_url: web.homeUrl } : {}),
    ...(s.noAuthTime ? { confirms_in_browser: false } : {}),
    version: web.version,
  };
}

/**
 * The cookie outlasts the session however often it is renewed, and for as long as the service tells
 * an expired one from none: it is set once, and says nothing of whether the session is good.
 */
const COOKIE_SECONDS = WEB_SESSION_MAX_SECONDS + WEB_SESSION_KEPT_SECONDS;

const sessionCookie = (value: string, maxAgeSeconds: number): SetCookie => ({
  name: WEB_COOKIE,
  value,
  maxAgeSeconds,
  path: "/",
  secure: true,
  sameSite: "Strict",
});

/**
 * `POST /web/session` (02-sessions §2.1 step 3): the code and its verifier redeemed once. The new
 * session's cookie replaces any the browser had, whose session is voided. Its `Origin` is checked
 * by the caller; it has no CSRF token, its safety resting on the verifier.
 */
export async function redeemWebSession(
  req: IncomingMessage,
  res: ServerResponse,
  web: ServerWebApi,
  now: string,
): Promise<number> {
  const body = await readBody(req);
  const code = body["code"];
  const verifier = body["code_verifier"];
  if (typeof code !== "string" || typeof verifier !== "string") {
    return sendWebError(req, res, 400, "code_invalid", "a code and its verifier", "unknown");
  }
  let r: Awaited<ReturnType<WebSessions["redeem"]>>;
  try {
    // The session the browser had, voided as the new one is written (02-sessions §2.2).
    const old = webCookie(req).token;
    r = await web.sessions.redeem(web.identity, {
      code,
      verifier,
      now,
      ...(old !== undefined ? { replaces: old } : {}),
    });
  } catch (e) {
    if (!(e instanceof WebCodeError)) throw e;
    return sendWebError(req, res, 400, e.code, "the code gives no session", e.reason);
  }
  send(
    req,
    res,
    200,
    { session: webSessionOut(web, r.token, r.session) },
    { "set-cookie": [setCookieHeader(sessionCookie(r.token, COOKIE_SECONDS))] },
  );
  return 200;
}

/** `GET /web/session`: the session of the cookie, its CSRF token recomputed. */
export function currentWebSession(
  req: IncomingMessage,
  res: ServerResponse,
  web: ServerWebApi,
  token: string,
  s: WebSessionRow,
): number {
  send(req, res, 200, webSessionOut(web, token, s));
  return 200;
}

/**
 * `POST /web/logout` (02-sessions §2.3): ends the login the session came from, by the session's own
 * user and login, which voids this session with it, and clears the cookie.
 */
export async function webLogout(
  req: IncomingMessage,
  res: ServerResponse,
  web: ServerWebApi,
  s: WebSessionRow,
  now: string,
): Promise<number> {
  await web.identity.endLoginById(s.user, s.login, now);
  return signedOut(res);
}

/** The same, of a session that has expired, its login long gone: the session alone. */
export async function webLogoutExpired(
  res: ServerResponse,
  web: ServerWebApi,
  token: string,
  now: string,
): Promise<number> {
  await web.sessions.forget(token, now);
  return signedOut(res);
}

function signedOut(res: ServerResponse): number {
  res.writeHead(204, {
    "cache-control": "no-store",
    "set-cookie": [setCookieHeader(sessionCookie("", 0))],
  });
  res.end();
  return 204;
}

/**
 * Local mode's `/web` (13-web-viewer/03-local-access §1–§3), on the viewer's loopback listener only:
 * a short-lived token in `X-Web-Session`, no cookie, no CSRF token; a non-GET request's `Origin`
 * one of the listener's own three.
 */
export interface LocalWebApi {
  readonly mode: "local";
  /** The listener's origins (`http://127.0.0.1:<port>`, `http://[::1]:<port>`, `http://localhost:<port>`). */
  readonly origins: readonly string[];
  readonly sessions: Pick<LocalWebSessions, "redeem" | "void">;
  /**
   * Whether an import holds the tenant now: a redemption whose body arrives meanwhile is
   * `unavailable` (`importing`), its code not consumed.
   */
  readonly importing: () => boolean;
  /**
   * The user, and the name the viewer shows for it (§3): read at a redemption, before its code is
   * consumed; `unavailable` (`importing`) while the tenant is closed.
   */
  readonly user: () => { readonly id: string; readonly name: string };
  /** A redemption for the service log: when, and how it ended, never the code (§2). */
  readonly redeemed: (result: "ok" | "code_invalid" | "code_used") => void;
  /** Tests only: the operations a web session may call, in place of `WEB_OPERATIONS`. */
  readonly operations?: ReadonlySet<Operation>;
  /** `SAVESLOT_WEB_HELP_URL`, when given. */
  readonly helpUrl?: string;
  readonly homeUrl?: string;
  /** This saveslot's version, as `/ready` gives it: the page's layout editor reads it. */
  readonly version: string;
}

/** The request header of local mode's short-lived token (03-local-access §2 step 3). */
export const WEB_TOKEN_HEADER = "x-web-session";

/** Whether a non-GET request comes from the loopback listener's own origin. */
export function fromLocalViewer(req: IncomingMessage, web: Pick<LocalWebApi, "origins">): boolean {
  const origin = header(req, "origin");
  return origin !== undefined && web.origins.includes(origin);
}

/** The session as the page is given it locally: no CSRF token. */
export function localWebSessionOut(
  web: Pick<LocalWebApi, "helpUrl" | "homeUrl" | "version">,
  s: WebSessionRow,
): WebSession {
  return {
    user: { id: s.user, name: s.name },
    mode: "local",
    expires_at: s.expiresAt,
    features: [],
    ...(web.helpUrl !== undefined ? { help_url: web.helpUrl } : {}),
    ...(web.homeUrl !== undefined ? { home_url: web.homeUrl } : {}),
    version: web.version,
  };
}

/**
 * Local `POST /web/session` (03-local-access §2 step 2): the one-time code redeemed once for a
 * short-lived token, given in the body; `name` the name the viewer shows for the user.
 */
export async function redeemLocalWebSession(
  req: IncomingMessage,
  res: ServerResponse,
  web: LocalWebApi,
  now: string,
): Promise<number> {
  const code = (await readBody(req))["code"];
  if (typeof code !== "string") {
    web.redeemed("code_invalid");
    return sendWebError(req, res, 400, "code_invalid", "a code", "unknown");
  }
  // Checked again once the body is in, before the code is consumed: an import that began while it
  // came answers `unavailable`, and the code stays good for after.
  if (web.importing()) {
    throw new ContractError("unavailable", "the tenant is being imported into", {
      reason: "importing",
    });
  }
  const user = web.user();
  let r: ReturnType<LocalWebSessions["redeem"]>;
  try {
    r = web.sessions.redeem(code, now);
  } catch (e) {
    if (!(e instanceof WebCodeError)) throw e;
    web.redeemed(e.code === "code_used" ? "code_used" : "code_invalid");
    return sendWebError(req, res, 400, e.code, "the code gives no session", e.reason);
  }
  const session: WebSessionRow = {
    user: user.id as WebSessionRow["user"],
    login: "local",
    sid: undefined,
    name: user.name,
    establishedAt: now,
    expiresAt: r.expiresAt,
  };
  send(req, res, 200, { session: localWebSessionOut(web, session), token: r.token });
  web.redeemed("ok");
  return 200;
}
