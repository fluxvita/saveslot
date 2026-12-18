---
"@fluxvita/saveslot-daemon": patch
---

In server mode, the web viewer opened with no session starts the sign-in itself, as 02-sessions §2.1 says, instead of stopping on the "signed out" page until the person clicks "Sign in": someone already signed in on the service, or on the identity provider it signs in through, lands on the page without doing anything. A sign-in whose code could not be redeemed, a viewer the person signed out of, and local mode still stop on that page.
