---
"@fluxvita/saveslot": minor
"@fluxvita/saveslot-cli": minor
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-daemon": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-service": minor
---

A deployer's own front end can connect an agent without the confirmation page soon after the person signed in. In server mode, a console session's `connections.issue` is carried out directly, with the new token in the answer, when the person signed in no more than `SAVESLOT_RECENT_LOGIN_SECONDS` ago (600 by default), the scopes are among the default ones, the slots are listed rather than all, and no more than 3 have been issued for that signing in. Any other is confirmed as before.

- The identity assertion has to carry `auth_time`, the instant the person last signed in interactively. Without it every connection is confirmed.
- `connections.list` marks such a connection `issued_via: "recent_login"`, and `saveslot connection list` says so.
- Such a connection stays when the person signs out; only revoking it ends it. A script injected into the front end could use this to connect agents of its own within the limits above. Set `SAVESLOT_RECENT_LOGIN_SECONDS=0` to have every connection confirmed. The setting must be the same in every process.
