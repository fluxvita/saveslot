// An identity assertion of the hosted service's external login, verified (docs/zh-CN/spec/
// 02-architecture §12): a JWT the platform signs with Ed25519, its public keys in the server's
// configuration (no fetch). Checked in this order, each failure refusing it:
//
// - at most `ASSERTION_MAX` long, three base64url parts;
// - the header: `alg` is `EdDSA`, `kid` one of the configured keys, no `crit`;
// - the signature, with that key (node:crypto);
// - `iss` the configured issuer, `aud` this service's public origin;
// - `exp` not passed, `exp − iat` at most `LIFETIME_MAX_S`, `iat` and `nbf` (when there) not ahead
//   of the clock by more than `SKEW_S`;
// - not a logout token: no header `typ` `logout+jwt`, no `events` claim;
// - `sub` and `sid` strings of 1 to 128 characters, no control character; `name`, when there, the
//   same; `source_address`, when there, a string that is a single bare IPv4 or IPv6 address
//   (02-architecture §12 «The browser's source address»), kept in the form `normalizeAddress`
//   writes;
// - `auth_time`, when there, whole seconds since the epoch, not negative, not later than `iat`;
// - `purpose` the one this use takes (`authorize` for the login's return, `session` for the
//   console's exchange), and for `authorize`, `nonce` the state of this login.
//
// A logout token (the platform's back-channel sign-out) shares the checks up to `exp`, `iat`, `nbf`
// and the shape of `jti`, then has its own: header `typ` `logout+jwt`; `events` exactly the
// back-channel logout event, its value an object; `sub` required; `sid` optional; no `nonce`, no
// `purpose`. So neither kind passes for the other.
//
// A client token (the platform's server asking which OAuth client started a login, 05-surfaces §15
// «The client that started a login») shares the checks up to `exp`, `iat` and `nbf`, then: not a logout token;
// `purpose` `client`; `nonce` the login's state and `jti`, strings of 1 to 128 characters with no
// control character. `sub`, `sid` and `name` are not read: it names no account. An assertion's
// purposes are not `client`, so none passes for another.
//
// That `jti` was not used before is the caller's to check, after all of this: a forged token must
// not use up another's `jti`. Internal to the package: not exported from it.

import { createPublicKey, type JsonWebKey, type KeyObject, verify } from "node:crypto";
import { comparableEmail } from "./email-address.ts";
import { normalizeAddress } from "./request-source.ts";

/** The longest assertion read at all. */
export const ASSERTION_MAX = 8192;
/** The longest an assertion may be valid for: `exp − iat`. */
export const LIFETIME_MAX_S = 120;
/** How far ahead of this clock an assertion's `iat` may be. */
export const SKEW_S = 30;
/** The longest `sub`, `name` or `jti`. */
export const CLAIM_MAX = 128;

export type Purpose = "authorize" | "session";

/** A client token's claims, verified: the state of the login it asks about. */
export interface ClientToken {
  readonly state: string;
  readonly jti: string;
  readonly exp: number;
}

/** An assertion's claims, verified. */
export interface Assertion {
  readonly subject: string;
  readonly sid: string;
  readonly jti: string;
  /** When it stops being valid, in seconds since the epoch: how long its `jti` is kept. */
  readonly exp: number;
  /** When the platform issued it, in seconds since the epoch, by the platform's clock. */
  readonly iat: number;
  readonly name: string | undefined;
  /**
   * The person's email address, when the platform says it has verified it (`email`, with
   * `email_verified` true), in the form addresses are compared in. One of another form is as none:
   * it refuses nobody's login.
   */
  readonly email?: string;
  /**
   * When the person last signed in interactively in this platform session (`auth_time`), in seconds
   * since the epoch, by the platform's clock. None when the assertion has none.
   */
  readonly authTime?: number;
  /**
   * The browser's source address the platform signed in (`source_address`), normalized; new users
   * are counted by it in place of the request's source. None when the assertion has none.
   */
  readonly source?: string;
}

/** A logout token's claims, verified: the account, and its one platform session when it names one. */
export interface LogoutToken {
  readonly subject: string;
  readonly sid?: string;
  readonly jti: string;
  readonly exp: number;
  readonly iat: number;
}

/** The one event a logout token carries (OpenID Connect Back-Channel Logout 1.0). */
export const BACKCHANNEL_LOGOUT_EVENT = "http://schemas.openid.net/event/backchannel-logout";

