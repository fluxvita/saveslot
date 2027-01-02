# @fluxvita/saveslot-store-pglite

## 0.7.3

### Patch Changes

- Updated dependencies [ae972cd]
- Updated dependencies [213162f]
- Updated dependencies [eb8f13c]
- Updated dependencies [b01ef47]
- Updated dependencies [33b2306]
- Updated dependencies [843e346]
- Updated dependencies [b01ef47]
- Updated dependencies [a293aed]
- Updated dependencies [d093e92]
- Updated dependencies [b206874]
- Updated dependencies [ebe2f90]
- Updated dependencies [49c3b37]
  - @fluxvita/saveslot-kernel@0.7.3

## 0.7.2

### Patch Changes

- Updated dependencies [87aed2e]
- Updated dependencies [e33823a]
- Updated dependencies [149c179]
- Updated dependencies [2cce8b7]
- Updated dependencies [a9f958d]
- Updated dependencies [e5de468]
- Updated dependencies [00d47bd]
- Updated dependencies [bd3ec38]
- Updated dependencies [59b7f52]
- Updated dependencies [503f4a6]
- Updated dependencies [a292fe9]
  - @fluxvita/saveslot-kernel@0.7.2

## 0.7.1

### Patch Changes

- @fluxvita/saveslot-kernel@0.7.1

## 0.7.0

### Patch Changes

- c70b132: A transaction in which a statement failed, and which then went back to a savepoint set before it, can commit. The stores refused it with `transaction_failed`, though the database had taken it on again. In server mode, users' databases first opened at the same moment could each try to make the application layer's role: those that came second did without the role until they were opened again. Now they use the one just made.
- Updated dependencies [af6ceb9]
- Updated dependencies [de30ac2]
- Updated dependencies [c70b132]
- Updated dependencies [e3d0cdd]
- Updated dependencies [a34ec3e]
- Updated dependencies [8d6fa48]
- Updated dependencies [e61a1d1]
- Updated dependencies [0c16d58]
- Updated dependencies [4d9ff4a]
- Updated dependencies [47398bd]
- Updated dependencies [1aa6180]
- Updated dependencies [631b6cd]
- Updated dependencies [c558de0]
- Updated dependencies [fa23ba5]
- Updated dependencies [3073c91]
- Updated dependencies [1ce4225]
- Updated dependencies [e3c31b6]
- Updated dependencies [101e7e4]
- Updated dependencies [e9a449c]
- Updated dependencies [731f134]
- Updated dependencies [daf59ba]
- Updated dependencies [7ef66c3]
- Updated dependencies [70a5997]
- Updated dependencies [5ac0e72]
- Updated dependencies [0e9625a]
- Updated dependencies [351ed97]
- Updated dependencies [3a0f5ae]
- Updated dependencies [9d59be5]
- Updated dependencies [b7f03a2]
- Updated dependencies [9d59be5]
- Updated dependencies [ee17615]
- Updated dependencies [0e028f4]
- Updated dependencies [602ae56]
- Updated dependencies [5ae64b3]
- Updated dependencies [5c7b1d3]
- Updated dependencies [53002d2]
- Updated dependencies [8680dd5]
- Updated dependencies [24e878e]
- Updated dependencies [81cb998]
- Updated dependencies [9cce964]
- Updated dependencies [e3c31b6]
- Updated dependencies [4dab32a]
- Updated dependencies [900c673]
- Updated dependencies [897b447]
- Updated dependencies [eb1c710]
- Updated dependencies [54087d4]
- Updated dependencies [2492a01]
- Updated dependencies [fb3f694]
- Updated dependencies [cee93b1]
- Updated dependencies [e61a1d1]
- Updated dependencies [1838e95]
- Updated dependencies [c70b132]
- Updated dependencies [28947e6]
- Updated dependencies [b998f06]
- Updated dependencies [3f29ca1]
- Updated dependencies [84fce15]
- Updated dependencies [2461310]
- Updated dependencies [3254a4b]
- Updated dependencies [96b2df6]
- Updated dependencies [e745430]
- Updated dependencies [74aace1]
- Updated dependencies [c3b8823]
- Updated dependencies [f5a3a12]
- Updated dependencies [351ed97]
- Updated dependencies [8c3db68]
- Updated dependencies [c35ace4]
- Updated dependencies [f269d62]
  - @fluxvita/saveslot-kernel@0.7.0

## 0.7.0-rc.1

### Patch Changes

- c70b132: A transaction in which a statement failed, and which then went back to a savepoint set before it, can commit. The stores refused it with `transaction_failed`, though the database had taken it on again. In server mode, users' databases first opened at the same moment could each try to make the application layer's role: those that came second did without the role until they were opened again. Now they use the one just made.
- Updated dependencies [c70b132]
- Updated dependencies [631b6cd]
- Updated dependencies [e3c31b6]
- Updated dependencies [e9a449c]
- Updated dependencies [0e9625a]
- Updated dependencies [351ed97]
- Updated dependencies [9d59be5]
- Updated dependencies [b7f03a2]
- Updated dependencies [9d59be5]
- Updated dependencies [53002d2]
- Updated dependencies [9cce964]
- Updated dependencies [e3c31b6]
- Updated dependencies [eb1c710]
- Updated dependencies [c70b132]
- Updated dependencies [28947e6]
- Updated dependencies [b998f06]
- Updated dependencies [e745430]
- Updated dependencies [351ed97]
- Updated dependencies [8c3db68]
- Updated dependencies [f269d62]
  - @fluxvita/saveslot-kernel@0.7.0-rc.1

## 0.7.0-rc.0

### Patch Changes

- Updated dependencies [de30ac2]
- Updated dependencies [e3d0cdd]
- Updated dependencies [a34ec3e]
- Updated dependencies [8d6fa48]
- Updated dependencies [e61a1d1]
- Updated dependencies [0c16d58]
- Updated dependencies [4d9ff4a]
- Updated dependencies [47398bd]
- Updated dependencies [1aa6180]
- Updated dependencies [c558de0]
- Updated dependencies [fa23ba5]
- Updated dependencies [3073c91]
- Updated dependencies [1ce4225]
- Updated dependencies [101e7e4]
- Updated dependencies [731f134]
- Updated dependencies [daf59ba]
- Updated dependencies [7ef66c3]
- Updated dependencies [70a5997]
- Updated dependencies [5ac0e72]
- Updated dependencies [3a0f5ae]
- Updated dependencies [ee17615]
- Updated dependencies [0e028f4]
- Updated dependencies [602ae56]
- Updated dependencies [5ae64b3]
- Updated dependencies [5c7b1d3]
- Updated dependencies [8680dd5]
- Updated dependencies [24e878e]
- Updated dependencies [81cb998]
- Updated dependencies [4dab32a]
- Updated dependencies [900c673]
- Updated dependencies [897b447]
- Updated dependencies [54087d4]
- Updated dependencies [2492a01]
- Updated dependencies [fb3f694]
- Updated dependencies [cee93b1]
- Updated dependencies [e61a1d1]
- Updated dependencies [1838e95]
- Updated dependencies [3f29ca1]
- Updated dependencies [84fce15]
- Updated dependencies [2461310]
- Updated dependencies [3254a4b]
- Updated dependencies [96b2df6]
- Updated dependencies [74aace1]
- Updated dependencies [c3b8823]
- Updated dependencies [f5a3a12]
- Updated dependencies [c35ace4]
  - @fluxvita/saveslot-kernel@0.7.0-rc.0

