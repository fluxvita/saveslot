---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

`server restore` with a control database older than the tenant's data no longer gives a connection back slots it was narrowed from. Where the control database may not have seen the connection's last change of range, the connection gets only the slots both sides have.
