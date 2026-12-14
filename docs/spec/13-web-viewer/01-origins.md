# saveslot · Web viewer · 01 Origins and packaging

English · [简体中文](../../zh-CN/spec/13-web-viewer/01-origins.md)

## 1. Two origins

The viewer and the service's pages are **on different origins**.

| | The viewer origin | The service origin |
|---|---|---|
| What it is | Server mode: a separate host name configured by the deployer (`SAVESLOT_WEB_ORIGIN`, [`../06-cli.md`](../06-cli.md) 4.1). Local mode: a loopback port of its own ([`03-local-access.md`](03-local-access.md)) | The existing public address (in server mode `SAVESLOT_PUBLIC_URL`); in local mode the unix socket |
| Serves | The viewer's static files, `/web/…` | `/v1/…`, `/mcp`, `/oauth/…`, the login page, the authorization page, the device code verification page |
| Does not serve | `/v1`, `/mcp`, `/oauth`, the login page, the authorization page, the device code page | The viewer's static files, `/web/…` |

- One service process tells the two origins apart by `Host` (locally, by the listener). `Host` is taken from the request as it is, and `X-Forwarded-Host` is not read: a reverse proxy has to forward `Host` unchanged. With the viewer turned on, a request whose `Host` is neither of the two is refused (421), except `/health` and `/ready`, whatever their `Host` (container probes and load balancers often reach them by address); with it turned off, as before, `Host` is not looked at. With the viewer turned on, a request carrying more than one `Host` header (their names compared without case) is refused with 400, as RFC 9112 §3.2 requires, except `/health` and `/ready`: which of them names the origin is not for the service to guess, nor for a proxy in front of it to decide otherwise. The two origins must be different host names (or, locally, different ports); when they are configured the same, the service refuses to start. The two comparisons differ on purpose: the start's check compares host names with a trailing dot taken off, since `saveslot.example.com.` and `saveslot.example.com` are one name to DNS; a request's `Host` is compared with each origin's host and port after URL normalisation, which folds case and leaves out the scheme's default port but keeps a trailing dot, so a `Host` with a trailing dot is neither origin (421). The probes answer `GET` only: a load balancer checking with `HEAD` gets 404. An HTTP/1.1 request with no `Host` is answered 400 by the HTTP parser before any of this, the probes included; an HTTP/1.0 request with none is answered as usual for a probe, and 421 otherwise when the viewer is on.
- **Why they are apart**: on one origin, a script injected into the viewer could `fetch()` the service origin's pages directly (same origin, with the cookies), read the one-time form token on the authorization page or the device code page, and submit it for the user; it could also `window.open()` those pages, and a same-origin pop-up's page is controlled by the script that opened it. With two origins, the browser's same-origin policy stops this: the viewer's scripts cannot read the service origin's responses, and the viewer's cookie belongs only to its own host.
- The viewer cannot embed the service origin's pages in itself (the service origin's pages are always `frame-ancestors 'none'`); it can only navigate there as a whole page and be sent back.
- A hosted deployment already puts its own front end and the service on different host names; with the viewer turned off (§2), `SAVESLOT_WEB_ORIGIN` is not needed.

## 2. Packaging and the switch

- The viewer is built into static files and released with the service: the npm entry package and the container image both carry it, with the same version as the service ([`../02-architecture.md`](../02-architecture.md) §11).
- The setting `SAVESLOT_WEB` ([`../06-cli.md`](../06-cli.md) 4.1): off by default in server mode; when on, `SAVESLOT_WEB_ORIGIN` must be given too. When off, there is no viewer origin and `/web/…` does not exist. In local mode `saveslot open` turns it on when needed ([`03-local-access.md`](03-local-access.md)).
- When a hosted deployment turns it off and uses its own front end, that front end calls through `/v1` as it does now (`SAVESLOT_ALLOWED_ORIGINS` in [`../05-surfaces.md`](../05-surfaces.md) §13) and is not bound by this directory's web sessions; whether to adopt web sessions is the host's choice.
- All pages are client-side routes of one application; an Artifact's permanent link is `/artifacts/{id}` on the viewer origin, and it does not change with the title, the slot name or the revision number.
- **An Artifact's `link` in the contract** ([`../04-contract-types.md`](../04-contract-types.md) §10) is taken in this order: if `SAVESLOT_ARTIFACT_URL` is set ([`../06-cli.md`](../06-cli.md) 4.1), use it with `{id}` replaced by the Artifact ID; a hosted deployment uses it to point at its own front end. Otherwise, when the viewer is on, it is `SAVESLOT_WEB_ORIGIN` plus `/artifacts/{id}`. With neither, there is no `link`. Local mode gives no `link` (the loopback port can differ on each start, and opening needs a one-time code); MCP and the CLI write `saveslot open /artifacts/{id}` in its place.

## 3. Response headers

The viewer's pages:

- `Content-Security-Policy`: `default-src 'self'`; `script-src 'self'` (no inline scripts and no `eval`); `style-src 'self'`; `img-src 'self' data:`; `connect-src 'self'`; `frame-ancestors 'none'`; `form-action 'self'`; `base-uri 'none'`; `object-src 'none'`.
- `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`, `Cross-Origin-Opener-Policy: same-origin`.
- Static files with a build hash: `Cache-Control: public, max-age=31536000, immutable`; the entry page `index.html` has no hash and is `Cache-Control: no-cache`, so opening it after an upgrade gets the new version. Which files have a build hash is said by the build's manifest (Vite's `.vite/manifest.json`, under a hidden name and never served), never guessed from a file's name: only the files it lists are `immutable`; every other file, and `index.html` even when listed, is `no-cache`; with no manifest, or one not of its form, every file is `no-cache`. The manifest is read once, at start: new files need a restart; responses on `/web/…` are `Cache-Control: no-store` and `Cross-Origin-Resource-Policy: same-origin`.
- `style-src` does not include `'unsafe-inline'`: setting styles through the DOM's style interface (CSSOM) is not limited by it, but a `style` attribute string or an inline `<style>` cannot be written; check this when choosing chart and table components.
- **Static files during a rolling upgrade**: when processes of the old and new versions are behind the load balancer at the same time, a file the new entry page references may land on an old process and not be found (404). When the viewer fails to load its own files it reloads the whole page once; if it still fails, it says to try again later.

## 4. The boundary of rendering

- All user content shown on a page (the names and descriptions of slots, tables and fields, the values of records, an Artifact's title and text, query results) is shown as plain text; HTML, Markdown and links are not interpreted.
- No remote resource is loaded (fonts, images, icons, analytics scripts); the chart and table components are bundled with the application.
- An Artifact's blocks are drawn by the renderer, by the rules in [`../12-artifacts/02-blocks.md`](../12-artifacts/02-blocks.md).
