---
"@fluxvita/saveslot-store-postgres": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-daemon": patch
---

Server mode: dropping an import's staging database, or the database an import replaced, no longer goes ahead on a decision a `server restore` may have overturned. Just before the drop, the tenant directory is read again on the control database connection it was first read on: if that connection broke meanwhile, or the directory names the database again, nothing is dropped (`discard_deferred`), the record is kept and the next opening tries again. A restore during a break of the server's control database connection could otherwise have had the tenant's restored database dropped.
