---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

Deleting a source no longer leaves a log that cannot be imported or rebuilt. On an entity whose table a schema change had rebuilt, 0.7.0-rc.0 could leave the change's checksum in force though the deletion cleared content from before the change: the export could not be imported, and once the deletion was carried out the log could not be replayed from empty either.
