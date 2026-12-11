---
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-service": minor
---

The authorization page can now switch accounts: "Use another account" ends the sign-in and starts a new one for the same request, which comes back to the consent page. `GET /oauth/authorize` reads `prompt`: `login` signs in again even when signed in, and shows the consent page only under a login that began after the request (`login_required` when the browser comes back without one), `none` shows no page and sends `login_required` or `consent_required` back to the client, `consent` and `select_account` show the consent page as before. A `login_hint` that is not the account signed in is said on the page, next to the switch, unless it holds a control or format character; it is not sent anywhere. Identity providers gain `endLogin`, which ends the browser's login as its sign-out does.
