// The identity provider (docs/zh-CN/spec/02-architecture.md §12 «Identity provider»): who a person in a
// browser is, for the server mode's pages that need one (the OAuth authorization page, the device
// code page). Those pages depend on this interface only. The self-hosted server's built-in local
// accounts are one implementation (local-identity.ts); the hosted service's external login is
// another. Which tenant a user owns stays the control plane's (`tenantOf`); a user's tenant is
// created by the implementation that first knows the user (`addLocalUser`, the external login's
// first identity claim).
//
// A request's headers, cookies, query and form are maps, never plain objects: a name such as
// `__proto__` is a name like any other. Each name has one value: whoever builds an
// `IdentityRequest` keeps the first value of a name that comes more than once, so that a provider
// never meets a repeated name. A caller that needs every value (an OAuth request's repeated
// parameters) parses the raw query or body itself.

import { isIPv4, isIPv6 } from "node:net";
import type { Tx } from "@fluxvita/saveslot-kernel";
import type { UserId } from "./control-plane.ts";
import { isInstant } from "./server-control-plane.ts";
import { newToken, tokenHash } from "./tokens.ts";

/** Names to values, one a name (the first, when a name came more than once); header names in lower case. */
export type Fields = ReadonlyMap<string, string>;

export interface IdentityRequest {
  readonly method: string;
  /** The path of this service, without host or query. */
  readonly path: string;
  readonly query: Fields;
  readonly headers: Fields;
  readonly cookies: Fields;
  /** Where the request came from, as the service layer works it out; counts failed logins only. */
  readonly remote: string;
  /** An `application/x-www-form-urlencoded` body, parsed. */
  readonly form?: Fields;
  /** The names `form` had more than once (it keeps the first value of each). */
  readonly formRepeated?: ReadonlySet<string>;
}

/** A cookie to set: always `HttpOnly`; written by `setCookieHeader` only. */
export interface SetCookie {
  readonly name: string;
  readonly value: string;
  /** 0 clears it. */
  readonly maxAgeSeconds: number;
  readonly path: string;
  readonly secure: boolean;
  /** `Lax` when not given. */
  readonly sameSite?: "Lax" | "Strict";
}

