---
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-daemon": minor
---

Server mode keeps the web viewer's sessions in the control database: a group of tables of its own (`web_codes`, `web_sessions`, its format in `web_format`), made only in a deployment that turns the viewer on; nothing turns it on yet. A one-time code is bound to a login and the page's `code_challenge` and lasts 60 seconds; redeemed once with its verifier, it gives a 12-hour session. A second redemption is refused and deletes the session the first gave. A sign-out deletes the login's codes before it voids its grants and its web sessions after; an external login's web session carries the login's platform session ID, so a sign-out by that ID reaches it. A local password change deletes the user's codes and web sessions. `saveslot server web revoke-all` voids every web session and code, as after the control database is restored from a backup; the server's periodic sweep deletes expired ones too, and logs `web_sweep_failed` when it cannot.
