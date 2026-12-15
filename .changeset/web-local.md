---
"@fluxvita/saveslot-daemon": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-service": minor
---

The local service gives the web viewer's address: `POST /v1/web/open`, the user session's only (an app's token is refused with `insufficient_scope`), with a `path` on the viewer that can name no other host or scheme. The first call opens the viewer's own loopback listener, on `127.0.0.1` at a port the system gives and on `::1` at the same port when it can, until the service stops; every call issues a one-time code, valid 60 seconds, in the address after `#`. The listener serves the viewer's files and `/web/…` only: a request's `Host` must be `127.0.0.1`, `[::1]` or `localhost` with its port (421 otherwise), an `Origin` one of its three origins (403), and it answers no CORS. The page redeems the code once for a short-lived token, valid 12 hours, sent in `X-Web-Session`; a second redemption is refused and voids the token the first gave. Codes and tokens are only in the service's memory, and the service log has when and how each redemption ended, never a code or a token. In server mode, `POST /v1/web/open` answers the viewer's address with no code.
