---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

`server restore` with a control database older than the tenant's data no longer gives a connection back access that was taken from it. Where the control database may not have seen a connection's last revocation or change of range, the connection stays revoked, or gets only the slots both sides have, also in a later restore of an older backup.
