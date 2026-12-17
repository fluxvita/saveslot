---
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-daemon": minor
---

Server mode refuses a control database that has a group of tables this version does not know: a `<group>_format` row of a later version's group, whose rows this version would neither upgrade nor void on a sign-out or a password change. Every command that opens the control database (`server start`, `server init`, `server user …`, `server restore`, `server web revoke-all`) exits with code 5 before changing anything, naming the group and, when the group recorded it, the version to use. A group added from 0.5.0 on records the version that added it (`<group>_since`); the web viewer's records `web_since`.
