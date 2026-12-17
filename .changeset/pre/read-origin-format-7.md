---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-contract": minor
---

Storage format 7. A read record can carry a read origin, the Artifact a read was made for, given by the service and never by a caller. `reads.list` lists it and filters by it (`origin_artifact`). A store of format 6 is upgraded in place when it is opened: the step only adds a column to the read records, which stays empty on the reads already there. After this version has opened a store, 0.4 refuses it (`format_too_new`); going back means putting back the backup made before the upgrade.
