---
"@fluxvita/saveslot-service": patch
---

Server mode: an authorization code redeemed while the account of its tenant is disabled no longer registers a connection instance or issues tokens. `POST /oauth/token` with `grant_type=authorization_code` checks the account as a refresh does: when the account is disabled, its tenant is no longer in the directory, or its user is unknown, it answers `invalid_grant` before the tenant is opened; the code is used up and its grant voided. A CLI sign-in's code and a device code were already refused for a disabled account.
