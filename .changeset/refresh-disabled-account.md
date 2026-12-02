---
"@fluxvita/saveslot-service": patch
---

Server mode: while an account is disabled, the refresh tokens of its connection instances no longer exchange for new tokens. `POST /oauth/token` with `grant_type=refresh_token` answers `invalid_grant` before anything is written, as it already did for a CLI sign-in; the grant and the refresh token are kept, so the same refresh token works again once the account is enabled. A tenant no longer in the directory is refused the same way. `OAuthDeps.identity` now also takes `userState`.
