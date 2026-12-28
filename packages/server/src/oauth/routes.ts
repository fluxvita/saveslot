// The authorization server's HTTP routes of the server mode (docs/zh-CN/spec/05-surfaces.md §14,
// §15 «Remote authorization»): the two metadata documents, the token endpoint, the revocation endpoint and the
// device authorization endpoint. The local mode has none of them.
//
// - `GET /.well-known/oauth-protected-resource` (RFC 9728), also under the MCP endpoint's path, and
//   `GET /.well-known/oauth-authorization-server` (RFC 8414): JSON, cacheable for a few minutes.
// - `POST /oauth/token`: a form (`application/x-www-form-urlencoded`) of at most 64 KiB;
//   `authorization_code`, `refresh_token` and the device code's, and `jwt-bearer` (RFC 7523) when the
//   identity provider takes assertions: the hosted console's session exchange. Answers carry
//   `Cache-Control: no-store`; an error is `{error, error_description}` with 400, 401 for
//   `invalid_client` (RFC 6749 §5.2).
// - `POST /oauth/revoke` (RFC 7009): a form of the same kind and limit; 200 with an empty body
//   whether or not the token was one to revoke, an error only for a request missing what it needs.
// - `POST /oauth/device` (RFC 8628 §3.1): a form of the same kind and limit; the CLI's only.
// - `POST /oauth/register` (RFC 7591): JSON of at most 4 KiB, while dynamic registration is on
//   (`deps.registration`), else 404. Writes nothing; bounded per source and in how many run at
//   once, as client document fetches are. A request with an `Origin` other than the external
//   address's is refused with 403: hosts call it from their programs, not from pages.
//
// Logged per request, as the API does: method, route name, status, milliseconds. Never a header,
// a query, a form or a token.

import type { IncomingMessage, ServerResponse } from "node:http";
import {
  type AssertionTokenResponse,
  ClientFetchLimits,
  CONFIRM_PATH,
  ContractError,
  creatingBusy,
  DCR_BODY_MAX_BYTES,
  DEVICE_VERIFY_PATH,
  exchangeRefreshToken,
  type IdentityProvider,
  JWT_BEARER,
  type OAuthDeps,
  poolContractError,
  RegistrationError,
  redeemAssertion,
  redeemCode,
  redeemDeviceCode,
  registerClient,
  revokeToken,
  SCOPES,
  startDeviceAuthorization,
  storageRefusal,
  TenantPoolError,
  TokenError,
  type TokenErrorCode,
  type TokenResponse,
  takesAssertions,
} from "@fluxvita/saveslot-service";
import { requestField } from "../api.ts";
import { requestUrl } from "../request-host.ts";
import type { ConfirmPageContext } from "./confirm-context.ts";
import { handleConfirm } from "./confirm-page.ts";
import { type ConsentContext, handleAuthorize } from "./consent.ts";
import { type DeviceTries, handleDeviceVerify } from "./device-page.ts";
import {
  handleInvite,
  INVITE_PATH,
  INVITE_RETURN_PATH,
  type InvitePageDeps,
} from "./invite-page.ts";
import type { KnownApps } from "./known-apps.ts";
import { originGuard } from "./origin.ts";
import { handleWebLogin, WEB_LOGIN_PATH, type WebLoginDeps } from "./web-page.ts";

/** The device code's grant type (RFC 8628 §3.4). */
const DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";

/** The token endpoint's body limit. */
export const TOKEN_BODY_MAX_BYTES = 64 * 1024;

/** The paths the authorization server answers. */
export const OAUTH_PATHS = {
  protectedResource: "/.well-known/oauth-protected-resource",
  protectedResourceMcp: "/.well-known/oauth-protected-resource/mcp",
  authorizationServer: "/.well-known/oauth-authorization-server",
  authorize: "/oauth/authorize",
  token: "/oauth/token",
  revoke: "/oauth/revoke",
  device: "/oauth/device",
  register: "/oauth/register",
  deviceVerify: DEVICE_VERIFY_PATH,
} as const;

/**
 * RFC 9728 §2: the protected resource's metadata. `resource` is the address the client used.
 * `setup`, when the deployment names one, is the page on connecting to it (`resource_documentation`):
 * an agent that only has the MCP address finds the steps there.
 */
