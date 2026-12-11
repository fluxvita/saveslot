---
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-daemon": minor
---

In server mode, an item only the user in person may confirm (its `user_session_only` is not empty, under the slot policy `undo_revoke_others: user_confirms`) now has a one-time confirmation page. The item's detail gives its address as `confirm_url`, and so does a write receipt for each new item of cause `other_writer`; showing the item again while the address is live gives the same address. The MCP text hands it to the user instead of the command. Local mode is unchanged.

`GET /confirm/{token}` sends a browser that is not signed in to the same login as the authorization page; the login's `return_to` carries an opaque handle, never the token. Signed in as the account the token belongs to, the page shows the item as `pending_show` gives it (the value in effect, the proposal or candidates, whose values confirming would remove, the connection that asked and the writer), with the decisions of `user_session_only`, `reject` where the item takes it, and Decline. `POST /confirm/{token}` takes the choice with a one-time form token and the login page's `Origin` check, refuses a submission within 1 second of the page being shown without using the token, and otherwise uses the token once: Decline does nothing, a choice is resolved with the user's session against the `item_ver` the token is bound to, and when the item changed a new token for its new version is issued and the page shown again. Another account's user is told only that the link belongs to another account. The pages carry the login page's headers and `Cross-Origin-Opener-Policy: same-origin`. A token is 128 bits, valid for 10 minutes and once, and the control database keeps only its hash; the request log names the routes, never their paths.

This changes the control database's remote authorization tables to format 5 (`oauth_format`): `confirmations` is added, empty. The upgrade is stop-all, as every change of the control database's formats: stop every process, then `saveslot server start` or `saveslot server init` upgrades it; no row is deleted. An earlier version refuses format 5.
