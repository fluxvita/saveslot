---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-store-pglite": minor
"@fluxvita/saveslot-store-postgres": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-daemon": minor
---

The tenant storage format is 6. A store written by 0.1.0 to 0.3.x (format 5) is upgraded in place when this version first opens it: the kernel builds indexes from each table's schema (the time field of an event table, each group of duplicate keys, each reference field, the stretch end of a state table, and the record interval of version tables; a text value indexed by its SHA-256 through the function `saveslot_text_sha256` it creates), and timeless tables get a column `last_ver` for their default order. The wait grows with the data; local mode backs up first. Once upgraded, versions before 0.4.0 refuse the store when they open it, changing nothing: going back means putting back the backup made before the upgrade. Kernel: `STORAGE_FORMAT_VERSION` is 6; `UPGRADE_STEPS` holds the step from 5 to 6; `upgradePath` takes its steps explicitly; `physicalDefinitions` is exported.
