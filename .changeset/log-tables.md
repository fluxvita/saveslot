---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-store-pglite": minor
"@fluxvita/saveslot-store-postgres": minor
"@fluxvita/saveslot-daemon": minor
---

The log's own tables are stored more compactly from storage format 6: `events` and `content` become `log_events` and `log_content`, an event header hash and a block checksum stored as 32 bytes instead of 64 hex characters, so a local home takes less space a row. A hash or checksum that is not 64 lowercase hex characters (only from damage or an old defect) is kept as its text in a column beside, never decoded: export writes the same bytes and `verify` reports the same as before. A tombstone clears both columns with the value.

The upgrade of a format 5 store rewrites the log's tables and, in the same transaction, proves that nothing the log says changed: an event-by-event digest of the old and new tables, the whole `verify` of each with equal results (mismatches the store already had are carried over as they were), and every block a pending deletion lists still unreadable. It takes time in proportion to the log's size. The old tables are dropped in the same step in both modes. When the proof fails, the upgrade fails with `upgrade_failed`, the store stays at format 5, and the error carries what differed and at which event, without an SQLSTATE: `PgliteStoreError.mismatch` and `PostgresStoreError.mismatch` (`{ class, seq }`), the PostgreSQL backend's `upgrade_failed` event and the local service's log with `mismatch` and `seq`. Kernel: `UpgradeStepError` has `mismatch`; `hashText`, `hashParams` and `storedAsBytes` are exported; the backends' test option `formatUpgrade` takes `UpgradeStepSpec` (`upgradeStepOf`).
