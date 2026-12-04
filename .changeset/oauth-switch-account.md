---
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-server": minor
---

Authorization and device verification pages now show the signed-in account in a dedicated banner with a "Switch account" action (`POST` using the single-use form token). Switching accounts clears the browser's current login cookie on the server without revoking existing grants, preserves the original authorization or device verification `returnTo`, passes `prompt=login` to external identity providers, and hands off cross-origin login redirects via a meta-refresh page so `form-action` CSP never blocks them.
