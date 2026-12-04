# @fluxvita/saveslot-store-postgres

## 0.3.0

### Minor Changes

- 8d23cf5: Server mode with more than one process: a read whose snapshot still saw a slot another process removed, and that found one of the slot's physical tables gone, is no longer answered `internal`; any other table not there still is, its relation named in the log. It is done once more on a new snapshot when nothing has been given yet, and answered by the slot removed (for a query on its table, `unknown_table`); meeting it again, `unavailable` (`busy`). Removing a slot waits at most 5 seconds in all to drop its tables while reads on other processes use them, each statement bounded by what is left; past that the removal is given up with nothing changed, and answered `unavailable` (`busy`, `retry_after` 1). Logged as `tenant_table_gone` (with the relation) and `tenant_drop_waited`. The store times the bound (`Tx.execBounded`, PostgreSQL's), not the kernel; a replay or an import drops as it always did.
- 5f7c63f: Server mode: an import holds its tenant across processes. Step ④ seals the target database (`PostgresTenantStore.seal`, a write under the tenant's lock that checks the log holds the genesis event only): from then on a write of the tenant from any process is refused (`unavailable`, `importing`), one waiting on the lock included. Before step ①, the import takes the tenant's holder lock on a control database connection of its own and writes `tenants.import_holder`; another process's import is `rate_limited` (`busy`), and a use of the tenant elsewhere reads the mark and gets `importing` while the lock is held. When the import's process ended midway, the next use takes the lock, finishes or rolls the import back by the re-entry rules, lifts the seal, and clears the mark last. A staging database is dropped on opening only with no holder; the database a swap replaced no longer pushes the high water when closed. Each import uses one more connection to the control database. The kernel's `TenantStore` port gains the optional `seal` and `unseal`, `abortImportOnOpen` an optional `unseal`, `TenantPool` the `holders` option, and `TenantEntry` `importHolder`; `controlImportHolders` and `holderLockKey` are added. An import whose holder connection goes away while its process lives stops before its seal and its swap (`ImportHoldLost`): it confirms its hold on that connection right before ④ and swaps in the same transaction as the confirmation. ①'s staging database and ④'s marker are written on that connection too, each in a transaction with the confirmation, and ⑤ swaps in only the import's own staging database. An import that fails leaving ④'s marker or a seal behind keeps its mark and releases the lock, so that the next use in any process finishes it; a hold clears only its own mark (`ImportHold.clear` takes the import ID). An opening that would take up the anchor's import marker or lift a seal takes the holder lock first and reads the directory row again under it. An opening lifts a seal that neither the anchor's import marker nor a holder's mark accounts for (`tenant_seal_lifted`), and an open tenant whose write was refused as sealed with no holder's mark is opened again by the next use (`tenant_reopened`, reason `sealed`). `swapInStagingIn`, `setStagingIn` and `controlAnchorsOn` are added. The connection a process opens to finish an import or lift a seal is one at a time in a process, another tenant to finish meanwhile answered `unavailable` (`importing`): the connection budget counts 6 fixed connections per process, not 4: one control database connection and one tenant database connection for finishing. A seal is lifted only by the import ID it records: the kernel's `TenantStore.unseal` takes the import ID (PGlite implements neither `seal` nor `unseal`), and `seal` replaces a seal already there with its own ID. A finisher writes the anchor's markers on its holder connection, each in one transaction with a check that it still holds the lock, and confirms the lock before each lift of a seal, as an import taking up an earlier one does; holder connections turn `idle_session_timeout` off.

### Patch Changes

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

### Minor Changes

- 8d23cf5: Server mode with more than one process: a read whose snapshot still saw a slot another process removed, and that found one of the slot's physical tables gone, is no longer answered `internal`; any other table not there still is, its relation named in the log. It is done once more on a new snapshot when nothing has been given yet, and answered by the slot removed (for a query on its table, `unknown_table`); meeting it again, `unavailable` (`busy`). Removing a slot waits at most 5 seconds in all to drop its tables while reads on other processes use them, each statement bounded by what is left; past that the removal is given up with nothing changed, and answered `unavailable` (`busy`, `retry_after` 1). Logged as `tenant_table_gone` (with the relation) and `tenant_drop_waited`. The store times the bound (`Tx.execBounded`, PostgreSQL's), not the kernel; a replay or an import drops as it always did.
- 5f7c63f: Server mode: an import holds its tenant across processes. Step ④ seals the target database (`PostgresTenantStore.seal`, a write under the tenant's lock that checks the log holds the genesis event only): from then on a write of the tenant from any process is refused (`unavailable`, `importing`), one waiting on the lock included. Before step ①, the import takes the tenant's holder lock on a control database connection of its own and writes `tenants.import_holder`; another process's import is `rate_limited` (`busy`), and a use of the tenant elsewhere reads the mark and gets `importing` while the lock is held. When the import's process ended midway, the next use takes the lock, finishes or rolls the import back by the re-entry rules, lifts the seal, and clears the mark last. A staging database is dropped on opening only with no holder; the database a swap replaced no longer pushes the high water when closed. Each import uses one more connection to the control database. The kernel's `TenantStore` port gains the optional `seal` and `unseal`, `abortImportOnOpen` an optional `unseal`, `TenantPool` the `holders` option, and `TenantEntry` `importHolder`; `controlImportHolders` and `holderLockKey` are added. An import whose holder connection goes away while its process lives stops before its seal and its swap (`ImportHoldLost`): it confirms its hold on that connection right before ④ and swaps in the same transaction as the confirmation. ①'s staging database and ④'s marker are written on that connection too, each in a transaction with the confirmation, and ⑤ swaps in only the import's own staging database. An import that fails leaving ④'s marker or a seal behind keeps its mark and releases the lock, so that the next use in any process finishes it; a hold clears only its own mark (`ImportHold.clear` takes the import ID). An opening that would take up the anchor's import marker or lift a seal takes the holder lock first and reads the directory row again under it. An opening lifts a seal that neither the anchor's import marker nor a holder's mark accounts for (`tenant_seal_lifted`), and an open tenant whose write was refused as sealed with no holder's mark is opened again by the next use (`tenant_reopened`, reason `sealed`). `swapInStagingIn`, `setStagingIn` and `controlAnchorsOn` are added. The connection a process opens to finish an import or lift a seal is one at a time in a process, another tenant to finish meanwhile answered `unavailable` (`importing`): the connection budget counts 6 fixed connections per process, not 4: one control database connection and one tenant database connection for finishing. A seal is lifted only by the import ID it records: the kernel's `TenantStore.unseal` takes the import ID (PGlite implements neither `seal` nor `unseal`), and `seal` replaces a seal already there with its own ID. A finisher writes the anchor's markers on its holder connection, each in one transaction with a check that it still holds the lock, and confirms the lock before each lift of a seal, as an import taking up an earlier one does; holder connections turn `idle_session_timeout` off.

### Patch Changes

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

- 27d9ac0: Server mode: the control database's format is 2, and `server start` and `server init` upgrade a format 1 control database while no other server runs on it (holding the server lock alone), each step logged (`control_upgrading`, `control_upgrade_step`, `control_upgraded`; `control_upgrade_failed` with the step and the SQLSTATE). `tenants` gains an `import_holder` column, written by nothing yet. `server start` records a fingerprint of the settings every process must share (trusted proxies, public URL, allowed origins, the login, the handle key IDs, the cell's PostgreSQL server) in the control database, as hashes only, and logs `config_fingerprint_changed` with the names of the settings that changed. The local accounts' login form keys are derived from the handle key file instead of made at random by each process, so a form one process gave is taken by another and a restart no longer expires it; tokens name their key. `CursorKeys.derive`, `PostgresBackend.clusterIdentity` and the fingerprint functions are added; `LocalIdentity` takes `formKeys`.
- 51f75c4: In server mode, a tenant's PostgreSQL storage no longer has an owner. Opening it no longer raises an ownership epoch, a write no longer checks one, and no opener makes another give the tenant up (`ownership_lost`). Writes are still serialized by the tenant's lock. A format newer than this version knows (another version upgraded it) refuses the call with `unavailable` (`stopping`, `retry_after` 1) and logs `tenant_format_too_new`; the process goes on serving its other tenants. The OAuth endpoints answer it `503 temporarily_unavailable` with `Retry-After`, not `500`. `@fluxvita/saveslot-store-postgres` no longer exports the `ownership_lost` error code or `PostgresTenantStore.epoch`. Local mode is unchanged.
- d5d9c8f: A store whose storage format is older is upgraded in place when it is opened, step by step, and a store of a newer format than this version knows is refused (`format_too_new`; one too old to upgrade, `format_too_old`). No upgrade step exists yet. While an upgrade runs, the local service's `/health` says `starting` with the step, `saveslot mcp` answers each call `unavailable` naming it, and a failed upgrade is `upgrade_failed` with its step, after which `saveslot start` exits with code 5.