export function protectedResourceMetadata(external: string, resource: string, setup?: string) {
  return {
    resource,
    authorization_servers: [external],
    scopes_supported: [...SCOPES],
    bearer_methods_supported: ["header"],
    ...(setup !== undefined ? { resource_documentation: setup } : {}),
  };
}

/**
 * RFC 8414 §2: the authorization server's metadata. `jwt-bearer` is among the grant types only when
 * the identity provider takes assertions; `registration_endpoint` is there only while dynamic
 * registration is on.
 */
export function authorizationServerMetadata(
  external: string,
  o: { readonly jwtBearer: boolean; readonly registration: boolean; readonly setup?: string },
) {
  return {
    issuer: external,
    authorization_endpoint: `${external}${OAUTH_PATHS.authorize}`,
    token_endpoint: `${external}${OAUTH_PATHS.token}`,
    ...(o.registration ? { registration_endpoint: `${external}${OAUTH_PATHS.register}` } : {}),
    revocation_endpoint: `${external}${OAUTH_PATHS.revoke}`,
    revocation_endpoint_auth_methods_supported: ["none"],
    device_authorization_endpoint: `${external}${OAUTH_PATHS.device}`,
    response_types_supported: ["code"],
    grant_types_supported: [
      "authorization_code",
      "refresh_token",
      DEVICE_GRANT,
      ...(o.jwtBearer ? [JWT_BEARER] : []),
    ],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: [...SCOPES],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
    ...(o.setup !== undefined ? { service_documentation: o.setup } : {}),
  };
}

export interface OAuthRoutesContext extends Omit<ConfirmPageContext, keyof ConsentContext> {
  readonly deps: OAuthDeps;
  /** Who is signed in, for the authorization page. */
  readonly identity: IdentityProvider;
  /** The source address of a request (behind trusted proxies). */
  readonly remote: (req: IncomingMessage) => string;
  readonly now: () => string;
  readonly log: (fields: Readonly<Record<string, string | number>>) => void;
  /** Internal errors, without request content. */
  readonly warn: (event: string, fields: Readonly<Record<string, string>>) => void;
  /** The verification page's counts of wrong codes; the process's own when not given. */
  readonly deviceTries?: DeviceTries;
  /** The page on connecting to this deployment (`SAVESLOT_SETUP_URL`), named in both metadata documents. */
  readonly setupUrl?: string;
  /** The bounds on registrations; the process's own when not given. */
  readonly registrations?: ClientFetchLimits;
  /** The apps the deployment knows (`SAVESLOT_KNOWN_APPS`), shown on the authorization page. */
  readonly knownApps?: KnownApps;
  /** The invitations to other accounts: the page for accepting one is answered; absent: 404. */
  readonly invitations?: InvitePageDeps;
  /** The web viewer, when it is turned on: its login entry (`/oauth/web`) is answered. */
  readonly web?: WebLoginDeps;
}

/** The process's own bounds on registrations: the numbers of client document fetches. */
const PROCESS_REGISTRATIONS = new ClientFetchLimits();

function send(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Readonly<Record<string, string>> = {},
): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(text),
    "x-content-type-options": "nosniff",
    ...headers,
  });
  res.end(text);
}

const NO_STORE = { "cache-control": "no-store", pragma: "no-cache" };

function tokenError(res: ServerResponse, code: TokenErrorCode, description: string): number {
  // invalid_client is 401 (RFC 6749 §5.2); public clients authenticate with nothing, so it is the
  // client ID that does not fit.
  const status = code === "invalid_client" ? 401 : 400;
  send(res, status, { error: code, error_description: description }, NO_STORE);
  return status;
}

