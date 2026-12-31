---
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-contract-core": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

On a server, signing in to the web viewer lasts as long as it is used: it ends after 30 days without use, and at the latest 180 days after signing in, instead of after 12 hours. Signing out, a password change and `saveslot server web revoke-all` end it as before, and disabling the account refuses it for as long as the account is disabled. The verified email address of a sign-in still counts for 12 hours only: after that, opening something shared with your address for the first time, or sharing with someone, asks you to sign in again; what you already opened stays open to you. A session there before the upgrade is renewed too, but its cookie still goes 12 hours after signing in, so you sign in once more.

For whoever runs a server with an external login: an account closed or signed out on the platform used to lose its web session within 12 hours in any case. Now it keeps it, up to 180 days, unless the platform's sign-out notice arrives; where none does, run `saveslot server user disable --subject <account ID>`. After going back to an earlier version, run `saveslot server web revoke-all`: that version would keep these sessions to the end they have and trust their verified addresses all that time.
