# saveslot · Web viewer · 03 Local access

English · [简体中文](../../zh-CN/spec/13-web-viewer/03-local-access.md)

## 1. The loopback listener

The local service listens only on a unix socket, one of the reasons being "a browser cannot reach it" ([`../06-cli.md`](../06-cli.md) section 2). The web viewer needs a browser to reach it; this is a **deliberate change** to that reason, under narrower constraints:

- The viewer uses **a loopback listener of its own**, not the same port as the loopback TCP for hosts that must be given a URL (4.9, which serves `/mcp`).
- It starts listening only the first time the user runs `saveslot open`, and keeps listening until the service stops. The port is assigned by the system on `127.0.0.1` and may differ each time the service starts; the same port is then bound on `::1` as well, and when that fails only `127.0.0.1` is used. The address given to the browser is always written `127.0.0.1`.
- **It serves only the viewer's static files and `/web/…`**; it takes no `/v1` and no `/mcp`. The CLI and `saveslot mcp` still go through the unix socket.
- `Host` is accepted only as `127.0.0.1:<port>`, `[::1]:<port>` or `localhost:<port>` (for an absolute-form target, its authority, which wins over `Host`; one with another scheme, user information, an empty authority, or that is no valid URL is refused with 400, a path that begins `//` is not found (404), as in server mode, [`01-origins.md`](01-origins.md) §1); `Origin`, when present, must be one of these three; a non-GET request must carry `Origin` and is refused without it, as in server mode; anything else is always refused (against DNS rebinding; the answers are in [`02-sessions.md`](02-sessions.md) §5).

## 2. The one-time code and the short-lived token

Local mode **uses no cookie**: web pages on different ports of 127.0.0.1 are the same site, cookies are not separated by port, and `SameSite` does not keep out other services on this machine (development servers and the like).

1. `saveslot open [<path>]` calls `POST /v1/web/open` over the unix socket with the user session ([`../05-surfaces.md`](../05-surfaces.md) section 15): the service opens the loopback listener when needed, issues a **one-time code**, and returns `{url, expires_at}`, where `url` is `http://127.0.0.1:<port><path>#code=<one-time code>`. The CLI opens it in the browser with a system command (the code is in the fragment, so it does not reach the access log or `Referer`).
2. The page exchanges the one-time code for a **short-lived token** (`POST /web/session`, request body `{code}`, answered `{"session": WebSession, "token": "<short-lived token>"}`, 02-sessions §5): a one-time code can be used only once and expires within 60 seconds; once it is redeemed, the page removes the fragment at once with `history.replaceState`. When the same code is redeemed a second time, besides refusing, the token obtained with it the first time is voided; so the page redeems once and never retries, and on failure asks the person to run `saveslot open` again.
3. The short-lived token is kept only in the page's memory and is sent in the `X-Web-Session` request header (not `Authorization`, consistent with [`02-sessions.md`](02-sessions.md) §3); non-GET requests are also checked for `Origin`. The token is valid for 12 hours and is not renewed; reloading the page or opening a new tab needs `saveslot open` to be run again.
4. Codes and tokens are all random numbers of at least 128 bits, only in the service process's memory, and are lost when the service restarts. A code's hash, and nothing else, is kept for 12 hours past its expiry, redeemed or not: a late redemption is answered `code_invalid` (`expired`), or `code_used` once redeemed, rather than `unknown`.

`saveslot open` can only use the user session; it refuses when `SAVESLOT_TOKEN` is set, as `connect` does ([`../06-cli.md`](../06-cli.md) 8.2).

**Redemption race**: the CLI opens the browser with a system command, so the URL appears in that command's process arguments; on Linux, if the browser is started by this very command, the URL stays in the arguments of the browser's main process. Other system users on this machine can see process arguments, and they can connect to the loopback port too ([`../06-cli.md`](../06-cli.md) 8.1 "for them the token is the only line of defense left"). So until the code expires, there is a window in which another local user can redeem it first. Therefore:

- the code's lifetime is short;
- after someone redeems it first, the legitimate user's redemption is the "second redemption": the service at the same time voids the token redeemed first, and the page states "this code has already been used", suggesting running `saveslot open` again and checking whether other users are on this machine;
- the service records every redemption in the local service log;
- on a multi-user machine, `saveslot open --print` only prints the address, to be pasted into a browser that is already open, so the address appears in no process arguments.

## 3. How it differs from server mode

- Authentication is the short-lived token in the `X-Web-Session` request header; there is no cookie, no CSRF token and no `code_verifier`; `Origin` is checked against the loopback origin.
- `WebSession.user.name` is the name of the system user the service runs as, or the user ID when it has none; `mode` is `local` and there is no `csrf`. Without a token, `GET /web/session` answers 401 with no `login`.
- A short-lived token lasts no longer than what it came from:
  - It is tied to the user session that asked for its code. Once that session is replaced (`saveslot init --rotate-session`), every token from it is refused. The session can be replaced only while the service is stopped, and tokens live only in its memory, so this does not trigger today; it guards what may change later.
  - An import that replaced the tenant's data forgets every token and every code, redeemed or not, as a restart does; a code redeemed after it is answered `code_invalid` (`unknown`).
  - Each request with a token checks that the user is still there and not disabled, as the user session's authentication does; otherwise it is refused (401).
- `POST /web/logout` voids this short-lived token and answers 204; it ends no other token and nothing else, and the user session is not touched.
- There is no `Saveslot-Call` response header (local mode does not carry it, [`../05-surfaces.md`](../05-surfaces.md) section 13).
- There is no login page: the user session is already on this machine.
- There is no public address: sharing an Artifact with other accounts and public links are not provided.
- Local evaluations queue in the same line as writes; an Artifact page refreshes with the data as in server mode ([`02-sessions.md`](02-sessions.md) §3.1), and checks at no fixed interval but the hourly one ([`../12-artifacts/03-evaluation.md`](../12-artifacts/03-evaluation.md) §7).