/** Reads a body of at most `max` bytes; undefined when it is larger. */
async function readBody(req: IncomingMessage, max: number): Promise<Buffer | undefined> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req as AsyncIterable<Buffer>) {
    size += c.length;
    if (size > max) return undefined;
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

/**
 * Answers a request when its path is one of the authorization server's, and says whether it did.
 * The authorization page is in consent.ts.
 */
export async function handleOAuth(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: OAuthRoutesContext,
): Promise<boolean> {
  const started = Date.now();
  // The path as `/v1/` and `/mcp` are matched: an absolute-form target is taken the same way.
  const path = requestUrl(req).pathname;
  const external = ctx.deps.external;
  let name: string;
  let status: number;
  const metadata = (body: unknown) => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      send(res, 405, { error: "method_not_allowed" }, { allow: "GET, HEAD" });
      return 405;
    }
    send(res, 200, body, { "cache-control": "public, max-age=300" });
    return 200;
  };
  switch (path) {
    case OAUTH_PATHS.protectedResource:
      name = "oauth.protected_resource";
      status = metadata(protectedResourceMetadata(external, external, ctx.setupUrl));
      break;
    case OAUTH_PATHS.protectedResourceMcp:
      name = "oauth.protected_resource";
      status = metadata(protectedResourceMetadata(external, `${external}/mcp`, ctx.setupUrl));
      break;
    case OAUTH_PATHS.authorizationServer:
      name = "oauth.authorization_server";
      status = metadata(
        authorizationServerMetadata(external, {
          jwtBearer: takesAssertions(ctx.deps.identity),
          ...(ctx.setupUrl !== undefined ? { setup: ctx.setupUrl } : {}),
          registration: ctx.deps.registration !== undefined,
        }),
      );
      break;
    case OAUTH_PATHS.token:
      name = "oauth.token";
      status = await token(req, res, ctx);
      break;
    case OAUTH_PATHS.revoke:
      name = "oauth.revoke";
      status = await revoke(req, res, ctx);
      break;
    case OAUTH_PATHS.device:
      name = "oauth.device";
      status = await device(req, res, ctx);
      break;
    case OAUTH_PATHS.register:
      if (ctx.deps.registration === undefined) return false;
      name = "oauth.register";
      status = await register(req, res, ctx);
      break;
    case OAUTH_PATHS.authorize:
      name = "oauth.authorize";
      status = await pageOrError(res, ctx, "oauth.authorize_failed", () =>
        handleAuthorize(req, res, ctx),
      );
      break;
    case WEB_LOGIN_PATH: {
      const web = ctx.web;
      if (web === undefined) return false;
      name = "oauth.web";
      status = await pageOrError(res, ctx, "oauth.web_failed", () =>
        handleWebLogin(req, res, { ...ctx, web }),
      );
      break;
    }
    case INVITE_PATH:
    case INVITE_RETURN_PATH: {
      const invitations = ctx.invitations;
      if (invitations === undefined) return false;
      name = path === INVITE_PATH ? "invite.page" : "invite.return";
      status = await pageOrError(res, ctx, "server_request_failed", () =>
        handleInvite(req, res, { ...ctx, invitations }),
      );
      break;
    }
    case OAUTH_PATHS.deviceVerify:
      name = "oauth.device_verify";
      status = await pageOrError(res, ctx, "oauth.device_verify_failed", () =>
        handleDeviceVerify(req, res, ctx),
      );
      break;
    default: {
      // The confirmation page and its way back after a login (05-surfaces «Confirmation page for
      // the user in person»): logged by the route's name, never by its path, which holds the token.
      const confirm = await pageOrError(res, ctx, "server_request_failed", async () => {
        const s = await handleConfirm(req, res, ctx, path);
        return s ?? -1;
      });
      if (confirm === -1) return false;
      name = path.startsWith(CONFIRM_PATH) ? "confirm.page" : "confirm.return";
      status = confirm;
    }
  }
  ctx.log({
    ...requestField(req),
    method: req.method ?? "",
    route: name,
    status,
    ms: Date.now() - started,
  });
  return true;
}

/**
 * The form of a POST to the token or revocation endpoint; else the error answered, by its status.
 */
