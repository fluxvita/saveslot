---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

Deleting a source no longer leaves a log that cannot be imported or rebuilt. On an entity written over a constant a schema change had filled in, by a release up to 0.7.0-rc.0, a deletion also gives that write its days again; when the table had been rebuilt by a schema change since, the export could not be imported, and once the deletion was carried out the log could not be replayed from empty either.