## 0.6.2

### Patch Changes

- 3b63573: `saveslot mcp`, the process each MCP host starts, takes less than half the memory it took and answers sooner: it loads only what it needs to forward to the local service and to start it, no longer the whole command line with the kernel and the storage.
- 14f3d80: **The product is written SaveSlot where people read it.** The command line's output and help, its errors, the MCP texts (the instructions, tool descriptions, receipts and refusals, the prompts, the rules a host's agent is given), the authorization and sign-in pages, and the web viewer's title now write SaveSlot. What is typed or matched stays lowercase: the command `saveslot`, the packages, `~/.saveslot` and its files, `SAVESLOT_*`, the scopes `saveslot.*`, the host entry named `saveslot` and the `## saveslot` section, and the `saveslot …:` tags of log lines.
- Updated dependencies [46b54a0]
- Updated dependencies [6d4407b]
- Updated dependencies [bdd71af]
- Updated dependencies [a147dba]
- Updated dependencies [ea5b253]
- Updated dependencies [9255fbc]
- Updated dependencies [f8310b3]
- Updated dependencies [ecef95a]
- Updated dependencies [9261335]
- Updated dependencies [c36def6]
- Updated dependencies [da0d301]
- Updated dependencies [3d7a867]
- Updated dependencies [c79532c]
- Updated dependencies [cf3c191]
- Updated dependencies [f30cf53]
- Updated dependencies [14f3d80]
- Updated dependencies [05a8a00]
- Updated dependencies [ee8ac7e]
- Updated dependencies [0143fdd]
- Updated dependencies [b4c6daf]
- Updated dependencies [8b12372]
- Updated dependencies [f4d3e52]
- Updated dependencies [dd6030d]
- Updated dependencies [5f48d8e]
- Updated dependencies [ce01dd0]
- Updated dependencies [2df4be3]
  - @fluxvita/saveslot-kernel@0.6.2

## 0.6.1

### Patch Changes

- Updated dependencies [f4fb3e2]
- Updated dependencies [4d810d1]
- Updated dependencies [48966ba]
- Updated dependencies [8386bf3]
- Updated dependencies [942039a]
- Updated dependencies [36d928b]
- Updated dependencies [69e7f1a]
- Updated dependencies [6483978]
- Updated dependencies [87cb0b5]
- Updated dependencies [dccbcf8]
- Updated dependencies [e9f8394]
- Updated dependencies [48aa5af]
- Updated dependencies [52ecabc]
- Updated dependencies [6c4854a]
- Updated dependencies [bc32e24]
- Updated dependencies [c507108]
- Updated dependencies [20754c5]
- Updated dependencies [fcb3d67]
- Updated dependencies [04995a1]
- Updated dependencies [204b719]
- Updated dependencies [4c04cb2]
- Updated dependencies [01e91ba]
- Updated dependencies [d05a41f]
  - @fluxvita/saveslot-kernel@0.6.1

## 0.6.0

### Patch Changes

- 64a1b65: In local mode, a service killed, or a machine that lost power, in the first moments of a start could leave an empty `postmaster.pid` in the data directory, and no start succeeded after that (`the saveslot service did not start (internal)`). No data was lost. The service now removes this file when it is empty, before the database starts and with the data directory's lock held, and records `empty_lock_file_removed` in its log. A file with content is not touched.
- 24dd25f: In local mode, the read records kept in memory are now written before every write transaction, in a transaction of their own. Before, only `write`, `resolve` and `reads.list` wrote them first: deletions, restores, imports, schema changes and the slot, policy and connection operations wrote their changes ahead of reads made before them. Server mode writes each read's record when it is made, and is unchanged.
- 7c69cb2: In server mode, a read's record written after a slot it read was deleted whole no longer brings the slot's IDs, or the `task` of a read of that slot alone, back into the read records: what belongs to the slot is left out, as the deletion would have cleared it. The deletion of a slot, whole or empty, waits at most 5 seconds for a read record being written, as for the drop of its tables.
- Updated dependencies [8e98aca]
- Updated dependencies [2b37113]
- Updated dependencies [8a60b26]
- Updated dependencies [a514343]
- Updated dependencies [b45848f]
- Updated dependencies [ba1826e]
- Updated dependencies [dc991f3]
- Updated dependencies [d528f56]
- Updated dependencies [765d384]
- Updated dependencies [57cfade]
- Updated dependencies [4a2fe2f]
- Updated dependencies [3ca7051]
- Updated dependencies [1b37163]
- Updated dependencies [bf5fe99]
- Updated dependencies [36156ed]
- Updated dependencies [4a6bd37]
- Updated dependencies [24afd87]
- Updated dependencies [ab1fdaf]
- Updated dependencies [c6fdeb2]
- Updated dependencies [24dd25f]
- Updated dependencies [a820791]
- Updated dependencies [e0b0069]
- Updated dependencies [3fcf2c6]
- Updated dependencies [8ee4f58]
- Updated dependencies [1398447]
- Updated dependencies [49a981c]
- Updated dependencies [7c69cb2]
- Updated dependencies [743f942]
- Updated dependencies [ea77697]
- Updated dependencies [273fcf4]
- Updated dependencies [ac9e8e9]
- Updated dependencies [bcb3257]
- Updated dependencies [48c7615]
- Updated dependencies [b942930]
- Updated dependencies [a965312]
- Updated dependencies [d1ef340]
- Updated dependencies [9c83dae]
- Updated dependencies [2471c46]
- Updated dependencies [6c1ab3a]
- Updated dependencies [15d3c43]
- Updated dependencies [1d89965]
- Updated dependencies [591bc7f]
- Updated dependencies [a5bb2e7]
  - @fluxvita/saveslot-kernel@0.6.0

## 0.6.0-rc.0

### Patch Changes

