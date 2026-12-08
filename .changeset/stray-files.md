---
"@fluxvita/saveslot-store-pglite": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-daemon": minor
---

In local mode, files a crash or a full disk leaves in the data directory (a storage format upgrade, a table rebuild or a residue clean-up killed half way) are now found and reported; saveslot still never deletes them. Each time the service opens the storage, before an upgrade's backup and space check and before any write, it compares the files of the database directory with those of the database's relations and writes the number and total size of the files that belong to none to `run/stray-files.json`. The upgrade's own room is counted without them. When the space is too little with such files there, the error names their number and size and points to `saveslot doctor`, and the service log's `failed` line adds `stray_files` and `stray_bytes`. `saveslot doctor` has a "stray files" item, read from that file, so it is checked also when the service is failed or not running: a reminder with their number and size, and, past 1% of the data directory or after an upgrade failed for want of space, how to reclaim them (put the backup back when it still matches the storage, export and import into a new home otherwise). `run/last-failure.json` keeps why the backup was not made (`backup`). The backend's `open` takes `onStrayFiles`, and `UpgradeAhead` carries `stray`.
