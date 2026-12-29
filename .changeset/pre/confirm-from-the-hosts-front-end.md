---
"@fluxvita/saveslot": minor
"@fluxvita/saveslot-cli": minor
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-daemon": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-service": minor
---

**A deployer's own front end needs a change before this upgrade.** In server mode, a user session exchanged for an identity assertion (a console session) no longer issues a connection, widens a connection's slot range, changes a slot's policy or exports directly. The server records the operation and answers 403 `reverification_required`, as it does for the web viewer, and the person confirms it on the service's own page or with `saveslot approve`. A front end that does not know this answer sees these four fail, and nothing is carried out.

- What the front end has to do: on 403 `reverification_required`, send the person to `confirm_url` (an export is confirmed on the command line only), then ask `GET /v1/confirmations/{pending}` how it ended and read the data again. A new connection's token is shown on the confirmation page and is not given to the front end.
- A console session cannot approve what waits: `POST /v1/confirmations/{id}/approve` answers 403 `insufficient_scope` with `required_scope: "cli_session"`. It can list, look up and reject.
- What it asked for ends with the platform session: a logout notice voids it, and the console session being replaced does not. To have the person sign in again, do so within the same platform session.
- `SAVESLOT_HOST_RETURN_URL` (optional, the same in every process) is where the confirmation page links back to.
- A user session signed in on the command line does these operations directly, as before. `GET /v1/confirmations` gives `from` for each: `viewer` or `console`; `saveslot approve` shows it.
