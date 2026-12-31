---
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-contract-core": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-cli": minor
"@fluxvita/saveslot": minor
---

On a server, signing in to the web viewer lasts as long as it is used: it ends after 30 days without use, and at the latest 180 days after signing in, instead of after 12 hours. Signing out, a password change, disabling the account and `saveslot server web revoke-all` end it as before. The verified email address of a sign-in still counts for 12 hours only: after that, opening something shared with your address for the first time, or sharing with someone, asks you to sign in again; what you already opened stays open to you. A session there before the upgrade is renewed too, but its cookie still goes 12 hours after signing in, so you sign in once more.
