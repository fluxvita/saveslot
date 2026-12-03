// Dynamic client registration (RFC 7591; docs/zh-CN/spec/05-surfaces.md §15 «动态客户端注册»): a host that
// cannot publish a client document registers by posting its redirect URIs and its name, and gets a
// client ID. Registering writes nothing: the ID carries what was registered, signed.
//
//   dcr_<base64url of {"v":1,"k":<key ID>,"t":<issued, epoch seconds>,"r":[<redirect URIs>],"n":<name>?}>.<base64url of HMAC-SHA256>
//
// The key is derived from the handle key file for this use only (`CursorKeys.derive`), so rotating
// that file rotates it. A signed ID has no age limit: some hosts register once per connection and
// reuse that client for good, so it is good for as long as the key that signed it is held. A client
// the user has authorized is also known by its grants, whatever became of the key: a grant still in
// use for the exact ID (`OAuthStore.clientGranted`). Retiring a key is the one act that ends the IDs
// it signed and that were never authorized (or whose grants have all ended): they are
// `client_unknown`, and the host registers again.
//
// Nothing the client says of itself is an identity: the authorization page shows where the code
// goes, and the name only as the client's own claim. No URL in a registration is fetched.

import { createHmac, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { SCOPES } from "./auth.ts";
import type { DerivedKeys } from "./cursor.ts";
import { ClientError, CONTROL, isLoopbackLiteral, type OAuthClient } from "./oauth-client.ts";

/** The prefix of a dynamically registered client's ID. */
export const DCR_PREFIX = "dcr_";
/** The purpose its key is derived for (`CursorKeys.derive`). */
export const DCR_KEY_PURPOSE = "oauth-registration";
/** The largest registration request body taken. */
export const DCR_BODY_MAX_BYTES = 4 * 1024;
/** Dynamically registered clients one user may have authorized and in use at once. */
export const DCR_CLIENTS_PER_USER = 50;

const REDIRECT_URI_MAX = 255;
const NAME_MAX = 64;
const GRANT_TYPES = ["authorization_code", "refresh_token"] as const;
/** Characters that change the direction text is shown in (Unicode bidirectional controls). */
const BIDI = /[؜‎‏‪-‮⁦-⁩]/;
/**
 * Characters a name may not hold beyond those: quotation marks, so it cannot close the quotes the
 * authorization page sets it in and read as part of the fixed text; and line and paragraph
 * separators, so it stays on one line.
 */
const NAME_REFUSED = /["\p{Pi}\p{Pf}「」『』〝〞〟＂\p{Zl}\p{Zp}]/u;
/**
 * The longest client ID a registration gives: it travels in the authorization request, which the
 * sign-in takes back whole (`RETURN_TO_MAX`, 4096), beside the redirect URI, the PKCE challenge and
 * the client's state.
 */
export const DCR_CLIENT_ID_MAX = 2048;
/** Schemes a browser handles itself, never a native app's way back. */
const NEVER = new Set([
  "javascript:",
  "data:",
  "file:",
  "blob:",
  "about:",
  "vbscript:",
  "intent:",
  "ws:",
  "wss:",
  "ftp:",
]);
const ID_FORM = /^dcr_([A-Za-z0-9_-]{1,8000})\.([A-Za-z0-9_-]{43})$/;

/** The keys of registration: the current one signs, any of them verifies. */
export interface RegistrationKeys {
  readonly keys: DerivedKeys;
}

/** A registration refused, with RFC 7591 §3.2.2's code. */
export class RegistrationError extends Error {
  override readonly name = "RegistrationError";
  readonly code: "invalid_redirect_uri" | "invalid_client_metadata";
  constructor(code: RegistrationError["code"], message: string) {
    super(message);
    this.code = code;
  }
}

const metadata = (what: string) => new RegistrationError("invalid_client_metadata", what);

/**
 * Why a redirect URI may not be registered, or `undefined` when it may: HTTPS to a host name (not an
 * IP literal); plain HTTP to a loopback IP literal or `localhost`; or an app's own scheme that a
 * browser does not handle itself. No user information, no fragment, at most 255 characters.
 */
export function redirectRefusal(uri: unknown): string | undefined {
  if (typeof uri !== "string") return "it is not a string";
  if (uri.length === 0 || uri.length > REDIRECT_URI_MAX) {
    return `it is ${uri.length} characters; 1 to ${REDIRECT_URI_MAX} are taken`;
  }
  if (CONTROL.test(uri) || BIDI.test(uri)) return "it has control or bidirectional characters";
  if (uri.includes("#")) return "it has a fragment";
  let u: URL;
  try {
    u = new URL(uri);
  } catch {
    return "it is not a URL";
  }
  if (u.username !== "" || u.password !== "") return "it has user information";
  if (u.protocol === "https:") {
    if (u.hostname === "") return "https without a host";
    if (u.hostname.startsWith("[") || isIP(u.hostname) !== 0) return "https to an IP literal";
    return undefined;
  }
  if (u.protocol === "http:") {
    return isLoopbackLiteral(u.hostname) || u.hostname === "localhost"
      ? undefined
      : "http to a host that is not loopback";
  }
  if (NEVER.has(u.protocol) || !/^[a-z][a-z0-9+.-]*:$/.test(u.protocol)) {
    return `the scheme ${JSON.stringify(u.protocol.slice(0, -1).slice(0, 16))} is not taken`;
  }
  return undefined;
}

/** Whether a redirect URI may be registered (`redirectRefusal` gives why not). */
export const registrableRedirect = (uri: unknown): boolean => redirectRefusal(uri) === undefined;

/** A client's name as registered: trimmed, one line; empty when none was given. */
function registrableName(raw: unknown): string {
  if (raw === undefined) return "";
  if (typeof raw !== "string") throw metadata("client_name is not a string");
  const name = raw.trim();
  if (name.length > NAME_MAX || CONTROL.test(name) || BIDI.test(name) || NAME_REFUSED.test(name)) {
    throw metadata("client_name is too long or has characters not taken");
  }
  return name;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);

/** What a registration answers (RFC 7591 §3.2.1). No secret: public clients only. */
export interface RegistrationResponse {
  readonly client_id: string;
  readonly client_id_issued_at: number;
  readonly client_name?: string;
  readonly redirect_uris: readonly string[];
  readonly grant_types: readonly string[];
  readonly response_types: readonly ["code"];
  readonly token_endpoint_auth_method: "none";
}

/**
 * Registers a client from a request's JSON body, at `now`: checks it (§15's table), and gives the
 * signed client ID with what was registered. Throws a `RegistrationError`.
 */
export function registerClient(
  body: unknown,
  o: RegistrationKeys,
  now: string,
): RegistrationResponse {
  if (!isObject(body)) throw metadata("the body is not a JSON object");
  const uris = body["redirect_uris"];
  // No count limit: the client ID's length is the one that matters (below), and the body's 4 KiB and
  // each URI's 255 characters bound the work before it is reached.
  if (!Array.isArray(uris) || uris.length === 0) {
    throw new RegistrationError("invalid_redirect_uri", "give at least one redirect URI");
  }
  for (const [i, uri] of uris.entries()) {
    const why = redirectRefusal(uri);
    if (why !== undefined) {
      throw new RegistrationError(
        "invalid_redirect_uri",
        `redirect_uris[${i}] is not taken: ${why}`,
      );
    }
  }
  const name = registrableName(body["client_name"]);
  const method = body["token_endpoint_auth_method"];
  if (method !== undefined && method !== "none") {
    throw metadata("only public clients (none) are taken");
  }
  const grants = body["grant_types"];
  if (
    grants !== undefined &&
    (!Array.isArray(grants) ||
      grants.length === 0 ||
      grants.some((g) => !(GRANT_TYPES as readonly unknown[]).includes(g)))
  ) {
    throw metadata("grant_types may hold only authorization_code and refresh_token");
  }
  const responses = body["response_types"];
  if (
    responses !== undefined &&
    !(Array.isArray(responses) && responses.length === 1 && responses[0] === "code")
  ) {
    throw metadata('response_types may only be ["code"]');
  }
  const scope = body["scope"];
  if (
    scope !== undefined &&
    (typeof scope !== "string" ||
      scope
        .split(" ")
        .filter((s) => s !== "")
        .some((s) => !(SCOPES as readonly string[]).includes(s)))
  ) {
    throw metadata("scope holds a scope this service does not have");
  }
  const issued = Math.floor(Date.parse(now) / 1000);
  const payload = Buffer.from(
    JSON.stringify({
      v: 1,
      k: o.keys.current,
      t: issued,
      r: uris,
      ...(name === "" ? {} : { n: name }),
    }),
    "utf8",
  ).toString("base64url");
  const signed = `${DCR_PREFIX}${payload}`;
  const key = o.keys.byId.get(o.keys.current);
  if (key === undefined) throw new Error("unreachable: no current registration key");
  const clientId = `${signed}.${mac(key, signed).toString("base64url")}`;
  if (clientId.length > DCR_CLIENT_ID_MAX) {
    throw new RegistrationError(
      "invalid_redirect_uri",
      `the redirect URIs and name make a client ID of ${clientId.length} characters; at most ${DCR_CLIENT_ID_MAX}`,
    );
  }
  return {
    client_id: clientId,
    client_id_issued_at: issued,
    ...(name === "" ? {} : { client_name: name }),
    redirect_uris: uris as string[],
    grant_types: (grants as string[] | undefined) ?? [...GRANT_TYPES],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  };
}

const mac = (key: Buffer, text: string) => createHmac("sha256", key).update(text, "utf8").digest();

/** What a client ID carries, when it is of the form; its signature not yet checked. */
interface Carried {
  readonly signed: string;
  readonly mac: string;
  readonly key: string;
  readonly issued: number;
  readonly redirectUris: readonly string[];
  readonly name: string;
}

function carried(clientId: string): Carried | undefined {
  const m = ID_FORM.exec(clientId);
  if (m === null) return undefined;
  let v: unknown;
  try {
    v = JSON.parse(Buffer.from(m[1] as string, "base64url").toString("utf8"));
  } catch {
    return undefined;
  }
  if (!isObject(v) || v["v"] !== 1 || typeof v["k"] !== "string") return undefined;
  const t = v["t"];
  const r = v["r"];
  if (typeof t !== "number" || !Number.isSafeInteger(t)) return undefined;
  if (!Array.isArray(r) || r.length === 0) return undefined;
  if (!r.every(registrableRedirect)) return undefined;
  let name: string;
  try {
    name = registrableName(v["n"]);
  } catch {
    return undefined;
  }
  return {
    signed: `${DCR_PREFIX}${m[1]}`,
    mac: m[2] as string,
    key: v["k"],
    issued: t,
    redirectUris: r as string[],
    name,
  };
}

/**
 * The redirect URIs a dynamically registered client ID carries, its signature not checked: for a
 * client ID the authorization server already took (a code was issued to it). Undefined when it is
 * not of the form.
 */
export function registeredRedirectUris(clientId: string): readonly string[] | undefined {
  return carried(clientId)?.redirectUris;
}

/**
 * The client of a dynamically registered client ID: one this server signed with a key it still
 * holds, however long ago; or, signed with a key it no longer holds, one with a grant still in use
 * (`granted`, asked only then). An ID that names a key still held but whose signature does not match
 * is forged, and refused without asking. Throws a `ClientError`: `client_id_malformed` when it is
 * not of the form, `registration_off` when registration is off (`o` undefined), `client_unknown`
 * otherwise.
 */
export async function dynamicClient(
  clientId: string,
  o: RegistrationKeys | undefined,
  granted: (clientId: string) => Promise<boolean>,
): Promise<OAuthClient> {
  const c = carried(clientId);
  if (c === undefined) {
    throw new ClientError("client_id_malformed", "client: not a registered client ID");
  }
  if (o === undefined) {
    throw new ClientError("registration_off", "client: dynamic registration is off here");
  }
  const unknown = () =>
    new ClientError("client_unknown", "client: not registered here, or its key is retired");
  const key = o.keys.byId.get(c.key);
  if (key !== undefined) {
    // Compared as text, re-encoded: base64url's last character carries two bits a decoder drops, so
    // comparing decoded bytes would take four spellings of one signature.
    const expected = Buffer.from(mac(key, c.signed).toString("base64url"), "ascii");
    const given = Buffer.from(c.mac, "ascii");
    if (!timingSafeEqual(given, expected)) throw unknown();
  } else if (!(await granted(clientId))) {
    throw unknown();
  }
  return {
    id: clientId,
    name: c.name,
    redirectUris: c.redirectUris,
    builtIn: false,
    dynamic: true,
  };
}