async function postedForm(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<URLSearchParams | number> {
  if (req.method !== "POST") {
    send(res, 405, { error: "method_not_allowed" }, { allow: "POST", ...NO_STORE });
    return 405;
  }
  const type = (req.headers["content-type"] ?? "").split(";")[0]?.trim().toLowerCase();
  if (type !== "application/x-www-form-urlencoded") {
    return tokenError(
      res,
      "invalid_request",
      "the body is a form (application/x-www-form-urlencoded)",
    );
  }
  const body = await readBody(req, TOKEN_BODY_MAX_BYTES);
  if (body === undefined) return tokenError(res, "invalid_request", "the body is too large");
  return new URLSearchParams(body.toString("utf8"));
}

/** Answers a step's error: a `TokenError` as itself, anything else as a server error. */
function failed(res: ServerResponse, ctx: OAuthRoutesContext, event: string, e: unknown): number {
  if (e instanceof TokenError) return tokenError(res, e.code, e.message);
  // A user's tenant that waited past its turn to be created (02-architecture §7 «Connection»): a retry in
  // a moment, as a sign-in the server cannot take now.
  if (creatingBusy(e)) {
    send(res, 503, { error: "temporarily_unavailable" }, { ...NO_STORE, "retry-after": "1" });
    return 503;
  }
  // The user's tenant refused this process (02-architecture §7 «Processes, the single writer, serial writes»): its storage
  // upgraded by a newer version, or sealed by an import. A retry in a moment, as above.
  const refused = refusedBy(ctx, e);
  if (refused !== undefined) {
    send(res, 503, { error: "temporarily_unavailable" }, { ...NO_STORE, "retry-after": refused });
    return 503;
  }
  ctx.warn(event, { error: e instanceof Error ? e.name : "unknown" });
  send(res, 500, { error: "server_error" }, NO_STORE);
  return 500;
}

/**
 * The `Retry-After` of an error that is the tenant's storage refusing this process, logged as a
 * call's is (`tenant_format_too_new`), or the pool not lending the tenant now; undefined for any
 * other error.
 */
function refusedBy(ctx: OAuthRoutesContext, e: unknown): string | undefined {
  const refused = storageRefusal(e);
  if (refused === "format_too_new") ctx.warn("tenant_format_too_new", {});
  if (refused !== undefined) return "1";
  // The pool's refusals the contract answers `unavailable` (an import or a restore holding the
  // tenant, here or in another process; no connection free yet): a retry later, as a request's.
  if (e instanceof TenantPoolError) {
    const c = poolContractError(e);
    if (c instanceof ContractError && (c.code === "unavailable" || c.code === "rate_limited")) {
      const after = c.detail["retry_after"];
      return String(typeof after === "number" ? after : 1);
    }
  }
  return undefined;
}

/** A page's answer; an internal error is a plain 500, without anything of it. */
async function pageOrError(
  res: ServerResponse,
  ctx: OAuthRoutesContext,
  event: string,
  answer: () => Promise<number>,
): Promise<number> {
  try {
    return await answer();
  } catch (e) {
    const refused = refusedBy(ctx, e);
    if (refused !== undefined) {
      if (!res.headersSent) {
        res.writeHead(503, {
          "content-type": "text/plain; charset=utf-8",
          "cache-control": "no-store",
          "retry-after": refused,
        });
        res.end("Temporarily unavailable; try again in a moment");
      } else res.end();
      return 503;
    }
    ctx.warn(event, { error: e instanceof Error ? e.name : "unknown" });
    if (!res.headersSent) {
      res.writeHead(500, {
        "content-type": "text/plain; charset=utf-8",
        "cache-control": "no-store",
      });
      res.end("Internal error");
    } else res.end();
    return 500;
  }
}

async function token(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: OAuthRoutesContext,
): Promise<number> {
  const form = await postedForm(req, res);
  if (typeof form === "number") return form;
  const grants = form.getAll("grant_type");
  if (grants.length !== 1) return tokenError(res, "invalid_request", "grant_type is required once");
  try {
    let r: TokenResponse | AssertionTokenResponse;
    switch (grants[0]) {
      case "authorization_code":
        r = await redeemCode(ctx.deps, form, ctx.now());
        break;
      case "refresh_token":
        r = await exchangeRefreshToken(ctx.deps, form, ctx.now());
        break;
      case DEVICE_GRANT:
        r = await redeemDeviceCode(ctx.deps, form, ctx.now());
        break;
      case JWT_BEARER:
        r = await redeemAssertion(ctx.deps, form, ctx.remote(req), ctx.now());
        break;
      default:
        return tokenError(res, "unsupported_grant_type", "the grant type is not supported");
    }
    send(res, 200, r, NO_STORE);
    return 200;
  } catch (e) {
    return failed(res, ctx, "oauth.token_failed", e);
  }
}

async function revoke(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: OAuthRoutesContext,
): Promise<number> {
  const form = await postedForm(req, res);
  if (typeof form === "number") return form;
  try {
    await revokeToken(ctx.deps, form, ctx.now());
  } catch (e) {
    return failed(res, ctx, "oauth.revoke_failed", e);
  }
  res.writeHead(200, { "content-length": 0, ...NO_STORE });
  res.end();
  return 200;
}

async function device(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: OAuthRoutesContext,
): Promise<number> {
  const form = await postedForm(req, res);
  if (typeof form === "number") return form;
  try {
    send(res, 200, await startDeviceAuthorization(ctx.deps, form, ctx.now()), NO_STORE);
    return 200;
  } catch (e) {
    return failed(res, ctx, "oauth.device_failed", e);
  }
}

/**
 * The name a refused client gave itself, as the log keeps it (02-architecture §9 «The service log», the one
 * request-body value it keeps): control characters taken out (C0 and C1, DEL, the line and paragraph
 * separators), then cut to 64 characters, counted as code points. Written only as a JSON string
 * field, never into other text.
 */
export function loggedClientName(name: unknown): string {
  if (typeof name !== "string") return "";
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it takes out.
  const clean = name.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, "");
  return [...clean].slice(0, 64).join("");
}

