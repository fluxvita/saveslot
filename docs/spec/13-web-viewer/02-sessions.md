# saveslot · Web viewer · 02 Web sessions

English · [简体中文](../../zh-CN/spec/13-web-viewer/02-sessions.md)

## 1. What it is

A **web session** is the third kind of credential ([`../04-contract.md`](../04-contract.md) section 12). It is not a new principal but **the user principal with a narrowed set of operations**.

| Credential | Principal | What it can do |
|---|---|---|
| User session | The user | Everything |
| Connection | The connection | According to scope and slot range |
| **Web session** | The user | The operations listed one by one in the "What it does" table of [`README.md`](README.md); not the operations that need re-verification, such as issuing a connection, widening a slot range, changing a slot policy and export |

- Reads, writes, confirmations and conflict decisions are all recorded under the **user principal**; `via` in events is still `call`, and the event format does not change.
- A web session is valid only on the viewer origin and only for `/web/…`; `/v1` still accepts only a user session or connection token in `Authorization`.
- **Authentication checks the same state as for a user session**: a disabled account, a tenant not in the active state, a disabled user principal (after an import, for example, [`../04-contract.md`](../04-contract.md) section 17) all give `unauthenticated`, with the same `reason` as a user session. A web session is bound to the user principal's ID, and after an import it does not land on the new principal.
- **A web session's reads are not a fallback basis**: the version it read is not taken as the fallback read for `ver` / `sv` when a user session writes through the CLI or the API, nor as the latter's `my_last_read` ([`../04-contract.md`](../04-contract.md) section 2). The web session's own writes fall back on its own reads as usual; the scope released first has only Artifact operations, and no write that needs a fallback.

## 2. Server mode

### 2.1 How it is obtained

When the viewer finds it has no web session, in a top-level window (inside a frame, see "In a frame" below):

1. It generates a `code_verifier` (RFC 7636, 43 to 128 characters), keeps it in this tab (`sessionStorage`) together with the path to be viewed (such as `/artifacts/ar_…`), and navigates as a whole page to the service origin's login entry `GET /oauth/web?code_challenge=<S256 digest>` ([`../05-surfaces.md`](../05-surfaces.md) section 15). When `code_challenge` is not 43 base64url characters, the answer is 400.
2. The service origin:
   - already logged in: issues a **one-time code**, bound to this login and to `code_challenge`, and navigates as a whole page back to `SAVESLOT_WEB_ORIGIN/#code=…`. When this login has less time left than a code's lifetime (60 seconds), no code is issued and the person logs in again first, as on the authorization page and the device verification page ([`../05-surfaces.md`](../05-surfaces.md) section 15);
   - not logged in: sends the browser to log in through the identity provider's `beginLogin` (the local accounts' login page, or the external login's platform; no client that started the login is given, [`../02-architecture.md`](../02-architecture.md) §12), with `returnTo` being this `/oauth/web?code_challenge=…`; after login it comes back here, issues the code and navigates back. When `beginLogin` refuses (also for the logging in again in the item above), the status, headers and cookies are the ones it gives, and a refusal without page content gets the same generic error page as on the authorization page ([`../02-architecture.md`](../02-architecture.md) §12, the `paths` row);
   - a disabled account, or a user with no active tenant: no code is issued, and the same error page as the login page's is shown.
3. The viewer exchanges the code and the `code_verifier` for a web session (`POST /web/session`, request body `{code, code_verifier}`), and the service checks the digest; then the viewer removes the fragment with `history.replaceState` and returns to the path kept in step 1. **It redeems once and never retries**: a second redemption voids the session the first one produced, so a retried request would sign the person out of the session just obtained; on any failure of the exchange it drops the fragment and the kept `code_verifier` and starts again from step 1.