### Patch Changes

- a7d57b0: In server mode a read is recorded before it is answered: its read records are written into the tenant's database in a transaction of their own, which takes no tenant lock, instead of waiting in the process for the tenant's next write or close. A read is no longer lost when the process exits or its connection goes away, and a write without `ver` falls back to it even when it comes after the tenant was opened again. When the records cannot be written, the read is answered `unavailable` (`busy`, `retry_after` 1) and its content is not given. The version last read and `since: "my_last_read"` now follow the latest position read, not the latest record written. Local mode keeps its read buffer; there too, `my_last_read` and the version last read are the read of the greatest position, buffered and written together, so they no longer depend on whether the buffer was written out in between.
- 9bf87e1: A tenant whose database connection went away (the database restarted, a middlebox or an operator ended it) is opened again on its next use, and so is a tenant whose directory now names another database: before, every request to that tenant failed with `internal` until the tenant was closed for being idle. Uses still on the old connection finish first. When opening it again cannot reach the database, the request is answered `unavailable` (`busy`, `retry_after` 1) and the next use tries once more. Each reopen is logged as the warning `tenant_reopened` with the tenant and the reason (`connection` or `database`).
- 81220c3: Server mode says which step of a storage format upgrade failed, and nothing of the database's own message. The server log gets `upgrade_failed` with the tenant's database, the step (such as `5->6`) and the SQLSTATE; `server restore`, `server user` and `server init` write the same to standard error, with what to do, and exit 5, where `server restore` used to let the database's message, which may quote stored values, reach standard error. `server restore` and `server user` now log a tenant's upgrade step by step, as `server start` does. The MCP bridge no longer logs `autostart_exit_7` when the service it started is upgrading its store: that is said as `service_upgrading`.
- 7f6d922: Server mode keeps at most `SAVESLOT_TENANT_CONNECTIONS` tenants open per process (default 50), each on one database connection. A tenant to be opened past the limit has the tenant idle for longest closed for it (one whose close failed is tried again); with none idle, its request waits up to 5 seconds and then gets `unavailable` (`busy`) to retry. A request's tenant is not idle between its authentication and the end of its response. A database that refuses the connection as too many (SQLSTATE 53300) gets the same answer, where it used to be `internal`. How long an idle tenant stays open is now `SAVESLOT_TENANT_IDLE` (default 300 seconds).
  
  Tenants are created one at a time in a process, and databases dropped one at a time, so that each process holds at most four connections besides its tenants' and its imports'. A creation waiting more than 5 seconds is answered busy for now: an external login's first sign-in gets 503 with `Retry-After`, the token endpoint `temporarily_unavailable`, and `server user` and `server init` exit 7.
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