/**
 * RFC 7591 §3.2.2's error: 400 with the code. Each refusal is logged with its reason and the name the
 * client gave (`loggedClientName`), so a host that cannot register shows in the logs before a user
 * reports it. The redirect URIs are not logged: the reason names one by its index.
 */
function registrationError(
  res: ServerResponse,
  ctx: OAuthRoutesContext,
  e: RegistrationError,
  body?: unknown,
): number {
  const name =
    body !== null && typeof body === "object" && !Array.isArray(body)
      ? (body as Record<string, unknown>)["client_name"]
      : undefined;
  ctx.warn("oauth.register_refused", {
    code: e.code,
    reason: e.message,
    client_name: loggedClientName(name),
  });
  send(res, 400, { error: e.code, error_description: e.message }, NO_STORE);
  return 400;
}

async function register(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: OAuthRoutesContext,
): Promise<number> {
  const keys = ctx.deps.registration;
  if (keys === undefined) throw new Error("unreachable: registration is off");
  if (req.method !== "POST") {
    send(res, 405, { error: "method_not_allowed" }, { allow: "POST", ...NO_STORE });
    return 405;
  }
  const refused = originGuard(req, new URL(ctx.deps.external).origin);
  if (refused !== undefined) {
    res.writeHead(refused.status, refused.headers);
    res.end(refused.body);
    return refused.status;
  }
  const limits = ctx.registrations ?? PROCESS_REGISTRATIONS;
  const place = limits.take(ctx.remote(req), Date.parse(ctx.now()));
  if (place === "busy") {
    send(res, 503, { error: "temporarily_unavailable" }, { ...NO_STORE, "retry-after": "1" });
    return 503;
  }
  if (place === "limited") {
    const after = String(Math.ceil(limits.bounds.windowMs / 1000));
    send(res, 429, { error: "too_many_requests" }, { ...NO_STORE, "retry-after": after });
    return 429;
  }
  let json: unknown;
  try {
    const type = (req.headers["content-type"] ?? "").split(";")[0]?.trim().toLowerCase();
    if (type !== "application/json") {
      return registrationError(
        res,
        ctx,
        new RegistrationError("invalid_client_metadata", "the body is JSON (application/json)"),
      );
    }
    const body = await readBody(req, DCR_BODY_MAX_BYTES);
    if (body === undefined) {
      send(
        res,
        413,
        { error: "invalid_client_metadata", error_description: "the body is too large" },
        NO_STORE,
      );
      return 413;
    }
    try {
      json = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
    } catch {
      return registrationError(
        res,
        ctx,
        new RegistrationError("invalid_client_metadata", "the body is not JSON"),
      );
    }
    send(res, 201, registerClient(json, keys, ctx.now()), NO_STORE);
    return 201;
  } catch (e) {
    if (e instanceof RegistrationError) return registrationError(res, ctx, e, json);
    return failed(res, ctx, "oauth.register_failed", e);
  } finally {
    limits.done();
  }
}