/** A cookie's name: a token of RFC 6265, no separators. */
const COOKIE_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
/** A cookie's value: no space, quote, comma, semicolon, backslash or control character. */
const COOKIE_VALUE = /^[!#-+\--:<-[\]-~]*$/;

/**
 * The one way a `Set-Cookie` header's value is written. A `__Host-` cookie must be secure with path
 * `/`; a name or value a cookie cannot carry, or a path with `;` or a control character, is refused
 * rather than written.
 */
export function setCookieHeader(c: SetCookie): string {
  if (!COOKIE_NAME.test(c.name)) throw new Error("not a name a cookie can have");
  if (!COOKIE_VALUE.test(c.value)) throw new Error("not a value a cookie can carry");
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it refuses.
  if (!c.path.startsWith("/") || /[;\u0000-\u001f\u007f]/.test(c.path)) {
    throw new Error("not a path a cookie can have");
  }
  if (!Number.isSafeInteger(c.maxAgeSeconds) || c.maxAgeSeconds < 0) {
    throw new Error("a cookie's age is a whole number of seconds, 0 or more");
  }
  if (c.name.startsWith("__Host-") && !(c.secure && c.path === "/")) {
    throw new Error("a __Host- cookie is secure, with path /");
  }
  return [
    `${c.name}=${c.value}`,
    `Path=${c.path}`,
    `Max-Age=${c.maxAgeSeconds}`,
    "HttpOnly",
    `SameSite=${c.sameSite ?? "Lax"}`,
    ...(c.secure ? ["Secure"] : []),
  ].join("; ");
}

export type IdentityResponse =
  | {
      readonly kind: "redirect";
      readonly location: string;
      readonly headers?: readonly (readonly [string, string])[];
      readonly cookies?: readonly SetCookie[];
    }
  | {
      readonly kind: "page";
      readonly status: number;
      readonly html: string;
      readonly headers?: readonly (readonly [string, string])[];
      readonly cookies?: readonly SetCookie[];
    }
  | {
      /** A status, its headers and a JSON body when there is one, else none (the sign-out's). */
      readonly kind: "status";
      readonly status: number;
      readonly headers?: readonly (readonly [string, string])[];
      readonly json?: unknown;
    };

/**
 * A login as `inLogin` read it from its row, locked: its platform session ID (external login only,
 * always there) and the name to show for it (the local account's name, or the display name the
 * external login gave, its account ID when it gave none), as `currentUser` gives them.
 */
export interface LoginLocked {
  readonly sid?: string;
  readonly name: string;
  /** The verified email address the external login gave, when the deployment trusts it. */
  readonly email?: string;
  /** Whether the external login said when the person signed in interactively. */
  readonly hasAuthTime?: boolean;
}

/** The person a browser's request is from. */
export interface CurrentUser {
  readonly user: UserId;
  /**
   * This login's ID: stable while it lasts, opaque, not the cookie (a consent form's token is bound
   * to it).
   */
  readonly session: string;
  /** What the person is called, to show ("signed in as …"); escaped wherever it is written. */
  readonly name: string;
  /** When this login expires, an instant in `toISOString` form. */
  readonly expiresAt: string;
  /**
   * This login's platform session (external login only: its assertion's `sid`). Codes and device
   * codes record it, and the grants made from them, so that a sign-out finds them (02-architecture
   * §5 `oauth_grants`).
   */
  readonly sid?: string;
  /**
   * When this login was established, by the control database's clock; none for a login from before
   * its row recorded it.
   */
  readonly createdAt?: string;
  /**
   * When the person finished signing in: the local accounts' is `createdAt`; the external login's
   * is its assertion's `auth_time`, by the platform's clock, none when the assertion had none.
   */
  readonly authenticatedAt?: string;
}

/** Options for starting a browser login through an identity provider. */
export interface BeginLoginOptions {
  /** OAuth client of the authorization request that started this login, when one did. */
  readonly client?: string;
  /** Ask for the person to sign in again rather than reuse the login or platform session there is. */
  readonly promptLogin?: boolean;
  /** Validated `login_hint` from the authorization request (external login only). */
  readonly loginHint?: string;
}

/** The longest `login_hint` shown on a page or forwarded to an external login address. */
export const LOGIN_HINT_MAX = 128;

/**
 * Characters a `login_hint` may not hold: controls, line and paragraph separators, and every format
 * character (`Cf`: bidirectional controls, zero-width characters, the soft hyphen, tags), which
 * would let the hint read as another account's name while not being it.
 */
const LOGIN_HINT_REFUSED = /[\p{Cc}\p{Cf}\u2028\u2029]/u;
/** More combining marks in a row than any script's writing stacks on one letter. */
const LOGIN_HINT_MARK_RUN = /\p{M}{4,}/u;

/**
 * `raw` trimmed when it is safe to show on a page or forward to an external login address, else
 * undefined: non-empty, at most `LOGIN_HINT_MAX` code points, holding no character of
 * `LOGIN_HINT_REFUSED` and no run of four combining marks or more.
 */
export function validLoginHint(raw: string | undefined): string | undefined {
  const hint = raw?.trim();
  if (hint === undefined || hint === "" || [...hint].length > LOGIN_HINT_MAX) return undefined;
  if (LOGIN_HINT_REFUSED.test(hint) || LOGIN_HINT_MARK_RUN.test(hint)) return undefined;
  return hint;
}

export interface IdentityProvider {
  /** The person this browser's request is from, by the provider's own login state. */
  currentUser(req: IdentityRequest): Promise<CurrentUser | undefined>;
  /**
   * Sends a browser with no person to sign in, coming back to `returnTo` (a path of this service,
   * checked by `safeReturnTo`). `client` is the OAuth client of the authorization request that
   * started it, when one did; the external login keeps it for the platform (02-architecture §12
   * «The client that started a login»), the local accounts do not read it. `promptLogin` asks
   * for the person to sign in again: the external login passes it to the platform, and the local
   * accounts' login page shows its form to a browser already signed in and makes a new login, the
   * earlier one not ended. `loginHint` asks the platform to preselect an account; the local
   * accounts ignore it.
   */
  beginLogin(
    req: IdentityRequest,
    returnTo: string,
    o?: BeginLoginOptions,
  ): Promise<IdentityResponse>;
  /**
   * Ends this browser's login, as its sign-out does (02-architecture «Signing out»): the login deleted
   * and what it issued voided, in one transaction; nothing when the browser has none. Gives the
   * cookies that clear it from the browser. The authorization page's "use another account" calls
   * it before sending the browser to sign in again (05-surfaces §15).
   */
  endLogin(req: IdentityRequest): Promise<readonly SetCookie[]>;
  /**
   * Ends the login `login` of `user` by its ID, as `endLogin` ends a browser's (02-architecture
   * «Signing out»): in one transaction, the account's row locked («Lock order»), the login deleted
   * when it is still there, the authorization server's voiding by (user, login), which deletes the
   * login's web sessions too. For the web viewer's sign-out (13-web-viewer/02-sessions §2.3), whose
   * request comes from the viewer origin and carries no login cookie: the caller gives the user and
   * the login from the web session's own row, never from the request.
   */
  endLoginById(user: UserId, login: string, now: string): Promise<void>;
  /**
   * The paths the provider answers. The server reads a request's form body only for these (a body
   * can be read once: another route's, such as the token endpoint's, is left alone) and calls
   * `handle` only with them.
   */
  readonly paths: ReadonlySet<string>;
  /**
   * Answers a request to one of `paths`; undefined for a path that is not its, as a fallback (the
   * server sends it no other).
   */
  handle(req: IdentityRequest): Promise<IdentityResponse | undefined>;
  /** The account's state: disabled refuses every credential of its tenant; unknown is refused too. */
  userState(user: UserId): Promise<"active" | "disabled" | "unknown">;
  /**
   * An identity assertion for a session (the hosted console's), verified: its user, a session ID,
   * and the assertion's platform session (`sid`) and issue time (`iat`, seconds since the epoch, by
   * the platform's clock), which a session issued from it is checked against, and when it has one
   * its `auth_time`, on the same clock; undefined when it does not verify. Only the external login has it.
   */
  acceptAssertion?(
    assertion: string,
    /**
     * Where the request came from. A user first seen this way gets a tenant, counted by the
     * assertion's `source_address` when it has one (the browser's, signed by the platform), else
     * by this.
     */
    remote: string,
  ): Promise<
    { user: UserId; session: string; sid: string; iat: number; authTime?: number } | undefined
  >;
  /**
   * Issues a user session for `user`: its token, shown this once; the control plane keeps only its
   * hash. `grant` names the authorization it came from, when it came from one. In one transaction of
   * the control database, the account's row is locked, then the login's, then the grant's, all
   * shared, the order every path that changes them keeps (a password change, a disable, a
   * sign-out); a grant voided is `login_ended`. Nothing is issued, from any
   * source, for an account that exists but is not active (`account_inactive`: not now, it may be
   * enabled again; the account's row is checked first); nor for an account the provider does not
   * know, from a login that has ended or expired, or for a refresh of a session granted before the
   * account's sessions were last ended (by a password change; all `login_ended`: for good); nor for
   * a user whose account is active but who has no active tenant (`unknown_user`,
   * `tenant_not_active`). The writing itself is `writeUserSession`'s.
   */
  issueUserSession(
    user: UserId,
    o: {
      /**
       * What it is issued from: a login (`currentUser`'s `session`), an assertion
       * `acceptAssertion` has just taken, with its `sid` and `iat` (only a provider that has it
       * takes this; it refuses one its platform has signed out since), or a refresh of
       * a session whose grant was made at `grantedAt` (an instant in `toISOString` form), which has
       * no login left to lock.
       */
      readonly from:
        | { readonly login: string }
        | { readonly assertion: { readonly sid: string; readonly iat: number } }
        | { readonly refresh: { readonly grantedAt: string } };
      readonly grant?: string;
      /** When the session expires, and the time now: instants as `toISOString` writes them. */
      readonly expiresAt: string;
      readonly now: string;
    },
  ): Promise<string>;
  /**
   * Runs `fn` in one transaction of the control database once the account's row and then the
   * login's are locked, shared, as `issueUserSession` locks them (02-architecture «Lock order»):
   * the viewer's redemption of a one-time code (13-web-viewer/02-sessions §2.1 step 3). An account
   * that exists but is not active is `account_inactive`; one the provider does not know, or a login
   * that has ended or expired, `login_ended` (`UserSessionError`). `fn` is given the login's
   * platform session ID (`sid`, external login only, always there), read from the row locked: a web
   * session records it, so that the platform's sign-out by `sid` reaches it.
   */
  inLogin<T>(
    user: UserId,
    login: string,
    now: string,
    fn: (tx: Tx, login: LoginLocked) => Promise<T>,
  ): Promise<T>;
}

/** Why a user session was not issued. */
export type UserSessionErrorCode =
  | "account_inactive"
  | "login_ended"
  | "tenant_not_active"
  | "unknown_user";

export class UserSessionError extends Error {
  override readonly name = "UserSessionError";
  readonly code: UserSessionErrorCode;
  constructor(code: UserSessionErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

/**
 * A user session written for `user` in the transaction given, which has taken the provider's locks:
 * its token. Its grant, when it has one, is locked last, shared, and must not be voided (else
 * `login_ended`): a voiding that commits first is seen here, and one that comes later waits for this
 * transaction and then deletes the session (02-architecture «The authorization is checked when a credential is written»). The user's tenant must
 * be active (else `unknown_user`, `tenant_not_active`); the session is a row of the control plane's
 * `credentials`, in the same database.
 */
export async function writeUserSession(
  tx: Tx,
  user: UserId,
  o: { readonly grant?: string; readonly expiresAt: string },
): Promise<string> {
  if (!isInstant(o.expiresAt)) {
    throw new Error("a session's expiry is an instant as toISOString writes it");
  }
  if (o.grant !== undefined) {
    const g = await tx.query(
      "SELECT 1 FROM oauth_grants WHERE id = $1 AND voided_at IS NULL FOR SHARE",
      [o.grant],
    );
    if (g.rows.length === 0) throw new UserSessionError("login_ended", "the grant is void");
  }
  const t = await tx.query<{ id: string; state: string; deletion_prior: string | null }>(
    "SELECT id, state, deletion_prior FROM tenants WHERE owner = $1",
    [user],
  );
  const tenant = t.rows[0];
  if (tenant === undefined) throw new UserSessionError("unknown_user", "the user has no tenant");
  // Frozen by a whole tenant's deletion: as a disabled account (02-architecture §12 «Identity provider»).
  if (tenant.state === "deleting" || tenant.state === "purging") {
    throw new UserSessionError("account_inactive", "the account's tenant is being deleted");
  }
  // One more line of defence: authentication refuses such a session anyway. A deletion waiting to
  // be confirmed leaves the tenant as it was before it.
  const state = tenant.state === "unconfirmed" ? tenant.deletion_prior : tenant.state;
  if (state !== "active") {
    throw new UserSessionError("tenant_not_active", "the user's tenant is not active yet");
  }
  const token = newToken("session");
  await tx.query(
    `INSERT INTO credentials (hash, kind, principal, tenant, expires_at, grant_id)
       VALUES ($1, 'session', $2, $3, $4, $5)`,
    [tokenHash(token), user, tenant.id, o.expiresAt, o.grant ?? null],
  );
  return token;
}

/** Where a login may send the browser back to: no longer, and never cut short. */
export const RETURN_TO_MAX = 4096;

/**
 * `v` when it is a path a login may return to, else undefined: one leading `/` (not `//` or `/\`),
 * no scheme, no backslash, printable ASCII only (so it goes into a `Location` header as it is),
 * under `/oauth/`, at most `RETURN_TO_MAX` long. Its path has no `.` or `..` segment and no `%2e`,
 * `%2f`, `%5c` or `%25` in any case (so no decoding, however often repeated, makes one), and
 * resolved against this service it is still under `/oauth/`: a return cannot climb out of it.
 */
export function safeReturnTo(v: string | undefined): string | undefined {
  if (v === undefined || v.length > RETURN_TO_MAX) return undefined;
  if (!v.startsWith("/oauth/")) return undefined;
  if (v.includes("\\")) return undefined;
  if (/[^\x21-\x7e]/.test(v)) return undefined;
  const path = v.split(/[?#]/, 1)[0] as string;
  if (path.split("/").some((seg) => seg === "." || seg === "..")) return undefined;
  if (/%(2e|2f|5c|25)/i.test(path)) return undefined;
  const base = "http://return.invalid";
  const resolved = new URL(v, base);
  if (resolved.origin !== base || !resolved.pathname.startsWith("/oauth/")) return undefined;
  return v;
}

/** An IPv6 address's eight groups, written out; undefined for what is not one. */
function ipv6Groups(v: string): number[] | undefined {
  if (!isIPv6(v)) return undefined;
  let s = v.split("%")[0] as string;
  // A trailing IPv4 part is the last two groups.
  const v4 = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (v4 !== null) {
    const [a, b, c, d] = (v4[2] as string).split(".").map(Number) as [
      number,
      number,
      number,
      number,
    ];
    s = `${v4[1]}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head, tail] = s.includes("::") ? (s.split("::") as [string, string]) : [s, undefined];
  const h = head === "" ? [] : head.split(":");
  const t = tail === undefined || tail === "" ? [] : tail.split(":");
  const groups = [...h, ...Array<string>(8 - h.length - t.length).fill("0"), ...t];
  return groups.map((g) => Number.parseInt(g, 16));
}

/**
 * The source a request is counted under: an IPv4 address as it is (an IPv4-mapped IPv6 address
 * as its IPv4 address), an IPv6 address by its /64, which one subscriber usually holds whole.
 */
export function sourceKey(remote: string): string {
  if (isIPv4(remote)) return remote;
  const g = ipv6Groups(remote);
  if (g === undefined) return remote;
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) {
    return [g[6] as number, g[7] as number].flatMap((x) => [x >> 8, x & 0xff]).join(".");
  }
  return `${g
    .slice(0, 4)
    .map((x) => x.toString(16))
    .join(":")}::/64`;
}

/**
 * The wider source an IPv6 request is also counted under: its /48, what one site usually holds,
 * so that someone with many /64s of one /48 still meets a limit. None for IPv4 (an IPv4-mapped
 * address included).
 */
export function wideSourceKey(remote: string): string | undefined {
  if (isIPv4(remote)) return undefined;
  const g = ipv6Groups(remote);
  if (g === undefined) return undefined;
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return undefined;
  return `${g
    .slice(0, 3)
    .map((x) => x.toString(16))
    .join(":")}::/48`;
}

/** Text made safe to write inside HTML, in text and in quoted attributes. */
export function escapeHtml(s: string): string {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** A page's language: Chinese when the first choice of `Accept-Language` starts with `zh`. */
export function pageLanguage(acceptLanguage: string | undefined): "en" | "zh" {
  const first = acceptLanguage?.split(",")[0]?.trim().toLowerCase() ?? "";
  return first.startsWith("zh") ? "zh" : "en";
}

/** The mark, in a page the service itself makes. */
export const PAGE_MARK =
  '<svg width="23" height="23" viewBox="0 0 23 23" aria-hidden="true"><rect width="15" height="7" rx="2" fill="#bcaaf2"/><rect x="16" width="7" height="15" rx="2" fill="#92daa8"/><rect x="8" y="8" width="7" height="7" rx="2" fill="#f2b33d"/><rect y="8" width="7" height="15" rx="2" fill="#8dcfe7"/><rect x="8" y="16" width="15" height="7" rx="2" fill="#f9806b"/></svg>';

/**
 * The tab's icon: the mark, written in the page as a `data:` URI (`img-src data:`). Without one the
 * browser asks for `/favicon.ico`, which the page's policy refuses, and says so in its console.
 */
export const PAGE_ICON = `<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(
  PAGE_MARK.replace("<svg ", '<svg xmlns="http://www.w3.org/2000/svg" ').replace(
    ' aria-hidden="true"',
    "",
  ),
)}">`;

/**
 * Headers every page of a provider carries: it loads nothing from anywhere (no script, style or
 * frame; an image only as written in the page, for its icon), posts its forms only to this service, may not be framed, is not sniffed as another
 * type, sends a referrer only to this service and is not cached. Not `no-referrer`: under it a
 * browser sends `Origin: null` with a form posted to the same origin, and the sign-in refuses that.
 */
export const PAGE_HEADERS: readonly (readonly [string, string])[] = [
  [
    "content-security-policy",
    "default-src 'none'; img-src data:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  ],
  ["x-frame-options", "DENY"],
  ["x-content-type-options", "nosniff"],
  ["referrer-policy", "same-origin"],
  ["cache-control", "no-store"],
];
