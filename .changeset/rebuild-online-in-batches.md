---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-contract-core": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-cli": minor
"@fluxvita/saveslot-daemon": minor
---

A confirmed schema change that rebuilds a table already written to no longer pauses saveslot. The new version is built in batches in the background while reads and writes go on, rows changed meanwhile are converted again, and one short transaction switches to it. A write the new version could not hold is refused at once (`validation_failed`, detail `migrate_failed` with `path` and a `reason`, and the migration it waits on). A failed build records why (`cause`), and its event `schema.migration_failed` is then at version 2. In server mode the builds are advanced by one process at a time per tenant and migration, recorded in the control database (control format 5); 0.3 refuses to start on it. The storage format becomes 6, adding the build state tables.
