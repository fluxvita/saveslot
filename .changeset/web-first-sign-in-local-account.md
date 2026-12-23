---
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-daemon": patch
---

On a self-hosted server with local accounts, the first sign-in to the web viewer no longer stops on the password page. The person was signed in, but some browsers, Chrome and Safari among them, blocked the way on to the viewer's origin, and the viewer had to be opened again. The login page now answers that sign-in with a page that moves on by itself, with a link for a browser that does not; its content security policy is as it was.