- 64a1b65: In local mode, a service killed, or a machine that lost power, in the first moments of a start could leave an empty `postmaster.pid` in the data directory, and no start succeeded after that (`the saveslot service did not start (internal)`). No data was lost. The service now removes this file when it is empty, before the database starts and with the data directory's lock held, and records `empty_lock_file_removed` in its log. A file with content is not touched.
- 24dd25f: In local mode, the read records kept in memory are now written before every write transaction, in a transaction of their own. Before, only `write`, `resolve` and `reads.list` wrote them first: deletions, restores, imports, schema changes and the slot, policy and connection operations wrote their changes ahead of reads made before them. Server mode writes each read's record when it is made, and is unchanged.
- 7c69cb2: In server mode, a read's record written after a slot it read was deleted whole no longer brings the slot's IDs, or the `task` of a read of that slot alone, back into the read records: what belongs to the slot is left out, as the deletion would have cleared it. The deletion of a slot, whole or empty, waits at most 5 seconds for a read record being written, as for the drop of its tables.
- Updated dependencies [8e98aca]
- Updated dependencies [2b37113]
- Updated dependencies [8a60b26]
- Updated dependencies [a514343]
- Updated dependencies [b45848f]
- Updated dependencies [ba1826e]
- Updated dependencies [dc991f3]
- Updated dependencies [d528f56]
- Updated dependencies [765d384]
- Updated dependencies [57cfade]
- Updated dependencies [4a2fe2f]
- Updated dependencies [3ca7051]
- Updated dependencies [1b37163]
- Updated dependencies [bf5fe99]
- Updated dependencies [36156ed]
- Updated dependencies [4a6bd37]
- Updated dependencies [24afd87]
- Updated dependencies [ab1fdaf]
- Updated dependencies [c6fdeb2]
- Updated dependencies [24dd25f]
- Updated dependencies [a820791]
- Updated dependencies [e0b0069]
- Updated dependencies [3fcf2c6]
- Updated dependencies [8ee4f58]
- Updated dependencies [1398447]
- Updated dependencies [49a981c]
- Updated dependencies [7c69cb2]
- Updated dependencies [743f942]
- Updated dependencies [ea77697]
- Updated dependencies [273fcf4]
- Updated dependencies [ac9e8e9]
- Updated dependencies [bcb3257]
- Updated dependencies [48c7615]
- Updated dependencies [b942930]
- Updated dependencies [a965312]
- Updated dependencies [d1ef340]
- Updated dependencies [9c83dae]
- Updated dependencies [2471c46]
- Updated dependencies [6c1ab3a]
- Updated dependencies [15d3c43]
- Updated dependencies [1d89965]
- Updated dependencies [591bc7f]
- Updated dependencies [a5bb2e7]
  - @fluxvita/saveslot-kernel@0.6.0-rc.0

## 0.5.4

### Patch Changes

- Updated dependencies [60dc762]
  - @fluxvita/saveslot-kernel@0.5.4

## 0.5.3

### Patch Changes

- Updated dependencies [bb4a1d7]
- Updated dependencies [bb4a1d7]
  - @fluxvita/saveslot-kernel@0.5.3

## 0.5.2

### Patch Changes

- Updated dependencies [3ddc7a4]
- Updated dependencies [03a9d4a]
- Updated dependencies [56fb91b]
- Updated dependencies [2b60bbe]
- Updated dependencies [4a2eecf]
  - @fluxvita/saveslot-kernel@0.5.2

## 0.5.1

### Patch Changes

- Updated dependencies [d3a8d55]
- Updated dependencies [f11192c]
- Updated dependencies [7e001a9]
- Updated dependencies [8c290d6]
- Updated dependencies [6084440]
- Updated dependencies [87abf32]
  - @fluxvita/saveslot-kernel@0.5.1

## 0.5.0

### Patch Changes

- Updated dependencies [9743982]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [f049b59]
- Updated dependencies [a4e4a26]
- Updated dependencies [8d71a1b]
- Updated dependencies [aec92ff]
- Updated dependencies [9d301b4]
- Updated dependencies [0f80661]
- Updated dependencies [aec92ff]
- Updated dependencies [9331085]
- Updated dependencies [0a01df3]
- Updated dependencies [4e24988]
- Updated dependencies [2000eb9]
- Updated dependencies [0fe0a7f]
- Updated dependencies [4e24988]
- Updated dependencies [240f579]
- Updated dependencies [eb50964]
- Updated dependencies [ccb0421]
- Updated dependencies [670f8af]
- Updated dependencies [a05173f]
- Updated dependencies [9116fe3]
- Updated dependencies [4e24988]
- Updated dependencies [e9d4e18]
- Updated dependencies [1b73876]
- Updated dependencies [69c5bcb]
- Updated dependencies [4e24988]
- Updated dependencies [7bf3a56]
- Updated dependencies [252fd58]
  - @fluxvita/saveslot-kernel@0.5.0

## 0.5.0-rc.2

### Patch Changes

- Updated dependencies [9d301b4]
  - @fluxvita/saveslot-kernel@0.5.0-rc.2

## 0.5.0-rc.1

### Patch Changes

- Updated dependencies [a4e4a26]
  - @fluxvita/saveslot-kernel@0.5.0-rc.1

## 0.5.0-rc.0

### Patch Changes

- Updated dependencies [9743982]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [f049b59]
- Updated dependencies [8d71a1b]
- Updated dependencies [aec92ff]
- Updated dependencies [0f80661]
- Updated dependencies [aec92ff]
- Updated dependencies [9331085]
- Updated dependencies [0a01df3]
- Updated dependencies [4e24988]
- Updated dependencies [2000eb9]
- Updated dependencies [0fe0a7f]
- Updated dependencies [4e24988]
- Updated dependencies [240f579]
- Updated dependencies [eb50964]
- Updated dependencies [ccb0421]
- Updated dependencies [670f8af]
- Updated dependencies [a05173f]
- Updated dependencies [9116fe3]
- Updated dependencies [4e24988]
- Updated dependencies [e9d4e18]
- Updated dependencies [1b73876]
- Updated dependencies [69c5bcb]
- Updated dependencies [4e24988]
- Updated dependencies [7bf3a56]
- Updated dependencies [252fd58]
  - @fluxvita/saveslot-kernel@0.5.0-rc.0

## 0.4.3

### Patch Changes

- Updated dependencies [9e1239f]
  - @fluxvita/saveslot-kernel@0.4.3

## 0.4.2

### Patch Changes

- Updated dependencies [8c54995]
- Updated dependencies [2220c25]
  - @fluxvita/saveslot-kernel@0.4.2

## 0.4.1

### Patch Changes

- Updated dependencies [8dd8a98]
- Updated dependencies [d108625]
- Updated dependencies [98d81c5]
  - @fluxvita/saveslot-kernel@0.4.1

## 0.4.0

### Minor Changes

