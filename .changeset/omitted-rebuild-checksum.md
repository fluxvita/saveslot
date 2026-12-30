---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot": patch
---

A log in which 0.7.0-rc.0 deleted a source can be imported and rebuilt again. On an entity whose table a schema change had rebuilt, such a deletion could leave the change's checksum in force though it cleared content from before the change: the export was refused on import and, once the deletion was carried out, the log could not be replayed from empty. The replay now takes the table without that checksum and notes it in the service log; a table that differs for any other reason still stops it.
