---
"@fluxvita/saveslot-contract-core": minor
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-daemon": minor
"@fluxvita/saveslot": minor
---

Restoring a tenant's storage from a backup no longer brings back access taken away after the backup. The anchor store, kept apart from the tenant's storage, now records each connection's latest state and slot range whenever a connection is revoked or its range changes, before the change is recorded in the log; opening a tenant corrects it from the log. The restore flow (`saveslot server restore`) compares it with the restored log and, before the tenant serves, revokes again the connections revoked after the backup and puts back the ranges changed after it, recorded by `system` with `trigger: "restore"`; a slot the restored log does not have is left out of the range, which may end empty (the connection then sees no slot until its range is changed). In the server mode the refresh tokens of every revoked connection are dropped again, and `saveslot server restore` lists, by name and ID, the connections it revoked again and those whose range it put back. `principal.revoked` gains the `system` writing with `trigger: "restore"`. Formats: the local anchor file (`control/anchor.json`) goes to format 2, upgraded by the first write after an upgrade; the control database's control plane tables go to format 4, adding one table, so upgrading a server stops every process once (`saveslot server start` or `server init` upgrades it). A local data directory restored together with its configuration directory (a whole-home system backup) still goes back as a whole: check `saveslot connections list` after such a restore.
