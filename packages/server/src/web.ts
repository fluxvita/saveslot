// The web viewer's `/web` in server mode (13-web-viewer/02-sessions §2.2, §3, §5): its session
// endpoints, and what `/web/…` changes from `/v1/…` (./api.ts runs those as their `/v1` route).
//
// - The credential is the cookie `__Host-saveslot-web` only: a request with `Authorization`, or
//   with more than one cookie of that name, is refused (`unauthenticated`).
// - Every non-GET request's `Origin` is the viewer origin (`origin_mismatch` otherwise), and every
//   one but the redemption carries the session's CSRF token in `X-CSRF-Token` (`csrf_mismatch`):
//   an HMAC of the session token, never stored.
// - A 401 has no OAuth challenge; its body gives the login address, as `GET /web/session` does.
// - `POST /web/logout` voids this session and ends the login it came from, by the session's own
//   user and login (`endLoginById`), never by anything the request names.

import type { IncomingMessage, ServerResponse } from "node:http";
import {
  type AuthFailure,
  csrfMatches,
  csrfOf,
  type DerivedKeys,
  type IdentityProvider,
  type Operation,
  type SetCookie,
  setCookieHeader,
  WEB_SESSION_SECONDS,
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
  readonly features: readonly string[];
  readonly help_url?: string;
}

/** The web session's cookie on the viewer origin (02-sessions §2.2). */
export const WEB_COOKIE = "__Host-saveslot-web";

/** The web viewer's `/web`, when it is turned on. */
export interface WebApi {
  /** The viewer origin, as a browser writes it in `Origin`. */
  readonly origin: string;
  /** The login entry a 401 names (`<service origin>/oauth/web`). */
  readonly login: string;
  readonly sessions: Pick<WebSessions, "redeem">;
  readonly identity: Pick<IdentityProvider, "inLogin" | "endLoginById">;
  /** The key for the CSRF token, derived from the handle key (`WEB_CSRF_PURPOSE`). */
  readonly csrf: DerivedKeys;
  /** Tests only: the operations a web session may call, in place of `WEB_OPERATIONS`. */
  readonly operations?: ReadonlySet<Operation>;
  /** `SAVESLOT_WEB_HELP_URL`, when given. */
  readonly helpUrl?: string;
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
  web: Pick<WebApi, "login">,
): number {
  send(req, res, 401, {
    error: { code: failure.code, message: "there is no web session", reason: failure.reason },
    login: web.login,
  });
  return 401;
}

/** Whether a non-GET request comes from the viewer origin (both modes, 02-sessions §5). */
export function fromViewer(req: IncomingMessage, web: Pick<WebApi, "origin">): boolean {
  return header(req, "origin") === web.origin;
}

/** Whether the request's `X-CSRF-Token` is the session `token`'s. */
export function csrfGood(req: IncomingMessage, web: Pick<WebApi, "csrf">, token: string): boolean {
  return csrfMatches(web.csrf, token, header(req, "x-csrf-token"));
}

/** The session as the page is given it (02-sessions §5 `WebSession`). */
export function webSessionOut(
  web: Pick<WebApi, "csrf" | "helpUrl">,
  token: string,
  s: WebSessionRow,
): WebSession {
  return {
    user: { id: s.user, name: s.name },
    mode: "server",
    expires_at: s.expiresAt,
    csrf: csrfOf(web.csrf, token),
    features: [],
    ...(web.helpUrl !== undefined ? { help_url: web.helpUrl } : {}),
  };
}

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
  web: WebApi,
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
    { "set-cookie": [setCookieHeader(sessionCookie(r.token, WEB_SESSION_SECONDS))] },
  );
  return 200;
}

/** `GET /web/session`: the session of the cookie, its CSRF token recomputed. */
export function currentWebSession(
  req: IncomingMessage,
  res: ServerResponse,
  web: WebApi,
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
  web: WebApi,
  s: WebSessionRow,
  now: string,
): Promise<number> {
  await web.identity.endLoginById(s.user, s.login, now);
  res.writeHead(204, {
    "cache-control": "no-store",
    "set-cookie": [setCookieHeader(sessionCookie("", 0))],
  });
  res.end();
  return 204;
}