- **A code can be redeemed only from this tab**: a code that leaks into the browser history, an extension or anywhere else gives no session without the `code_verifier`; when someone hands the user their own code, the user's tab has no matching `code_verifier` and cannot redeem it either, so the user is not logged in to someone else's account.
- A one-time code can be used only once and expires within 60 seconds; the address it returns to can only be the configured `SAVESLOT_WEB_ORIGIN`. **When the same code is redeemed a second time**, besides refusing, the web session obtained with it the first time is voided (as RFC 6749 §4.1.2 does). This holds while the code is kept, that is within its lifetime: the periodic cleanup deletes codes past their 60 seconds, used or not, and a code no longer kept is refused as unknown, its first session left as it is. Used codes are not kept longer for this.
- Codes and web session tokens are random numbers of at least 128 bits; the CSRF token is derived from the session token (§2.2).
- The code is put in the URL's fragment, so it does not reach the server's access log or `Referer`.
- **In a frame** (the Artifact page framed by a host of `SAVESLOT_WEB_FRAME_ANCESTORS`, 01-origins §3.1): the viewer never navigates the frame to the service origin, whose pages refuse to be framed. It shows a sign-in prompt instead; the person's click opens the same Artifact page as a top-level window (a popup, or a new tab where popups are blocked), which signs in by the steps above. Once that window has a session, it tells the viewer's other pages of the same origin (a `BroadcastChannel` of the viewer's origin) and closes itself; the frame, told, reads its session again and shows the Artifact. A frame inside a host on the same site as the viewer shares its storage partition with that window, so it is told and carries the session; inside a host on another site it does neither (01-origins §3.1).

### 2.2 Storage and requests

**Storage**: the cookie `__Host-saveslot-web` on the viewer origin: `Path=/`, no `Domain`, `HttpOnly`, `Secure`, `SameSite=Strict`. The `__Host-` prefix keeps other subdomains of the same site from planting a cookie of the same name; a request with more than one cookie of that name is refused (`unauthenticated`). The server stores the token's hash.

**Write requests**: every non-GET request (the `POST` of Artifact evaluation included) is checked that its `Origin` equals the viewer origin, and carries a CSRF token in the `X-CSRF-Token` request header (obtained from `GET /web/session`, §5). **The CSRF token is not stored**: it is the HMAC-SHA256 of the web session token, under a key derived from the handle signing key for the purpose "web CSRF" ([`../02-architecture.md`](../02-architecture.md) §5, the same way as the form token in 05-surfaces). After a page reload only the cookie is left; `GET /web/session` recomputes the token from the session token in the cookie and hands it to the page, and an incoming request is checked by recomputing it the same way. The exception is `POST /web/session`: at redemption there is no session yet, so it checks only `Origin`, and its safety rests on `code_verifier`; when a session cookie is already there, the new session replaces the old one, and the old one is voided.

### 2.3 Lifetime and voiding

**Lifetime**: 12 hours, counted from the redemption; not ended when the login it was derived from expires (an external login's login state lasts only 10 minutes, and following it would drop the session every 10 minutes); not renewed, and after it expires the person logs in again.

**Voiding**: a web session is voided together with the login it was derived from, by the same operation as the authorization server's "signing out" ([`../02-architecture.md`](../02-architecture.md) §12):

- **Signing out on the web** (`POST /web/logout`, with the CSRF token): voids this web session and ends that login on the service origin; by §12, the command line user sessions obtained from this login end with it.
- **The platform's sign-out notice** (external login): the web sessions and one-time codes to void are found by (user, platform session ID). A web session records the platform session ID of the login it was derived from, so after that login expires and its row is deleted, the platform's sign-out notice still reaches it.
- **A password change**: voids all of this user's web sessions and one-time codes.
- **An account disable**: nothing is deleted, and they are refused at authentication; once the account is enabled again they can be used as before, as with a user session ([`../06-cli.md`](../06-cli.md) 4.1 `server user disable`).
- **After the control database is restored from a backup**: the control database cannot detect by itself that it was restored, so the deployer has to run `saveslot server web revoke-all`, which voids all web sessions and one-time codes ([`../06-cli.md`](../06-cli.md) 4.1); otherwise sessions that already signed out come back with the backup.

The order of voiding and the locks of redemption are in [`../02-architecture.md`](../02-architecture.md) §12 ("Lock order" and "Signing out"): the one-time codes are deleted first, then the web sessions; redemption takes shared locks on the account row and that login, and checks that the login still exists. So when a sign-out and a redemption happen at the same time, no session is left unvoided.

## 3. `/web` and `/v1`

The path of `/web/…` is `/web` followed by the same `/v1` path (for example `POST /web/artifacts/{id}/evaluate`), **with the same semantics, except for the following**:

| Item | `/web` |
|---|---|
| Authentication | Only a web session; a request carrying `Authorization` is always refused, the two are never both accepted |
| 401 | No OAuth `WWW-Authenticate` and no protected resource metadata; the body gives the login address, as `GET /web/session` does |
| Operations allowed | The set of operations of §1 |
| Operations outside the set | 403, `insufficient_scope`, `required_scope: "user_session"`; no `WWW-Authenticate` challenge |
| Operations the contract gives "only to a user session" | For those inside the set, a web session meets this requirement |
| The "caller" of idempotency | The user principal the web session belongs to (the same caller as this user's user session); the other rules of section 14 of the contract hold as before. **The set of operations and "cannot change the query part" are checked before the idempotency record is looked up**: otherwise a web session resending a key a user session used, with the same content, could replay the result of an operation it cannot do |
| `Idempotency-Key`, `X-Task-Id` | Accepted, as on `/v1` |
| Rate limiting | Counted toward the tenant's rate limiting like `/v1`, one request counting one |
| The `Saveslot-Call` response header | Given, as on `/v1` |
| Cross-origin and CSRF | Not in `SAVESLOT_ALLOWED_ORIGINS`; every non-GET request needs an `Origin` equal to the viewer origin, and a CSRF token (except `POST /web/session`, §2.2) |
| Call records | One per request, `via` is `session`, `route` is the `/web` route's name, `web.` and the name of the `/v1` route it runs as (`web.artifact`); the session endpoints' are `web.session` and `web.logout`. The redemption, which comes before there is a session, and a request refused by its `Origin` or its CSRF token have no tenant's caller yet: as a request not authenticated, they write the service log's line (`web.session.redeem`, `web`) and no call record; the format of call records does not change ([`../02-architecture.md`](../02-architecture.md) §9) |
| Artifact evaluation's `304` | A web session counts as the owner ([`../12-artifacts/03-evaluation.md`](../12-artifacts/03-evaluation.md) §7) |

Local mode differs further; see [`03-local-access.md`](03-local-access.md).

## 4. Storage

The control database gets a new set of tables, "web", with a format version of its own (a `web_format` row in `control_meta`, from 1), upgraded by "The control database's upgrade" ([`../02-architecture.md`](../02-architecture.md) §5, §8). Later features (re-verification, sharing, public links) each add tables by a step, and the format number goes up by one with each:

| Table | Content |
|---|---|
| `web_sessions` | The hash of the web session token → the user, the login it was derived from (the login ID; for external login, the platform session ID as well), the name shown for the user (`WebSession.user.name`: the account's name, or the display name the external login gave, its account ID when it gave none; taken from the login at the redemption), the one-time code it was exchanged for, the instants it was established and expires. Indexed by user, by login and by platform session ID. The CSRF token is not stored (§2.2). The name is kept for this session only and deleted with it (sign-out, password change, expiry, `revoke-all`), nowhere else and never logged; a local account renamed meanwhile is shown by its old name until the session ends. It is stored because an external login lasts 10 minutes and the session 12 hours |
| `web_codes` | The hash of a one-time code → the user, that login (the login ID and the platform session ID), `code_challenge`, the expiry instant, whether it has been used |

Local mode has no control database: web sessions and one-time codes are only in the service process's memory, and are lost when the service restarts.

## 5. Endpoints

| Endpoint | Where | What it does |
|---|---|---|
| `GET /oauth/web?code_challenge=…` | The service origin | The login entry (§2.1) |
| `POST /web/session` | The viewer origin | Exchanges a one-time code for a web session (request body `{code, code_verifier}`; for local mode see [`03-local-access.md`](03-local-access.md)); returns `{"session": WebSession}`, in local mode with the short-lived token as well ([`03-local-access.md`](03-local-access.md) §2) |
| `GET /web/session` | The viewer origin | With a web session, returns `WebSession` (below); without one, answers 401 with the response body `{"error": {"code": "unauthenticated", …}, "login": "<login address>"}`, with no `login` in local mode |
| `POST /web/logout` | The viewer origin | Signs out (§2.3) |
| The rest of `/web/…` | The viewer origin | §3 |

**The answers of these checks on `/web`** (the body is `{"error": {...}}`; these error codes appear only on `/web/…` and are not in the contract's `ErrorCode`):

| Case | Status | `error.code` | `reason` | What the page does |
|---|---|---|---|---|
| A non-GET request without `Origin`, or not from the viewer origin (both modes) | 403 | `origin_mismatch` | — | Should not happen in normal use; shows an error |
| `X-CSRF-Token` missing or not matching the session | 403 | `csrf_mismatch` | — | Reads `GET /web/session` again for the current token, then resends once; usual when another tab obtained a new session and replaced the cookie |
| `POST /web/session`: the code is unknown or expired | 400 | `code_invalid` | `unknown`, `expired` | Drops the code and starts again from §2.1 step 1 |
| `POST /web/session`: `code_verifier` does not match | 400 | `code_invalid` | `verifier_mismatch` | As above |
| `POST /web/session`: the code's login has ended | 400 | `code_invalid` | `login_ended` | As above |
| `POST /web/session`: the code was already redeemed (the session from the first redemption is voided as well) | 400 | `code_used` | — | Shows "this code has already been used"; in local mode, also asks the person to check for other users on this machine ([`03-local-access.md`](03-local-access.md) §2) |
| The request's `Host` is not the viewer origin (server mode by [`01-origins.md`](01-origins.md) §1; locally, none of the three forms in [`03-local-access.md`](03-local-access.md) §1) | 421 | — (plain text) | — | Should not happen in normal use |
| No web session, or the session expired or was voided | 401 | `unauthenticated` | As for a user session | Goes to log in (§2.1) |

```ts
interface WebSession {
  user: { id: string; name: string };   // id: the user ID (u_…); name: the account name or the display name given by external login
  mode: "local" | "server";
  expires_at: Instant;                  // the expiry instant, not renewed
  csrf?: string;                        // server mode only: put in the X-CSRF-Token request header of every non-GET request
  /** The optional capabilities this deployment has turned on. Each item is added by the spec that defines it (such as sharing or public links); for now the array is empty. The viewer decides what to show only from this and mode, and ignores items it does not know. */
  features: string[];
  help_url?: string;                    // the help link the deployer configured (SAVESLOT_WEB_HELP_URL); absent when none is configured
}
```

**The viewer is trimmed by capability**: the same viewer runs on local, self-hosted and hosted deployments, and decides what to show only from `mode` and `features`, never by which deployment it is. What this deployment cannot do is not shown; where there is an equivalent way, the viewer offers it.