- e258c51: Writing by `entity_key` no longer reads every entity of the table. Locating the entity that holds a key, and the `existing_keys` and `similar_keys` a receipt lists, now read a new kernel table of storage format 6, `entity_keys`: one row per entity of a state table that declares `entity_key`, with its key as the store holds it and where it was last written, indexed for a lookup by key and for the latest written keys. The answers are the same as before, in content and order: a key field a pending deletion lists still has no value, an entity none of whose key fields can be read is still left out of the keys listed, and an entity with no cell still comes last.
  
  `apply` keeps the table with `row_origins`; a switch recomputes where each entity was last written (and a rebuilt table's keys in the new version's shape); a removed slot's rows go with its tables. The key values are content: the table is listed among the plaintext residue and the tables the residue clean-up rewrites. Opening a store of format 5 builds the table and fills it in the upgrade to format 6, from `row_origins` and the stored key blocks, retired tables included; replay from an empty store gives the same rows.
- 303b0f7: The log's own tables are stored more compactly from storage format 6: `events` and `content` become `log_events` and `log_content`, an event header hash and a block checksum stored as 32 bytes instead of 64 hex characters, so a local home takes less space a row. A hash or checksum that is not 64 lowercase hex characters (only from damage or an old defect) is kept as its text in a column beside, never decoded: export writes the same bytes and `verify` reports the same as before. A tombstone clears both columns with the value.
  
  The upgrade of a format 5 store rewrites the log's tables and, in the same transaction, proves that nothing the log says changed: an event-by-event digest of the old and new tables, the whole `verify` of each with equal results (mismatches the store already had are carried over as they were), and every block a pending deletion lists still unreadable. It takes time in proportion to the log's size. The old tables are dropped in the same step in both modes. When the proof fails, the upgrade fails with `upgrade_failed`, the store stays at format 5, and the error carries what differed and at which event, without an SQLSTATE: `PgliteStoreError.mismatch` and `PostgresStoreError.mismatch` (`{ class, seq }`), the PostgreSQL backend's `upgrade_failed` event and the local service's log with `mismatch` and `seq`. Kernel: `UpgradeStepError` has `mismatch`; `hashText`, `hashParams` and `storedAsBytes` are exported; the backends' test option `formatUpgrade` takes `UpgradeStepSpec` (`upgradeStepOf`).
