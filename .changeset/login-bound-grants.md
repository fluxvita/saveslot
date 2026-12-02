---
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-daemon": minor
---

Server mode: authorization codes, device codes and grants record the login they came from, and for the external login its platform session (`login`, `login_sid`). The control database's tables upgrade at `server start` or `server init`: the control plane's to format 3 (an index of credentials by grant), the authorization server's to 4 (the source columns; every user session grant made before is voided, and the codes in flight are cleared, so the CLI signs in again once while connections are not affected), and the external login's to 2 (ended sessions recorded, a login's platform session required). With the external login, an identity assertion without `sid` is refused.