/** Why an assertion was refused: for tests and logs, never shown to whoever sent it. */
export type AssertionRefusal =
  | "malformed"
  | "alg"
  | "kid"
  | "signature"
  | "iss"
  | "aud"
  | "expired"
  | "lifetime"
  | "not_yet"
  | "sub"
  | "sid"
  | "name"
  | "jti"
  | "purpose"
  | "nonce"
  /** A `source_address` that is not a single bare address. */
  | "source_address"
  /** An `auth_time` that is not whole seconds, is negative, or is later than `iat`. */
  | "auth_time"
  /** An assertion that is a logout token. */
  | "logout"
  /** A logout token without `typ` `logout+jwt`. */
  | "typ"
  | "events";

/** The configured keys, by `kid`. */
export type AssertionKeys = ReadonlyMap<string, KeyObject>;

/** The configured JWKs as keys: each an Ed25519 public key (`OKP`, `Ed25519`) with a `kid`. */
export function assertionKeys(jwks: readonly JsonWebKey[]): AssertionKeys {
  const keys = new Map<string, KeyObject>();
  for (const jwk of jwks) {
    const kid = jwk["kid"];
    if (typeof kid !== "string" || kid === "" || keys.has(kid)) {
      throw new Error("each key has a kid of its own");
    }
    if (
      jwk.kty !== "OKP" ||
      jwk.crv !== "Ed25519" ||
      typeof jwk.x !== "string" ||
      jwk.d !== undefined
    ) {
      throw new Error(`key ${kid} is not an Ed25519 public key`);
    }
    keys.set(
      kid,
      createPublicKey({ key: { kty: jwk.kty, crv: jwk.crv, x: jwk.x }, format: "jwk" }),
    );
  }
  if (keys.size === 0) throw new Error("no key");
  return keys;
}

const PART = /^[A-Za-z0-9_-]+$/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it refuses.
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

