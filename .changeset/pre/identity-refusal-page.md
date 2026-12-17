---
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-daemon": patch
---

A sign-in refused on the identity provider's own paths (such as `/oauth/identity/callback` with an expired or already used state) now shows a page the person can read, in their browser's language, saying what to do next, instead of an empty error page. The authorization page, the device code page, the confirmation page and the web viewer's sign-in give the same page when the identity provider refuses to begin a sign-in. The status, headers and cookies are unchanged, and the page still does not say which check failed. These paths now write a request line too, as every other request does (route names `oauth.identity_callback`, `oauth.identity_logout`, `oauth.identity_client`, `account.login` and `account.logout`), so a refused sign-in can be found in the service log.