- 1793a55: The residue clean-up after a physical deletion can now be run and followed. The kernel's `runResidueCleanUp` cleans up the tombstones after the residue progress and moves the progress to the last of them only when the clean-up is done; not done, it is kept with its reason (and, for a wait that ran out, what held it) and tried again after a back-off of one minute, doubling, at most an hour, which `residueStatus` reads. The service's `cleanUpResidue` runs it and logs `residue_cleanup_not_done`. `purgeResidue` takes a `signal`: aborted, the step running finishes and the outcome is `stopped`. Both backends now clear the affected tables' statistics (`pg_clear_attribute_stats`) before `ANALYZE`, so that a table a deletion emptied keeps no old statistics. With a grant missing on PostgreSQL, no clean-up is done in place, and the documentation no longer says a rebuild takes its place.
  
  Two changes to types `@fluxvita/saveslot-store-postgres` exports since 0.3.0, not compatible: `ResidueMode`, when the clean-up cannot be done in place, is now `{ inPlace: false, missing }` instead of `{ rebuild: true, missing }` (the type moved to the kernel's storage port, and store-postgres exports it still); test `mode !== "in_place"` or `mode.inPlace === false`, not `mode.rebuild`. A clean-up asked while another runs on the same store now throws `PurgeRunningError` (code `purge_running`, from the kernel) instead of a plain `Error`; catch it by its class or its code. A clean-up on a store whose `residueMode` is not in place is now refused at its start with `PurgePermissionError`, step `grants`, `missing` listing what is missing, before any table is rewritten.
- 8262c91: The tenant storage format is 6. A store written by 0.1.0 to 0.3.x (format 5) is upgraded in place when this version first opens it: the kernel builds indexes from each table's schema (the time field of an event table, each group of duplicate keys, each reference field, the stretch end of a state table, and the record interval of version tables; a text value indexed by its SHA-256 through the function `saveslot_text_sha256` it creates), and timeless tables get a column `last_ver` for their default order. The wait grows with the data; local mode backs up first. Once upgraded, versions before 0.4.0 refuse the store when they open it, changing nothing: going back means putting back the backup made before the upgrade. Kernel: `STORAGE_FORMAT_VERSION` is 6; `UPGRADE_STEPS` holds the step from 5 to 6; `upgradePath` takes its steps explicitly; `physicalDefinitions` is exported.
- cdc3e02: In local mode, files a crash or a full disk leaves in the data directory (a storage format upgrade, a table rebuild or a residue clean-up killed half way) are now found and reported; saveslot still never deletes them. Each time the service opens the storage, before an upgrade's backup and space check and before any write, it compares the files of the database directory with those of the database's relations and writes the number and total size of the files that belong to none to `run/stray-files.json`. The upgrade's own room is counted without them. When the space is too little with such files there, the error names their number and size and points to `saveslot doctor`, and the service log's `failed` line adds `stray_files` and `stray_bytes`. `saveslot doctor` has a "stray files" item, read from that file, so it is checked also when the service is failed or not running: a reminder with their number and size, and, past 1% of the data directory or after an upgrade failed for want of space, how to reclaim them (put the backup back when it still matches the storage, the storage has not been opened since and the backup holds fewer of these files, export and import into a new home otherwise). A backup's `backup.json` records the stray files it holds. A comparison that fails is logged (`stray_files_not_compared`) and does not stop the start. `run/last-failure.json` keeps why the backup was not made (`backup`). The backend's `open` takes `onStrayFiles` (told the files, or nothing when they could not be compared, and the open's owner token), and `UpgradeAhead` carries `stray`.
- 6c39241: A storage format upgrade step (`UpgradeStep`) is a function given the step's transaction and the backend it runs on, `{ from, run(tx, ctx) }`, instead of a script of statements. Its transaction (`UpgradeTx`) sends one statement a call, by the extended query protocol; a statement controlling the transaction or the session is refused before it is sent (`refusedStatement`), and a change of transaction is found after each statement; either fails the step (`upgrade_failed`, with no SQLSTATE: `UpgradeStepError`). New exports: `UpgradeTx`, `UpgradeContext`, `UpgradeBackend`, `SqlUpgradeStep`, `sqlStep`, `runUpgradeStep`, `guardedTx`, `refusedStatement`, `UpgradeStepError`; `transactionControl` is removed. The backends' test option `formatUpgrade.steps` takes steps as lists of statements (`SqlUpgradeStep`). In local mode an upgrade failure carries a SQLSTATE only when the database refused the step.

### Patch Changes

- 1c95901: The residue clean-up after a physical deletion (`purgeResidue`) no longer reports done while deleted rows may still be in the database's files. On PostgreSQL it waits, before the tables are rewritten and again before `pg_statistic` is, until nothing that can still see the deleted rows is left: a transaction with an ID or a prepared transaction of any database, a snapshot of the same database, or a replication slot of any database, read by transaction ID from `pg_stat_activity`, `pg_prepared_xacts` and `pg_replication_slots`. It no longer reads anything the server says in words, so it works the same whatever language the server reports in, and a rewrite or `ANALYZE` PostgreSQL skips for want of a grant now throws `purge_permission` instead of going unnoticed. `PurgeOutcome`'s `dead_not_removable` is gone; `snapshot_timeout` now names the holders still keeping the wait (`holders`: a session's database and pid, a prepared transaction's database and GID, a slot's name and database, and when it began where the role can read it), and not done may also be `horizon_unreadable`, naming the view that could not be read and its SQLSTATE. PGlite drops its final check, which nothing there could fail.
- Updated dependencies [aba4a01]
- Updated dependencies [c800c9a]
- Updated dependencies [3e781dc]
- Updated dependencies [c97788f]
- Updated dependencies [50a8ef7]
- Updated dependencies [76c472b]
- Updated dependencies [0e88439]
- Updated dependencies [5beeba0]
- Updated dependencies [203e9c1]
- Updated dependencies [8e0eb8d]
- Updated dependencies [1cedb91]
- Updated dependencies [326df3a]
- Updated dependencies [bbb04a6]
- Updated dependencies [6bd1df2]
- Updated dependencies [7cf1406]
- Updated dependencies [e114473]
- Updated dependencies [fe4b46d]
- Updated dependencies [50a8ef7]
- Updated dependencies [50a8ef7]
- Updated dependencies [5575f1b]
- Updated dependencies [89217a5]
- Updated dependencies [f531e91]
- Updated dependencies [50a8ef7]
- Updated dependencies [ec3ee09]
- Updated dependencies [38b1395]
- Updated dependencies [e258c51]
- Updated dependencies [50a8ef7]
- Updated dependencies [74a9df2]
- Updated dependencies [8c748b6]
- Updated dependencies [3383f4a]
- Updated dependencies [470508d]
- Updated dependencies [f8a1333]
- Updated dependencies [8a1c8d7]
- Updated dependencies [8a1c8d7]
- Updated dependencies [8a1c8d7]
- Updated dependencies [303b0f7]
- Updated dependencies [f29f0a8]
- Updated dependencies [aa10b23]
- Updated dependencies [703c8d8]
- Updated dependencies [80165e7]
- Updated dependencies [83c18b3]
- Updated dependencies [0dc84dd]
- Updated dependencies [7302fc2]
- Updated dependencies [1793a55]
- Updated dependencies [1c95901]
- Updated dependencies [50ff83c]
- Updated dependencies [cc5d31d]
- Updated dependencies [1df5435]
- Updated dependencies [3d8622f]
- Updated dependencies [a7d2a63]
- Updated dependencies [75ffcc6]
- Updated dependencies [fbb7a5f]
- Updated dependencies [b8c6865]
- Updated dependencies [b8e949b]
- Updated dependencies [77966d2]
- Updated dependencies [8262c91]
- Updated dependencies [8dacc53]
- Updated dependencies [8dacc53]
- Updated dependencies [8dacc53]
- Updated dependencies [ee88b4c]
- Updated dependencies [0de0818]
- Updated dependencies [6c39241]
- Updated dependencies [cddfe1d]
- Updated dependencies [50a8ef7]
- Updated dependencies [e44f2b5]
- Updated dependencies [9b96a8f]
- Updated dependencies [63c534b]
- Updated dependencies [2d4483e]
  - @fluxvita/saveslot-kernel@0.4.0

## 0.4.0-rc.1

### Patch Changes

- Updated dependencies [76c472b]
- Updated dependencies [5575f1b]
- Updated dependencies [80165e7]
- Updated dependencies [cc5d31d]
- Updated dependencies [63c534b]
  - @fluxvita/saveslot-kernel@0.4.0-rc.1

## 0.4.0-rc.0

### Minor Changes

- e258c51: Writing by `entity_key` no longer reads every entity of the table. Locating the entity that holds a key, and the `existing_keys` and `similar_keys` a receipt lists, now read a new kernel table of storage format 6, `entity_keys`: one row per entity of a state table that declares `entity_key`, with its key as the store holds it and where it was last written, indexed for a lookup by key and for the latest written keys. The answers are the same as before, in content and order: a key field a pending deletion lists still has no value, an entity none of whose key fields can be read is still left out of the keys listed, and an entity with no cell still comes last.
  
  `apply` keeps the table with `row_origins`; a switch recomputes where each entity was last written (and a rebuilt table's keys in the new version's shape); a removed slot's rows go with its tables. The key values are content: the table is listed among the plaintext residue and the tables the residue clean-up rewrites. Opening a store of format 5 builds the table and fills it in the upgrade to format 6, from `row_origins` and the stored key blocks, retired tables included; replay from an empty store gives the same rows.
- 303b0f7: The log's own tables are stored more compactly from storage format 6: `events` and `content` become `log_events` and `log_content`, an event header hash and a block checksum stored as 32 bytes instead of 64 hex characters, so a local home takes less space a row. A hash or checksum that is not 64 lowercase hex characters (only from damage or an old defect) is kept as its text in a column beside, never decoded: export writes the same bytes and `verify` reports the same as before. A tombstone clears both columns with the value.
  
  The upgrade of a format 5 store rewrites the log's tables and, in the same transaction, proves that nothing the log says changed: an event-by-event digest of the old and new tables, the whole `verify` of each with equal results (mismatches the store already had are carried over as they were), and every block a pending deletion lists still unreadable. It takes time in proportion to the log's size. The old tables are dropped in the same step in both modes. When the proof fails, the upgrade fails with `upgrade_failed`, the store stays at format 5, and the error carries what differed and at which event, without an SQLSTATE: `PgliteStoreError.mismatch` and `PostgresStoreError.mismatch` (`{ class, seq }`), the PostgreSQL backend's `upgrade_failed` event and the local service's log with `mismatch` and `seq`. Kernel: `UpgradeStepError` has `mismatch`; `hashText`, `hashParams` and `storedAsBytes` are exported; the backends' test option `formatUpgrade` takes `UpgradeStepSpec` (`upgradeStepOf`).
- 1793a55: The residue clean-up after a physical deletion can now be run and followed. The kernel's `runResidueCleanUp` cleans up the tombstones after the residue progress and moves the progress to the last of them only when the clean-up is done; not done, it is kept with its reason (and, for a wait that ran out, what held it) and tried again after a back-off of one minute, doubling, at most an hour, which `residueStatus` reads. The service's `cleanUpResidue` runs it and logs `residue_cleanup_not_done`. `purgeResidue` takes a `signal`: aborted, the step running finishes and the outcome is `stopped`. Both backends now clear the affected tables' statistics (`pg_clear_attribute_stats`) before `ANALYZE`, so that a table a deletion emptied keeps no old statistics. With a grant missing on PostgreSQL, no clean-up is done in place, and the documentation no longer says a rebuild takes its place.
  
  Two changes to types `@fluxvita/saveslot-store-postgres` exports since 0.3.0, not compatible: `ResidueMode`, when the clean-up cannot be done in place, is now `{ inPlace: false, missing }` instead of `{ rebuild: true, missing }` (the type moved to the kernel's storage port, and store-postgres exports it still); test `mode !== "in_place"` or `mode.inPlace === false`, not `mode.rebuild`. A clean-up asked while another runs on the same store now throws `PurgeRunningError` (code `purge_running`, from the kernel) instead of a plain `Error`; catch it by its class or its code. A clean-up on a store whose `residueMode` is not in place is now refused at its start with `PurgePermissionError`, step `grants`, `missing` listing what is missing, before any table is rewritten.
- 8262c91: The tenant storage format is 6. A store written by 0.1.0 to 0.3.x (format 5) is upgraded in place when this version first opens it: the kernel builds indexes from each table's schema (the time field of an event table, each group of duplicate keys, each reference field, the stretch end of a state table, and the record interval of version tables; a text value indexed by its SHA-256 through the function `saveslot_text_sha256` it creates), and timeless tables get a column `last_ver` for their default order. The wait grows with the data; local mode backs up first. Once upgraded, versions before 0.4.0 refuse the store when they open it, changing nothing: going back means putting back the backup made before the upgrade. Kernel: `STORAGE_FORMAT_VERSION` is 6; `UPGRADE_STEPS` holds the step from 5 to 6; `upgradePath` takes its steps explicitly; `physicalDefinitions` is exported.
- cdc3e02: In local mode, files a crash or a full disk leaves in the data directory (a storage format upgrade, a table rebuild or a residue clean-up killed half way) are now found and reported; saveslot still never deletes them. Each time the service opens the storage, before an upgrade's backup and space check and before any write, it compares the files of the database directory with those of the database's relations and writes the number and total size of the files that belong to none to `run/stray-files.json`. The upgrade's own room is counted without them. When the space is too little with such files there, the error names their number and size and points to `saveslot doctor`, and the service log's `failed` line adds `stray_files` and `stray_bytes`. `saveslot doctor` has a "stray files" item, read from that file, so it is checked also when the service is failed or not running: a reminder with their number and size, and, past 1% of the data directory or after an upgrade failed for want of space, how to reclaim them (put the backup back when it still matches the storage, the storage has not been opened since and the backup holds fewer of these files, export and import into a new home otherwise). A backup's `backup.json` records the stray files it holds. A comparison that fails is logged (`stray_files_not_compared`) and does not stop the start. `run/last-failure.json` keeps why the backup was not made (`backup`). The backend's `open` takes `onStrayFiles` (told the files, or nothing when they could not be compared, and the open's owner token), and `UpgradeAhead` carries `stray`.
- 6c39241: A storage format upgrade step (`UpgradeStep`) is a function given the step's transaction and the backend it runs on, `{ from, run(tx, ctx) }`, instead of a script of statements. Its transaction (`UpgradeTx`) sends one statement a call, by the extended query protocol; a statement controlling the transaction or the session is refused before it is sent (`refusedStatement`), and a change of transaction is found after each statement; either fails the step (`upgrade_failed`, with no SQLSTATE: `UpgradeStepError`). New exports: `UpgradeTx`, `UpgradeContext`, `UpgradeBackend`, `SqlUpgradeStep`, `sqlStep`, `runUpgradeStep`, `guardedTx`, `refusedStatement`, `UpgradeStepError`; `transactionControl` is removed. The backends' test option `formatUpgrade.steps` takes steps as lists of statements (`SqlUpgradeStep`). In local mode an upgrade failure carries a SQLSTATE only when the database refused the step.

### Patch Changes

- 1c95901: The residue clean-up after a physical deletion (`purgeResidue`) no longer reports done while deleted rows may still be in the database's files. On PostgreSQL it waits, before the tables are rewritten and again before `pg_statistic` is, until nothing that can still see the deleted rows is left: a transaction with an ID or a prepared transaction of any database, a snapshot of the same database, or a replication slot of any database, read by transaction ID from `pg_stat_activity`, `pg_prepared_xacts` and `pg_replication_slots`. It no longer reads anything the server says in words, so it works the same whatever language the server reports in, and a rewrite or `ANALYZE` PostgreSQL skips for want of a grant now throws `purge_permission` instead of going unnoticed. `PurgeOutcome`'s `dead_not_removable` is gone; `snapshot_timeout` now names the holders still keeping the wait (`holders`: a session's database and pid, a prepared transaction's database and GID, a slot's name and database, and when it began where the role can read it), and not done may also be `horizon_unreadable`, naming the view that could not be read and its SQLSTATE. PGlite drops its final check, which nothing there could fail.
- Updated dependencies [3e781dc]
- Updated dependencies [c97788f]
- Updated dependencies [50a8ef7]
- Updated dependencies [0e88439]
- Updated dependencies [5beeba0]
- Updated dependencies [203e9c1]
- Updated dependencies [8e0eb8d]
- Updated dependencies [1cedb91]
- Updated dependencies [326df3a]
- Updated dependencies [bbb04a6]
- Updated dependencies [6bd1df2]
- Updated dependencies [7cf1406]
- Updated dependencies [e114473]
- Updated dependencies [fe4b46d]
- Updated dependencies [50a8ef7]
- Updated dependencies [50a8ef7]
- Updated dependencies [89217a5]
- Updated dependencies [f531e91]
- Updated dependencies [50a8ef7]
- Updated dependencies [ec3ee09]
- Updated dependencies [38b1395]
- Updated dependencies [e258c51]
- Updated dependencies [50a8ef7]
- Updated dependencies [74a9df2]
- Updated dependencies [8c748b6]
- Updated dependencies [3383f4a]
- Updated dependencies [470508d]
- Updated dependencies [f8a1333]
- Updated dependencies [8a1c8d7]
- Updated dependencies [8a1c8d7]
- Updated dependencies [8a1c8d7]
- Updated dependencies [303b0f7]
- Updated dependencies [f29f0a8]
- Updated dependencies [aa10b23]
- Updated dependencies [703c8d8]
- Updated dependencies [83c18b3]
- Updated dependencies [0dc84dd]
- Updated dependencies [7302fc2]
- Updated dependencies [1793a55]
- Updated dependencies [1c95901]
- Updated dependencies [50ff83c]
- Updated dependencies [1df5435]
- Updated dependencies [3d8622f]
- Updated dependencies [a7d2a63]
- Updated dependencies [75ffcc6]
- Updated dependencies [fbb7a5f]
- Updated dependencies [b8c6865]
- Updated dependencies [b8e949b]
- Updated dependencies [77966d2]
- Updated dependencies [8262c91]
- Updated dependencies [8dacc53]
- Updated dependencies [8dacc53]
- Updated dependencies [8dacc53]
- Updated dependencies [ee88b4c]
- Updated dependencies [0de0818]
- Updated dependencies [6c39241]
- Updated dependencies [cddfe1d]
- Updated dependencies [50a8ef7]
- Updated dependencies [e44f2b5]
- Updated dependencies [9b96a8f]
- Updated dependencies [2d4483e]
  - @fluxvita/saveslot-kernel@0.4.0-rc.0

## 0.3.0

### Patch Changes

- 876f4a9: On a Linux without glibc, such as Alpine, a command that takes the local home's lock (`init`, `start`, `stop`, `status`, `setup`) no longer ends in a stack trace: it says in one line that the lock cannot be taken on this platform and that macOS, or Linux with glibc, is needed, and exits with code 5. Commands that take no lock run as before.
- 8fd027c: The storage port's `purgeResidue(tables)` cleans up the residue a physical deletion leaves, in place, on both backends: the tables rewritten, the statistics and the write-ahead log, then a check. It answers whether it got done (`ok: false` with `dead_not_removable` or `snapshot_timeout` is no failure), and refuses a name that is not one of the tenant's tables. PGlite now runs with `wal_recycle=off`. A PostgreSQL store reports at open whether its role and instance allow the in-place clean-up (`residueMode`), and a step refused for want of a grant throws `purge_permission`. Nothing calls it yet: privacy deletion is not offered in this version.
- Updated dependencies [aded1b6]
- Updated dependencies [919a21e]
- Updated dependencies [3656884]
- Updated dependencies [a83edc8]
- Updated dependencies [72b2266]
- Updated dependencies [68abd35]
- Updated dependencies [d66b74f]
- Updated dependencies [b26c23a]
- Updated dependencies [8d23cf5]
- Updated dependencies [75bb9d1]
- Updated dependencies [d7497fe]
- Updated dependencies [24cb128]
- Updated dependencies [c4280d9]
- Updated dependencies [00e072f]
- Updated dependencies [8fd027c]
- Updated dependencies [5ecbe55]
- Updated dependencies [2d408da]
- Updated dependencies [f828f4d]
- Updated dependencies [098bdd3]
- Updated dependencies [13d4485]
- Updated dependencies [5f7c63f]
- Updated dependencies [a87354c]
- Updated dependencies [1e6fe07]
- Updated dependencies [b05cfa6]
- Updated dependencies [d149419]
- Updated dependencies [9549778]
- Updated dependencies [18df5ab]
- Updated dependencies [75bb9d1]
  - @fluxvita/saveslot-kernel@0.3.0

## 0.3.0-rc.1

### Patch Changes

- Updated dependencies [1e6fe07]
  - @fluxvita/saveslot-kernel@0.3.0-rc.1

## 0.3.0-rc.0

### Patch Changes

- 876f4a9: On a Linux without glibc, such as Alpine, a command that takes the local home's lock (`init`, `start`, `stop`, `status`, `setup`) no longer ends in a stack trace: it says in one line that the lock cannot be taken on this platform and that macOS, or Linux with glibc, is needed, and exits with code 5. Commands that take no lock run as before.
- 8fd027c: The storage port's `purgeResidue(tables)` cleans up the residue a physical deletion leaves, in place, on both backends: the tables rewritten, the statistics and the write-ahead log, then a check. It answers whether it got done (`ok: false` with `dead_not_removable` or `snapshot_timeout` is no failure), and refuses a name that is not one of the tenant's tables. PGlite now runs with `wal_recycle=off`. A PostgreSQL store reports at open whether its role and instance allow the in-place clean-up (`residueMode`), and a step refused for want of a grant throws `purge_permission`. Nothing calls it yet: privacy deletion is not offered in this version.
- Updated dependencies [919a21e]
- Updated dependencies [3656884]
- Updated dependencies [a83edc8]
- Updated dependencies [72b2266]
- Updated dependencies [68abd35]
- Updated dependencies [d66b74f]
- Updated dependencies [b26c23a]
- Updated dependencies [8d23cf5]
- Updated dependencies [75bb9d1]
- Updated dependencies [d7497fe]
- Updated dependencies [24cb128]
- Updated dependencies [c4280d9]
- Updated dependencies [00e072f]
- Updated dependencies [8fd027c]
- Updated dependencies [5ecbe55]
- Updated dependencies [2d408da]
- Updated dependencies [f828f4d]
- Updated dependencies [098bdd3]
- Updated dependencies [13d4485]
- Updated dependencies [5f7c63f]
- Updated dependencies [a87354c]
- Updated dependencies [b05cfa6]
- Updated dependencies [d149419]
- Updated dependencies [9549778]
- Updated dependencies [18df5ab]
- Updated dependencies [75bb9d1]
  - @fluxvita/saveslot-kernel@0.3.0-rc.0

## 0.2.2

### Patch Changes

- @fluxvita/saveslot-kernel@0.2.2

## 0.2.1

### Patch Changes

- @fluxvita/saveslot-kernel@0.2.1

## 0.2.0

### Minor Changes

- d5d9c8f: Before the local service upgrades a storage format in place, it backs the home's data up next to the home, as a home the version before can open; saveslot never removes it. A failed backup stops the upgrade at step `backup`, and `saveslot start` says what to do. It can be skipped with `upgrade.backup = false` or `saveslot start --no-upgrade-backup`.
- d5d9c8f: A query reads only the page it returns, instead of every matching row: the first page on event tables and on state tables read at a point, the first page of a state table read over an interval with no order asked for, and later pages where they can be. Large tables page much faster; the rows, their order, `total` and the pages are the same. A later page's position now carries `total`, so an earlier build does not read a position made by this one.
- d5d9c8f: A read by record time (`history`'s `as_of` and `changes`, a query's later pages) leaves out a value a pending deletion removed and marks it `partially_deleted`; a `changes` entry gains `partially_deleted` as a new optional field. Privacy deletion is not offered in this version, so no read has it yet.
- d5d9c8f: The `sources` reads give `total`: for a list, every source the filters take; for a search, every match, when every source the filters take fits in one call's scan (past that, no `total` is given and the next position says more may follow).
- d5d9c8f: A store whose storage format is older is upgraded in place when it is opened, step by step, and a store of a newer format than this version knows is refused (`format_too_new`; one too old to upgrade, `format_too_old`). No upgrade step exists yet. While an upgrade runs, the local service's `/health` says `starting` with the step, `saveslot mcp` answers each call `unavailable` naming it, and a failed upgrade is `upgrade_failed` with its step, after which `saveslot start` exits with code 5.

### Patch Changes

- d5d9c8f: A write recomputes a derived table only for the groups its rows were or are in, when the rule reads one event or timeless table on its own as a grouped or whole aggregate; other rules are recomputed whole as before. The derived rows are the same. A rule that fails on the data fails the write as `validation_failed` (`rule_eval_failed`) wherever it is evaluated.
- d5d9c8f: On a large store, writes and reads no longer spend time finding the latest restore or import by walking the whole log (0.6 s at a million events before); what they find is the same.
- d5d9c8f: Local mode is faster on large stores: the store gathers the database planner's statistics itself when they are stale (none of the user's content goes into them), a write's receipt no longer scans all stored content, and opening a store after a crash makes about half the file syncs it did.
- 7dd7cb1: `saveslot --version` and `saveslot --help` work on musl distributions such as Alpine. Before, every command exited with a stack trace there, because the addon behind local mode's writer lock, which has prebuilds for glibc only, was loaded when the command started; it is now loaded when a lock is first taken. Commands that take the lock still fail on musl.
- Updated dependencies [12c23c6]
- Updated dependencies [d5d9c8f]
- Updated dependencies [d5d9c8f]
- Updated dependencies [d5d9c8f]
- Updated dependencies [d5d9c8f]
- Updated dependencies [d5d9c8f]
- Updated dependencies [d5d9c8f]
- Updated dependencies [d5d9c8f]
- Updated dependencies [90ab30a]
- Updated dependencies [d5d9c8f]
- Updated dependencies [d5d9c8f]
- Updated dependencies [fc9a36e]
- Updated dependencies [3ae6e08]
- Updated dependencies [51f75c4]
- Updated dependencies [a7d57b0]
- Updated dependencies [9bf87e1]
- Updated dependencies [d5d9c8f]
- Updated dependencies [d5d9c8f]
- Updated dependencies [d5d9c8f]
- Updated dependencies [d5d9c8f]
- Updated dependencies [d2a3d6b]
  - @fluxvita/saveslot-kernel@0.2.0

## 0.2.0-rc.2

### Patch Changes

- @fluxvita/saveslot-kernel@0.2.0-rc.2

## 0.2.0-rc.1

### Patch Changes

- @fluxvita/saveslot-kernel@0.2.0-rc.1

## 0.2.0-rc.0

### Minor Changes

- d5d9c8f: Before the local service upgrades a storage format in place, it backs the home's data up next to the home, as a home the version before can open; saveslot never removes it. A failed backup stops the upgrade at step `backup`, and `saveslot start` says what to do. It can be skipped with `upgrade.backup = false` or `saveslot start --no-upgrade-backup`.
- d5d9c8f: A query reads only the page it returns, instead of every matching row: the first page on event tables and on state tables read at a point, the first page of a state table read over an interval with no order asked for, and later pages where they can be. Large tables page much faster; the rows, their order, `total` and the pages are the same. A later page's position now carries `total`, so an earlier build does not read a position made by this one.
- d5d9c8f: A read by record time (`history`'s `as_of` and `changes`, a query's later pages) leaves out a value a pending deletion removed and marks it `partially_deleted`; a `changes` entry gains `partially_deleted` as a new optional field. Privacy deletion is not offered in this version, so no read has it yet.
- d5d9c8f: The `sources` reads give `total`: for a list, every source the filters take; for a search, every match, when every source the filters take fits in one call's scan (past that, no `total` is given and the next position says more may follow).
- d5d9c8f: A store whose storage format is older is upgraded in place when it is opened, step by step, and a store of a newer format than this version knows is refused (`format_too_new`; one too old to upgrade, `format_too_old`). No upgrade step exists yet. While an upgrade runs, the local service's `/health` says `starting` with the step, `saveslot mcp` answers each call `unavailable` naming it, and a failed upgrade is `upgrade_failed` with its step, after which `saveslot start` exits with code 5.

### Patch Changes

- d5d9c8f: A write recomputes a derived table only for the groups its rows were or are in, when the rule reads one event or timeless table on its own as a grouped or whole aggregate; other rules are recomputed whole as before. The derived rows are the same. A rule that fails on the data fails the write as `validation_failed` (`rule_eval_failed`) wherever it is evaluated.
- d5d9c8f: On a large store, writes and reads no longer spend time finding the latest restore or import by walking the whole log (0.6 s at a million events before); what they find is the same.
- d5d9c8f: Local mode is faster on large stores: the store gathers the database planner's statistics itself when they are stale (none of the user's content goes into them), a write's receipt no longer scans all stored content, and opening a store after a crash makes about half the file syncs it did.
- 7dd7cb1: `saveslot --version` and `saveslot --help` work on musl distributions such as Alpine. Before, every command exited with a stack trace there, because the addon behind local mode's writer lock, which has prebuilds for glibc only, was loaded when the command started; it is now loaded when a lock is first taken. Commands that take the lock still fail on musl.
- Updated dependencies [12c23c6]
- Updated dependencies [d5d9c8f]
- Updated dependencies [d5d9c8f]
- Updated dependencies [d5d9c8f]
- Updated dependencies [d5d9c8f]
- Updated dependencies [d5d9c8f]
- Updated dependencies [d5d9c8f]
- Updated dependencies [d5d9c8f]
- Updated dependencies [90ab30a]
- Updated dependencies [d5d9c8f]
- Updated dependencies [d5d9c8f]
- Updated dependencies [fc9a36e]
- Updated dependencies [3ae6e08]
- Updated dependencies [51f75c4]
- Updated dependencies [a7d57b0]
- Updated dependencies [9bf87e1]
- Updated dependencies [d5d9c8f]
- Updated dependencies [d5d9c8f]
- Updated dependencies [d5d9c8f]
- Updated dependencies [d5d9c8f]
- Updated dependencies [d2a3d6b]
  - @fluxvita/saveslot-kernel@0.2.0-rc.0

## 0.1.0

### Patch Changes

- @fluxvita/saveslot-kernel@0.1.0

## 0.1.0-rc.0

### Patch Changes

- @fluxvita/saveslot-kernel@0.1.0-rc.0