### Minor Changes

- 27d9ac0: Server mode: the control database's format is 2, and `server start` and `server init` upgrade a format 1 control database while no other server runs on it (holding the server lock alone), each step logged (`control_upgrading`, `control_upgrade_step`, `control_upgraded`; `control_upgrade_failed` with the step and the SQLSTATE). `tenants` gains an `import_holder` column, written by nothing yet. `server start` records a fingerprint of the settings every process must share (trusted proxies, public URL, allowed origins, the login, the handle key IDs, the cell's PostgreSQL server) in the control database, as hashes only, and logs `config_fingerprint_changed` with the names of the settings that changed. The local accounts' login form keys are derived from the handle key file instead of made at random by each process, so a form one process gave is taken by another and a restart no longer expires it; tokens name their key. `CursorKeys.derive`, `PostgresBackend.clusterIdentity` and the fingerprint functions are added; `LocalIdentity` takes `formKeys`.

### Patch Changes

- @fluxvita/saveslot-kernel@0.2.0-rc.1

## 0.2.0-rc.0

### Minor Changes

- 51f75c4: In server mode, a tenant's PostgreSQL storage no longer has an owner. Opening it no longer raises an ownership epoch, a write no longer checks one, and no opener makes another give the tenant up (`ownership_lost`). Writes are still serialized by the tenant's lock. A format newer than this version knows (another version upgraded it) refuses the call with `unavailable` (`stopping`, `retry_after` 1) and logs `tenant_format_too_new`; the process goes on serving its other tenants. The OAuth endpoints answer it `503 temporarily_unavailable` with `Retry-After`, not `500`. `@fluxvita/saveslot-store-postgres` no longer exports the `ownership_lost` error code or `PostgresTenantStore.epoch`. Local mode is unchanged.
- d5d9c8f: A store whose storage format is older is upgraded in place when it is opened, step by step, and a store of a newer format than this version knows is refused (`format_too_new`; one too old to upgrade, `format_too_old`). No upgrade step exists yet. While an upgrade runs, the local service's `/health` says `starting` with the step, `saveslot mcp` answers each call `unavailable` naming it, and a failed upgrade is `upgrade_failed` with its step, after which `saveslot start` exits with code 5.

