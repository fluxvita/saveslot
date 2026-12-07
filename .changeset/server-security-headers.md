---
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-daemon": minor
---

Server mode sends a baseline set of security headers on every response, success or error, redirect or 404: `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`; a response that is not a page also carries `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`, and a page `X-Frame-Options: DENY` (with `frame-ancestors 'none'` when it has no policy of its own). A header a route sets itself is kept, so the authorization page's policy is unchanged. The new setting `SAVESLOT_HSTS` (for example `max-age=31536000; includeSubDomains`) adds `Strict-Transport-Security` to every response; unset, none is sent, and it is refused with a public address of `http://`. The server package exports `addSecurityHeaders`.
