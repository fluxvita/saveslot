---
"@fluxvita/saveslot-server": patch
---

Authorizing an app whose callback page sends the browser on to another address (Cursor, and so Grok's agent; Muse) now gets back to the app. After "Authorize" or "Deny", an app with an `https` callback is reached through a short page that moves on by itself, with a "Continue" link, instead of a redirect the browser stopped, which left the page waiting and a second click answered "this page expired".