### Patch Changes

- a7d57b0: In server mode a read is recorded before it is answered: its read records are written into the tenant's database in a transaction of their own, which takes no tenant lock, instead of waiting in the process for the tenant's next write or close. A read is no longer lost when the process exits or its connection goes away, and a write without `ver` falls back to it even when it comes after the tenant was opened again. When the records cannot be written, the read is answered `unavailable` (`busy`, `retry_after` 1) and its content is not given. The version last read and `since: "my_last_read"` now follow the latest position read, not the latest record written. Local mode keeps its read buffer; there too, `my_last_read` and the version last read are the read of the greatest position, buffered and written together, so they no longer depend on whether the buffer was written out in between.
- 9bf87e1: A tenant whose database connection went away (the database restarted, a middlebox or an operator ended it) is opened again on its next use, and so is a tenant whose directory now names another database: before, every request to that tenant failed with `internal` until the tenant was closed for being idle. Uses still on the old connection finish first. When opening it again cannot reach the database, the request is answered `unavailable` (`busy`, `retry_after` 1) and the next use tries once more. Each reopen is logged as the warning `tenant_reopened` with the tenant and the reason (`connection` or `database`).
- 81220c3: Server mode says which step of a storage format upgrade failed, and nothing of the database's own message. The server log gets `upgrade_failed` with the tenant's database, the step (such as `5->6`) and the SQLSTATE; `server restore`, `server user` and `server init` write the same to standard error, with what to do, and exit 5, where `server restore` used to let the database's message, which may quote stored values, reach standard error. `server restore` and `server user` now log a tenant's upgrade step by step, as `server start` does. The MCP bridge no longer logs `autostart_exit_7` when the service it started is upgrading its store: that is said as `service_upgrading`.
- 7f6d922: Server mode keeps at most `SAVESLOT_TENANT_CONNECTIONS` tenants open per process (default 50), each on one database connection. A tenant to be opened past the limit has the tenant idle for longest closed for it (one whose close failed is tried again); with none idle, its request waits up to 5 seconds and then gets `unavailable` (`busy`) to retry. A request's tenant is not idle between its authentication and the end of its response. A database that refuses the connection as too many (SQLSTATE 53300) gets the same answer, where it used to be `internal`. How long an idle tenant stays open is now `SAVESLOT_TENANT_IDLE` (default 300 seconds).
  
  Tenants are created one at a time in a process, and databases dropped one at a time, so that each process holds at most four connections besides its tenants' and its imports'. A creation waiting more than 5 seconds is answered busy for now: an external login's first sign-in gets 503 with `Retry-After`, the token endpoint `temporarily_unavailable`, and `server user` and `server init` exit 7.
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