function json(part: string): Record<string, unknown> | undefined {
  try {
    const v: unknown = JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
    return typeof v === "object" && v !== null && !Array.isArray(v)
      ? (v as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

const own = (o: Record<string, unknown>, k: string): unknown =>
  Object.hasOwn(o, k) ? o[k] : undefined;

const text = (v: unknown): v is string =>
  typeof v === "string" && v.length >= 1 && v.length <= CLAIM_MAX && !CONTROL.test(v);

const seconds = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v);

/** What the checks both kinds take found: the token's header, its claims and their times. */
interface Common {
  readonly header: Record<string, unknown>;
  readonly claims: Record<string, unknown>;
  readonly exp: number;
  readonly iat: number;
}

interface Verifying {
  readonly keys: AssertionKeys;
  readonly issuer: string;
  readonly audience: string;
  /** This clock, in milliseconds since the epoch. */
  readonly now: number;
}

type Refused = { readonly refused: AssertionRefusal };
const refused = (r: AssertionRefusal): Refused => ({ refused: r });

/** The checks an assertion and a logout token share, up to `exp`, `iat` and `nbf`. */
function verifyCommon(token: string, o: Verifying): Common | Refused {
  if (token.length > ASSERTION_MAX) return refused("malformed");
  const parts = token.split(".");
  if (parts.length !== 3 || !parts.every((p) => PART.test(p))) return refused("malformed");
  const [h, p, s] = parts as [string, string, string];
  const header = json(h);
  const claims = json(p);
  if (header === undefined || claims === undefined) return refused("malformed");

  if (own(header, "alg") !== "EdDSA") return refused("alg");
  if (own(header, "crit") !== undefined) return refused("alg");
  const kid = own(header, "kid");
  const key = typeof kid === "string" ? o.keys.get(kid) : undefined;
  if (key === undefined) return refused("kid");
  if (!verify(null, Buffer.from(`${h}.${p}`), key, Buffer.from(s, "base64url"))) {
    return refused("signature");
  }

  if (own(claims, "iss") !== o.issuer) return refused("iss");
  const aud = own(claims, "aud");
  if (!(aud === o.audience || (Array.isArray(aud) && aud.length === 1 && aud[0] === o.audience))) {
    return refused("aud");
  }
  const exp = own(claims, "exp");
  const iat = own(claims, "iat");
  if (!seconds(exp) || !seconds(iat)) return refused("malformed");
  const now = Math.floor(o.now / 1000);
  if (exp <= now) return refused("expired");
  if (exp - iat > LIFETIME_MAX_S || exp <= iat) return refused("lifetime");
  if (iat > now + SKEW_S) return refused("not_yet");
  const nbf = own(claims, "nbf");
  if (nbf !== undefined && !seconds(nbf)) return refused("malformed");
  if (nbf !== undefined && nbf > now + SKEW_S) return refused("not_yet");
  return { header, claims, exp, iat };
}

/** The assertion's claims, or why it is refused. */
export function verifyAssertion(
  token: string,
  o: Verifying & {
    readonly purpose: Purpose;
    /** For `authorize`: the state of the login it answers. */
    readonly nonce?: string;
  },
): Assertion | Refused {
  const c = verifyCommon(token, o);
  if ("refused" in c) return c;
  const { header, claims, exp, iat } = c;
  if (own(header, "typ") === "logout+jwt" || own(claims, "events") !== undefined) {
    return refused("logout");
  }

  const sub = own(claims, "sub");
  if (!text(sub)) return refused("sub");
  const name = own(claims, "name");
  if (name !== undefined && !text(name)) return refused("name");
  const source = sourceAddress(own(claims, "source_address"));
  if (source === null) return refused("source_address");
  const jti = own(claims, "jti");
  if (!text(jti)) return refused("jti");
  // Required: what a login issues is found by its platform session when the platform signs out
  // (02-architecture §12 «Identity provider»).
  const sid = own(claims, "sid");
  if (!text(sid)) return refused("sid");
  const authTime = own(claims, "auth_time");
  if (authTime !== undefined && (!seconds(authTime) || authTime < 0 || authTime > iat)) {
    return refused("auth_time");
  }

  const email =
    own(claims, "email_verified") === true ? comparableEmail(own(claims, "email")) : undefined;

  if (own(claims, "purpose") !== o.purpose) return refused("purpose");
  if (o.purpose === "authorize") {
    const nonce = own(claims, "nonce");
    if (o.nonce === undefined || typeof nonce !== "string" || nonce !== o.nonce) {
      return refused("nonce");
    }
  }
  return {
    subject: sub,
    sid,
    jti,
    exp,
    iat,
    name,
    ...(email === undefined ? {} : { email }),
    ...(authTime === undefined ? {} : { authTime }),
    ...(source === undefined ? {} : { source }),
  };
}

/**
 * `source_address` normalized, undefined when there is none, null when it is not one single bare
 * address: a string, no port, zone, range, brackets, list, or space around it.
 */
function sourceAddress(v: unknown): string | undefined | null {
  if (v === undefined) return undefined;
  if (typeof v !== "string" || v !== v.trim()) return null;
  return normalizeAddress(v) ?? null;
}

/** The logout token's claims, or why it is refused (02-architecture §12 «The logout token»). */
export function verifyLogoutToken(token: string, o: Verifying): LogoutToken | Refused {
  const c = verifyCommon(token, o);
  if ("refused" in c) return c;
  const { header, claims, exp, iat } = c;

  const jti = own(claims, "jti");
  if (!text(jti)) return refused("jti");
  if (own(header, "typ") !== "logout+jwt") return refused("typ");
  const events = own(claims, "events");
  if (
    typeof events !== "object" ||
    events === null ||
    Array.isArray(events) ||
    Object.keys(events).length !== 1
  ) {
    return refused("events");
  }
  const event = own(events as Record<string, unknown>, BACKCHANNEL_LOGOUT_EVENT);
  if (typeof event !== "object" || event === null || Array.isArray(event)) {
    return refused("events");
  }
  const sub = own(claims, "sub");
  if (!text(sub)) return refused("sub");
  const sid = own(claims, "sid");
  if (sid !== undefined && !text(sid)) return refused("sid");
  if (own(claims, "nonce") !== undefined) return refused("nonce");
  if (own(claims, "purpose") !== undefined) return refused("purpose");
  return { subject: sub, ...(sid === undefined ? {} : { sid }), jti, exp, iat };
}

/** The client token's claims, or why it is refused (02-architecture §12 «The client token»). */
export function verifyClientToken(token: string, o: Verifying): ClientToken | Refused {
  const c = verifyCommon(token, o);
  if ("refused" in c) return c;
  const { header, claims, exp } = c;
  if (own(header, "typ") === "logout+jwt" || own(claims, "events") !== undefined) {
    return refused("logout");
  }
  const jti = own(claims, "jti");
  if (!text(jti)) return refused("jti");
  if (own(claims, "purpose") !== "client") return refused("purpose");
  const nonce = own(claims, "nonce");
  if (!text(nonce)) return refused("nonce");
  return { state: nonce, jti, exp };
}
