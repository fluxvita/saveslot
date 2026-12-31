---
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

`saveslot server user disable` now ends every sign-in of the account: its sessions in the web viewer, the command line's and the console's, and what they asked to be confirmed. It says how many it ended. Before, they were only refused while the account was disabled, and good again once it was enabled, which since web sessions last up to 180 days could be weeks later. After `saveslot server user enable` the person signs in again, on the web and with `saveslot login`; a script that used a user session needs a new one. Connections are as before: refused while the account is disabled, good again after. Enabling an account that an earlier version disabled ends the sign-ins it still had.
