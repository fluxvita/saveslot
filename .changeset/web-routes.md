---
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-daemon": minor
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-contract-core": patch
"@fluxvita/saveslot-artifact": minor
---

Server mode answers the web viewer's routes when it is turned on; the setting that turns it on, and the viewer's own origin, come later. `GET /oauth/web?code_challenge=…` on the service origin signs a browser in through the identity provider and sends the whole page back to the viewer origin with a one-time code in the fragment. `POST /web/session` redeems the code with its verifier for a web session, kept in the `__Host-saveslot-web` cookie (12 hours, `HttpOnly`, `Secure`, `SameSite=Strict`); a session the browser had is voided. `GET /web/session` gives the session with its CSRF token, an HMAC of the session token that is not stored. `POST /web/logout` ends the login the session came from. The rest of `/web/…` runs the `/v1` route of the same path with a web session as the credential, for the operations a web session may call: the Artifact operations except `artifact.create`. Every non-GET request must come from the viewer origin and carry the CSRF token; an operation outside the set is `insufficient_scope` (`user_session`) before its idempotency record is looked up; a 401 names the login address and has no OAuth challenge. A web session's `artifact.update` or `artifact.restore` that changes the query part is `invalid_argument` (`queries_need_agent`). `artifact.get`'s revisions say whether each has the current revision's query part (`queries_same`). A web session authenticates as its user's user session does.

The identity provider interface has a new method, `endLoginById(user, login, now)`, which ends a login by its ID as `endLogin` ends a browser's; both built-in providers have it. `inLogin` now gives the login's name to show as well as its platform session ID, and web sessions record that name (in the web viewer's tables, format 1, which no release has made yet).
