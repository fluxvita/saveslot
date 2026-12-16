# @fluxvita/saveslot-daemon

## 0.4.3

### Patch Changes

- @fluxvita/saveslot-service@0.4.3
  - @fluxvita/saveslot-store-pglite@0.4.3
  - @fluxvita/saveslot-store-postgres@0.4.3
  - @fluxvita/saveslot-server@0.4.3

## 0.4.2

### Patch Changes

- bd2bbaa: **Server mode: a tenant's requests in flight in one process are bounded, on by default.** A tenant's storage takes one transaction at a time, so its requests past what it can serve used to queue without bound in a process, each holding what it had read, until one tenant could run the process out of memory and take every tenant on it down. Now a tenant's uses in flight in one process (a request's authentication and its operation, waiting included) are at most `SAVESLOT_TENANT_REQUESTS_MAX`, 16 when it is not set. Past the bound, a request is answered at once with 429 `rate_limited` (`busy`), `retry_after` 1 and `Retry-After: 1`, and nothing of it is done; at the token endpoints it is a 503 `temporarily_unavailable` with `Retry-After`, as the tenant's other refusals there. A refusal is logged as the service log event `tenant_busy` (`tenant`, `limit`), at most once a tenant a minute.
  
  **For self-hosted deployments this changes behaviour after the upgrade**: the bound is on whether or not `SAVESLOT_RATE_LIMIT` is set. A client that sends one tenant more than 16 requests at once to one process now gets some answered `busy`, and should retry after `retry_after`; raise `SAVESLOT_TENANT_REQUESTS_MAX` if your clients need more. The local mode is unchanged.
- Updated dependencies [bd2bbaa]
  - @fluxvita/saveslot-service@0.4.2
  - @fluxvita/saveslot-store-pglite@0.4.2
  - @fluxvita/saveslot-store-postgres@0.4.2
  - @fluxvita/saveslot-server@0.4.2

## 0.4.1

### Patch Changes

- Updated dependencies [98d81c5]
  - @fluxvita/saveslot-server@0.4.1
  - @fluxvita/saveslot-service@0.4.1
  - @fluxvita/saveslot-store-pglite@0.4.1
  - @fluxvita/saveslot-store-postgres@0.4.1

## 0.4.0

### Minor Changes

- 6bd1df2: Server mode: a short break of the control database's connection no longer stops the server at once. The server cuts every tenant connection it has open, so that it writes to no tenant while it holds no lock, and takes no new work (`/health` `starting` with `reason: "control_database_lost"`, `/ready` 503, `/v1` requests `unavailable` (`starting`)); a request that was writing gets a retryable error. It reconnects for 30 seconds at most, each try bounded by the time left, takes the "server is running" lock shared again and compares the server generation with the one it kept, then serves on (`control_database_reconnected`). Not back within 30 seconds, another session holding the lock alone, or the generation changed: it gives up (`control_database_given_up`, with why) and exits 7 as before.
  
  The server generation is a new row of `control_meta` (`server_generation`), added by control format 4 (the step 3 → 4) and raised each time a session gets the lock alone: `server start` when it gets it alone, `server restore`, `server init` when it gets it alone. A version before this one refuses a control database of format 4. `raiseServerGeneration`, `serverGeneration`, `TenantPool.severAll` and an optional `TenantStore.sever` are added.
- 50a8ef7: A privacy deletion is carried out once its grace period is over. In local mode the service carries out the deletions that fell due when it opens the store and on a timer while it runs; in server mode a scan of the deletion registry finds the tenants with a deletion due and carries them out, once across processes. A deletion due that is not carried out stays pending and is tried again; the calls that involve its slot tell it with the `deletion_overdue` notice until its tombstone is recorded, and the service log records `deletion_overdue` (and `deletion_scan_failed` when the server's scan fails). The control database's format 4, not released before, also indexes the registry's pending entries by their due time.
- 8c748b6: An external key held by a revoked row that was created with it is transferred when another row without a key is given it (an `update` with `row`, `ver` and `external_key`), instead of `not_in_this_version`: a sync of the key then hits the row given it, judged against the revoked row's latest synced values on the fields it has not synced itself. A key a row was given is not transferred again (`external_key_not_transferable`, with the row holding it). The revoked row that gave its key up does not exist again: undoing its revoke, confirming a revert that would restore it, or taking a candidate that would, is refused with `external_key_transferred` and the row holding the key. Receipts of that row's earlier writes, replayed, still name the key it held then.
- bfafd04: External login: the platform can learn which OAuth client started a login. A login begun by an authorization request keeps that request's client with its state; one begun by the device verification page keeps the CLI's client ID, the only client a device authorization accepts. The platform's server asks with `POST /oauth/identity/client`, a form with exactly one `client_token`: a token signed with the platform keys the server already trusts, of `purpose` `client`, whose `nonce` is the login's state. Its `jti` is used once; the state is not taken. The answer is `{"client_id": "…"}`, or `{}` when the state is unknown, expired or kept no client, so it says nothing about other logins; a token that does not check is 400 `invalid_request`. Any authorization request can name a public client (the code still goes only to that client's redirect URI), so the answer says which client was named, not that the client itself asked. A dynamically registered client's ID carries a name its registrant chose and does not identify an application; its format is internal, not for the platform to decode. The platform should look the client up as soon as its login page receives the state, and keep the answer.
  
  The external login's tables move to format 3 (the step 2 → 3 adds `external_states.client_id`, empty in the states already kept). A version before this one refuses a control database of external format 3. `IdentityProvider.beginLogin` takes an optional `{ client }`; `verifyClientToken` is added.
- 4e75cc0: Server mode: an entry of `SAVESLOT_KNOWN_APPS` can name the company that runs the app (`operator`, 1 to 120 characters) and carry the deployment's notice per page language (`notice`, `{"en": "…", "zh-CN": "…"}`, each 1 to 1000 characters on one line, plain text with at most one `https` link). The authorization page shows the operator with the app's name and the notice under it, in the page's language, else English, else the one given; only for a request matched to the entry by a host the page vouches for. An entry with an unknown key, an over-long field, a control or invisible format character, an unknown language or a link that is not `https` refuses the start, naming the entry. Without the fields the page is unchanged.
- 8a1c8d7: A server can be given a provider of linked tables: `SAVESLOT_LINKED_PROVIDER_URL` and `SAVESLOT_LINKED_PROVIDER_KEY_FILE`, set together or not at all; one provider, named `channels`. The server calls it over the internal HTTP interface: the key on every request, a 5-second wait, its capabilities asked once and kept 10 minutes, every answer read by its shape. A key the provider refuses stops the server's start (exit code 5) and is `internal` afterwards. Schema drafts with linked tables use it. `channels.list` and `channels.tables` (`GET /v1/channels`, `GET /v1/channels/{channel}/tables`; `saveslot.read`, a range of every slot) give the account's channels and a channel's tables, each with the linked tables that already point to it, marked `newer` when the source's structure moved on. MCP has them as `saveslot_channels`, listed where a provider is configured. No provider configured is `unavailable` (`linked_not_configured`); not reached or too old, `linked_unreachable` / `linked_unsupported`; a channel the provider does not have, `not_found` (`channel`).
- 303b0f7: The log's own tables are stored more compactly from storage format 6: `events` and `content` become `log_events` and `log_content`, an event header hash and a block checksum stored as 32 bytes instead of 64 hex characters, so a local home takes less space a row. A hash or checksum that is not 64 lowercase hex characters (only from damage or an old defect) is kept as its text in a column beside, never decoded: export writes the same bytes and `verify` reports the same as before. A tombstone clears both columns with the value.
  
  The upgrade of a format 5 store rewrites the log's tables and, in the same transaction, proves that nothing the log says changed: an event-by-event digest of the old and new tables, the whole `verify` of each with equal results (mismatches the store already had are carried over as they were), and every block a pending deletion lists still unreadable. It takes time in proportion to the log's size. The old tables are dropped in the same step in both modes. When the proof fails, the upgrade fails with `upgrade_failed`, the store stays at format 5, and the error carries what differed and at which event, without an SQLSTATE: `PgliteStoreError.mismatch` and `PostgresStoreError.mismatch` (`{ class, seq }`), the PostgreSQL backend's `upgrade_failed` event and the local service's log with `mismatch` and `seq`. Kernel: `UpgradeStepError` has `mismatch`; `hashText`, `hashParams` and `storedAsBytes` are exported; the backends' test option `formatUpgrade` takes `UpgradeStepSpec` (`upgradeStepOf`).
- 494ee94: Server mode: the service log (02-architecture §9 "Service log"). Each request has an ID in `X-Request-Id`, taken from a trusted proxy when it is 1 to 128 of `[A-Za-z0-9._:-]` and made otherwise (`req_` and 32 hex), echoed on every answer, and written in the request line and the call record (`request`), for the log only. The request line on standard output now carries `record: "request"`, `v` and `at`. An event on standard error is one JSON object with `event`, `v` and `at`, then its fields: a log collector that read the `warning` key reads `event` now. New events: `tenant_pool_wait`, `tenant_pool_busy`, `tenant_open_failed`, `shutdown_step`; a migration deferred or failed on opening a tenant is an event (`migration_deferred`, `migration_failed`) rather than text on standard error.
- 0dc84dd: A deletion's states gain the place `residue` and the optional field `missing`: the copies a physical deletion leaves in the database's files, listed only while there are some, `retained` since the execution until the residue clean-up after it is done (`overdue`, `due` its next try, while a clean-up for it is not done); once a clean-up after it was refused for want of a grant, with `missing` and no `due`. Where the deployment cannot clean up in place at all, it is listed from the confirmation (`since` the confirmation, `missing`, no `due`), so the confirmation receipt says so. Cleaned up: not listed. The kernel's `residueStateOf` works it out; nothing puts states in a receipt yet. The service's `ResidueRunner` runs the clean-up after an execution of due deletions that put tombstones, again when one not done asks, and once more after a run under way; one run per tenant at a time, in server mode across processes by an advisory lock on the control database taken without waiting; an error is logged as `residue_cleanup_failed` with the store's code and the SQLSTATE only, kept as failed (`why: "failed"`, since the first tombstone not cleaned up, with the next try), and the run is made again after the same back-off as a clean-up not done, in both modes; letting go of the lock with an error is logged too (`step: "unlock"`). The local service's `/health` can carry `residue`, also when a run failed (`why: "failed"`), and `saveslot status` and `saveslot doctor` show it (doctor as a reminder). Both hosts run it: the server after its scan of due deletions carried out any, and after every opening of a tenant (the tombstones the opening's own execution put, or a clean-up not done before, tried again), taking the lock on its own control connection; the local service after its timer's execution and after opening its tenant, and its `/health` gives the runner's last clean-up not done. `openLocalTenant` also returns the deletions its opening carried out (`executed`).
- 50ff83c: Restoring a backup now carries out again a deletion the register has as carried out and the restored log has not, instead of refusing the tenant. When the restored log has its confirmation, `system` appends the tombstone (`restore_backfill`) without working the confirmation out again; when it has not even the confirmation and some of its source data is there, the confirmation is worked out again on the restored log (`restored_executed`, due at once) and its tombstone follows in the same transaction. Both are tried on the restored log, with the check that no content is left at their positions, before the restore writes anything. `saveslot server restore` lists the deletions carried out again. Still refused before anything changes (exit code 5): such a deletion of a whole slot (`deletion_backfill_not_implemented`).
- 1df5435: Restoring a tenant's storage from a backup no longer brings back access taken away after the backup. The anchor store, kept apart from the tenant's storage, now records each connection's latest state and slot range whenever a connection is revoked or its range changes, before the change is recorded in the log; opening a tenant corrects it from the log. The restore flow (`saveslot server restore`) compares it with the restored log and, before the tenant serves, revokes again the connections revoked after the backup and puts back the ranges changed after it, recorded by `system` with `trigger: "restore"`; a slot the restored log does not have is left out of the range, which may end empty (the connection then sees no slot until its range is changed). In the server mode the refresh tokens of every revoked connection are dropped again, and `saveslot server restore` lists, by name and ID, the connections it revoked again and those whose range it put back. `principal.revoked` gains the `system` writing with `trigger: "restore"`, at format version 2 of the event, so a 0.3.x release replaying or importing a log that has it reports a version it does not know (asking for an upgrade) rather than a damaged log. A revocation or a range change now advances the tenant's high-water mark as soon as it commits, so a backup taken before it is refused on opening rather than taken for a change that never committed. Formats: the local anchor file (`control/anchor.json`) goes to format 2, upgraded by the first write after an upgrade; the control database's control plane tables go to format 4, adding one table, so upgrading a server stops every process once (`saveslot server start` or `server init` upgrades it). The new table starts empty and each tenant's connection state is recorded when the new version first opens that tenant (the server opens a tenant when a request comes for it): a tenant restored after the upgrade and before it was opened does not get back the revocations and range changes made before the upgrade, so let it be opened once first, before its backup is put back (opening the put-back copy records the backup's state), or check `saveslot connections list` after the restore. A local data directory restored together with its configuration directory (a whole-home system backup) still goes back as a whole: check `saveslot connections list` after such a restore. Going back to 0.3 in local mode: once 0.4.0 has written the anchor file as format 2, 0.3 refuses it as a corrupt anchor file and `saveslot start` prints "error: the saveslot service did not start (internal)" and exits 7, with no hint to upgrade (rather than reporting the storage as too new, which it does only if 0.4.0 never wrote the anchor). The file is not damaged: do not repair or remove it, which would lose the deletion register; go back only by restoring the backup made before the upgrade.
- 3d8622f: Restoring a backup re-applies privacy deletions from the deletion register instead of refusing a tenant that has register entries. A confirmation the restored log lacks is worked out again by `system` over the source data still there (`restored_pending`, or `restored_unconfirmed` with a new grace period for an entry still at intent); a withdrawal it lacks is made again (`restore_cancel`); where the log is ahead of the register, the register follows it; a deletion none of whose source data the restored log has takes the "absent at restore" mark, with no event. Each step is re-entrant under the "restore in progress" mark. `saveslot server restore` lists the deletions confirmed and withdrawn again, those marked absent, and those the register was behind on. Still refused before anything changes (exit code 5): a deletion the register has as carried out that the restored log has not carried out, or whose content is still in it; a combination no history leaves (cancelled in one, carried out in the other); and a confirmation or withdrawal to make again that this version refuses on the restored log (for instance an item closed after the backup is still open in it): the restore works them all out on the restored log, and rolls that back, before it writes anything, so it never stops halfway.
- 98a43eb: Server mode sends a baseline set of security headers on every response, success or error, redirect or 404: `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`; a response that is not a page also carries `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`, and a page `X-Frame-Options: DENY` (with `frame-ancestors 'none'` when it has no policy of its own). A header a route sets itself is kept, so the authorization page's policy is unchanged. The new setting `SAVESLOT_HSTS` (for example `max-age=31536000; includeSubDomains`) adds `Strict-Transport-Security` to every response; unset, none is sent, and it is refused with a public address of `http://`. The server package exports `addSecurityHeaders`.
- b8e949b: A slot name of the shape of a slot ID (`sl_` and 16 Crockford base32 characters, in any ASCII case) is refused when a slot is created or renamed, `validation_failed` with `reserved_name` at `slot`, so that a `slot` parameter taking a name or a `slot_id` tells them apart by shape: such a string is looked up as an ID only (`pending`, `sources`; `saveslot policy set` resolves its argument as an ID first). A slot named so before stays usable; `saveslot doctor` reminds to rename it.
- 8262c91: The tenant storage format is 6. A store written by 0.1.0 to 0.3.x (format 5) is upgraded in place when this version first opens it: the kernel builds indexes from each table's schema (the time field of an event table, each group of duplicate keys, each reference field, the stretch end of a state table, and the record interval of version tables; a text value indexed by its SHA-256 through the function `saveslot_text_sha256` it creates), and timeless tables get a column `last_ver` for their default order. The wait grows with the data; local mode backs up first. Once upgraded, versions before 0.4.0 refuse the store when they open it, changing nothing: going back means putting back the backup made before the upgrade. Kernel: `STORAGE_FORMAT_VERSION` is 6; `UPGRADE_STEPS` holds the step from 5 to 6; `upgradePath` takes its steps explicitly; `physicalDefinitions` is exported.
- cdc3e02: In local mode, files a crash or a full disk leaves in the data directory (a storage format upgrade, a table rebuild or a residue clean-up killed half way) are now found and reported; saveslot still never deletes them. Each time the service opens the storage, before an upgrade's backup and space check and before any write, it compares the files of the database directory with those of the database's relations and writes the number and total size of the files that belong to none to `run/stray-files.json`. The upgrade's own room is counted without them. When the space is too little with such files there, the error names their number and size and points to `saveslot doctor`, and the service log's `failed` line adds `stray_files` and `stray_bytes`. `saveslot doctor` has a "stray files" item, read from that file, so it is checked also when the service is failed or not running: a reminder with their number and size, and, past 1% of the data directory or after an upgrade failed for want of space, how to reclaim them (put the backup back when it still matches the storage, the storage has not been opened since and the backup holds fewer of these files, export and import into a new home otherwise). A backup's `backup.json` records the stray files it holds. A comparison that fails is logged (`stray_files_not_compared`) and does not stop the start. `run/last-failure.json` keeps why the backup was not made (`backup`). The backend's `open` takes `onStrayFiles` (told the files, or nothing when they could not be compared, and the open's owner token), and `UpgradeAhead` carries `stray`.
- 0de0818: In server mode, a tenant whose storage format upgrade fails on opening (`upgrade_failed`: a statement of the step, or its proof) is not upgraded again on every use: the process remembers the failure and tries again after a back-off of a minute, doubling while it keeps failing, an hour at most. Meanwhile the tenant's uses are answered as the failure was, without opening its storage or taking a place among the open tenants, and the service log has `upgrade_failed` once per wait, at its first refusal, with the tenant, its database, `backoff: true` and `next_at`. Another failure of an opening is not remembered; an opening that succeeds forgets the tenant, and a new database for the tenant (an import's swap, a rebuild) is opened at its next use; a restart tries again at once, and each process keeps its own back-off. `server restore`, `server user` and `server init` do not back off. The kernel exports the back-off as `nextRetryDelay` (`RETRY_FIRST_MS`, `RETRY_MAX_MS`), which the residue clean-up's back-off now uses too, in place of `nextResidueDelay` (`RESIDUE_RETRY_FIRST_MS`, `RESIDUE_RETRY_MAX_MS`, not yet released); the pool tells a refusal through its option `onUpgradeBackoff`.

### Patch Changes

- f531e91: Opening a tenant reconciles the deletion registry with the log, in both modes (the control plane's registry in the server mode): an entry a crash left behind the log is corrected, and one the log lacks is added. A registry in a state the log cannot have reached (the storage went back without the restore flow) stops the tenant as `log_behind_deletion_registry`, naming each deletion with the registry's state and the log's; the local service writes them on its `failed` line.
- ffedb5c: Server mode: dropping an import's staging database, or the database an import replaced, no longer goes ahead on a decision a `server restore` may have overturned. Just before the drop, the tenant directory is read again on the control database connection it was first read on: if that connection broke meanwhile, or the directory names the database again, nothing is dropped (`discard_deferred`), the record is kept and the next opening tries again. A restore during a break of the server's control database connection could otherwise have had the tenant's restored database dropped.
- e4e9e08: The residue clean-up runs `pg_switch_wal()`, and checks its grant, on the cell's maintenance database (the one `SAVESLOT_CELL_DATABASE_URL` names): a tenant's database is made from `template0`, which a grant made elsewhere does not reach, so the grant given in the guide never served a tenant and every in-place clean-up was refused. All four grants are now given once for the instance. `saveslot server start` checks them once and logs `residue_cleanup_unavailable` naming any missing, and the not-done line names where to grant `pg_switch_wal()`. `saveslot server restore` refuses a tenant's database put back without UTF8 and the builtin `C.UTF-8` locale with exit code 5 and the `CREATE DATABASE` that makes it as saveslot does, where it threw before.
- Updated dependencies [c800c9a]
- Updated dependencies [54f2b65]
- Updated dependencies [8e0eb8d]
- Updated dependencies [326df3a]
- Updated dependencies [bbb04a6]
- Updated dependencies [10295c9]
- Updated dependencies [6bd1df2]
- Updated dependencies [7cf1406]
- Updated dependencies [50a8ef7]
- Updated dependencies [89217a5]
- Updated dependencies [f531e91]
- Updated dependencies [ffedb5c]
- Updated dependencies [e258c51]
- Updated dependencies [966655e]
- Updated dependencies [8c748b6]
- Updated dependencies [bfafd04]
- Updated dependencies [3383f4a]
- Updated dependencies [470508d]
- Updated dependencies [4e75cc0]
- Updated dependencies [8a1c8d7]
- Updated dependencies [8a1c8d7]
- Updated dependencies [8a1c8d7]
- Updated dependencies [303b0f7]
- Updated dependencies [b5c12a5]
- Updated dependencies [d5cf40e]
- Updated dependencies [2390537]
- Updated dependencies [f29f0a8]
- Updated dependencies [0a51ab1]
- Updated dependencies [80165e7]
- Updated dependencies [ad69d55]
- Updated dependencies [494ee94]
- Updated dependencies [0dc84dd]
- Updated dependencies [7302fc2]
- Updated dependencies [1793a55]
- Updated dependencies [1c95901]
- Updated dependencies [e4e9e08]
- Updated dependencies [50ff83c]
- Updated dependencies [1df5435]
- Updated dependencies [3d8622f]
- Updated dependencies [98a43eb]
- Updated dependencies [b8c6865]
- Updated dependencies [b8e949b]
- Updated dependencies [a936f3b]
- Updated dependencies [77966d2]
- Updated dependencies [8262c91]
- Updated dependencies [cdc3e02]
- Updated dependencies [21f5c33]
- Updated dependencies [8dacc53]
- Updated dependencies [0de0818]
- Updated dependencies [6c39241]
- Updated dependencies [282ae48]
  - @fluxvita/saveslot-server@0.4.0
  - @fluxvita/saveslot-service@0.4.0
  - @fluxvita/saveslot-store-postgres@0.4.0
  - @fluxvita/saveslot-store-pglite@0.4.0

## 0.4.0-rc.1

### Patch Changes

- e4e9e08: The residue clean-up runs `pg_switch_wal()`, and checks its grant, on the cell's maintenance database (the one `SAVESLOT_CELL_DATABASE_URL` names): a tenant's database is made from `template0`, which a grant made elsewhere does not reach, so the grant given in the guide never served a tenant and every in-place clean-up was refused. All four grants are now given once for the instance. `saveslot server start` checks them once and logs `residue_cleanup_unavailable` naming any missing, and the not-done line names where to grant `pg_switch_wal()`. `saveslot server restore` refuses a tenant's database put back without UTF8 and the builtin `C.UTF-8` locale with exit code 5 and the `CREATE DATABASE` that makes it as saveslot does, where it threw before.
- Updated dependencies [966655e]
- Updated dependencies [2390537]
- Updated dependencies [80165e7]
- Updated dependencies [e4e9e08]
  - @fluxvita/saveslot-server@0.4.0-rc.1
  - @fluxvita/saveslot-store-postgres@0.4.0-rc.1
  - @fluxvita/saveslot-service@0.4.0-rc.1
  - @fluxvita/saveslot-store-pglite@0.4.0-rc.1

## 0.4.0-rc.0

### Minor Changes

- 6bd1df2: Server mode: a short break of the control database's connection no longer stops the server at once. The server cuts every tenant connection it has open, so that it writes to no tenant while it holds no lock, and takes no new work (`/health` `starting` with `reason: "control_database_lost"`, `/ready` 503, `/v1` requests `unavailable` (`starting`)); a request that was writing gets a retryable error. It reconnects for 30 seconds at most, each try bounded by the time left, takes the "server is running" lock shared again and compares the server generation with the one it kept, then serves on (`control_database_reconnected`). Not back within 30 seconds, another session holding the lock alone, or the generation changed: it gives up (`control_database_given_up`, with why) and exits 7 as before.
  
  The server generation is a new row of `control_meta` (`server_generation`), added by control format 4 (the step 3 → 4) and raised each time a session gets the lock alone: `server start` when it gets it alone, `server restore`, `server init` when it gets it alone. A version before this one refuses a control database of format 4. `raiseServerGeneration`, `serverGeneration`, `TenantPool.severAll` and an optional `TenantStore.sever` are added.
- 50a8ef7: A privacy deletion is carried out once its grace period is over. In local mode the service carries out the deletions that fell due when it opens the store and on a timer while it runs; in server mode a scan of the deletion registry finds the tenants with a deletion due and carries them out, once across processes. A deletion due that is not carried out stays pending and is tried again; the calls that involve its slot tell it with the `deletion_overdue` notice until its tombstone is recorded, and the service log records `deletion_overdue` (and `deletion_scan_failed` when the server's scan fails). The control database's format 4, not released before, also indexes the registry's pending entries by their due time.
- 8c748b6: An external key held by a revoked row that was created with it is transferred when another row without a key is given it (an `update` with `row`, `ver` and `external_key`), instead of `not_in_this_version`: a sync of the key then hits the row given it, judged against the revoked row's latest synced values on the fields it has not synced itself. A key a row was given is not transferred again (`external_key_not_transferable`, with the row holding it). The revoked row that gave its key up does not exist again: undoing its revoke, confirming a revert that would restore it, or taking a candidate that would, is refused with `external_key_transferred` and the row holding the key. Receipts of that row's earlier writes, replayed, still name the key it held then.
- bfafd04: External login: the platform can learn which OAuth client started a login. A login begun by an authorization request keeps that request's client with its state; one begun by the device verification page keeps the CLI's client ID, the only client a device authorization accepts. The platform's server asks with `POST /oauth/identity/client`, a form with exactly one `client_token`: a token signed with the platform keys the server already trusts, of `purpose` `client`, whose `nonce` is the login's state. Its `jti` is used once; the state is not taken. The answer is `{"client_id": "…"}`, or `{}` when the state is unknown, expired or kept no client, so it says nothing about other logins; a token that does not check is 400 `invalid_request`. Any authorization request can name a public client (the code still goes only to that client's redirect URI), so the answer says which client was named, not that the client itself asked. A dynamically registered client's ID carries a name its registrant chose and does not identify an application; its format is internal, not for the platform to decode. The platform should look the client up as soon as its login page receives the state, and keep the answer.
  
  The external login's tables move to format 3 (the step 2 → 3 adds `external_states.client_id`, empty in the states already kept). A version before this one refuses a control database of external format 3. `IdentityProvider.beginLogin` takes an optional `{ client }`; `verifyClientToken` is added.
- 4e75cc0: Server mode: an entry of `SAVESLOT_KNOWN_APPS` can name the company that runs the app (`operator`, 1 to 120 characters) and carry the deployment's notice per page language (`notice`, `{"en": "…", "zh-CN": "…"}`, each 1 to 1000 characters on one line, plain text with at most one `https` link). The authorization page shows the operator with the app's name and the notice under it, in the page's language, else English, else the one given; only for a request matched to the entry by a host the page vouches for. An entry with an unknown key, an over-long field, a control or invisible format character, an unknown language or a link that is not `https` refuses the start, naming the entry. Without the fields the page is unchanged.
- 8a1c8d7: A server can be given a provider of linked tables: `SAVESLOT_LINKED_PROVIDER_URL` and `SAVESLOT_LINKED_PROVIDER_KEY_FILE`, set together or not at all; one provider, named `channels`. The server calls it over the internal HTTP interface: the key on every request, a 5-second wait, its capabilities asked once and kept 10 minutes, every answer read by its shape. A key the provider refuses stops the server's start (exit code 5) and is `internal` afterwards. Schema drafts with linked tables use it. `channels.list` and `channels.tables` (`GET /v1/channels`, `GET /v1/channels/{channel}/tables`; `saveslot.read`, a range of every slot) give the account's channels and a channel's tables, each with the linked tables that already point to it, marked `newer` when the source's structure moved on. MCP has them as `saveslot_channels`, listed where a provider is configured. No provider configured is `unavailable` (`linked_not_configured`); not reached or too old, `linked_unreachable` / `linked_unsupported`; a channel the provider does not have, `not_found` (`channel`).
- 303b0f7: The log's own tables are stored more compactly from storage format 6: `events` and `content` become `log_events` and `log_content`, an event header hash and a block checksum stored as 32 bytes instead of 64 hex characters, so a local home takes less space a row. A hash or checksum that is not 64 lowercase hex characters (only from damage or an old defect) is kept as its text in a column beside, never decoded: export writes the same bytes and `verify` reports the same as before. A tombstone clears both columns with the value.
  
  The upgrade of a format 5 store rewrites the log's tables and, in the same transaction, proves that nothing the log says changed: an event-by-event digest of the old and new tables, the whole `verify` of each with equal results (mismatches the store already had are carried over as they were), and every block a pending deletion lists still unreadable. It takes time in proportion to the log's size. The old tables are dropped in the same step in both modes. When the proof fails, the upgrade fails with `upgrade_failed`, the store stays at format 5, and the error carries what differed and at which event, without an SQLSTATE: `PgliteStoreError.mismatch` and `PostgresStoreError.mismatch` (`{ class, seq }`), the PostgreSQL backend's `upgrade_failed` event and the local service's log with `mismatch` and `seq`. Kernel: `UpgradeStepError` has `mismatch`; `hashText`, `hashParams` and `storedAsBytes` are exported; the backends' test option `formatUpgrade` takes `UpgradeStepSpec` (`upgradeStepOf`).
- 494ee94: Server mode: the service log (02-architecture §9 "Service log"). Each request has an ID in `X-Request-Id`, taken from a trusted proxy when it is 1 to 128 of `[A-Za-z0-9._:-]` and made otherwise (`req_` and 32 hex), echoed on every answer, and written in the request line and the call record (`request`), for the log only. The request line on standard output now carries `record: "request"`, `v` and `at`. An event on standard error is one JSON object with `event`, `v` and `at`, then its fields: a log collector that read the `warning` key reads `event` now. New events: `tenant_pool_wait`, `tenant_pool_busy`, `tenant_open_failed`, `shutdown_step`; a migration deferred or failed on opening a tenant is an event (`migration_deferred`, `migration_failed`) rather than text on standard error.
- 0dc84dd: A deletion's states gain the place `residue` and the optional field `missing`: the copies a physical deletion leaves in the database's files, listed only while there are some, `retained` since the execution until the residue clean-up after it is done (`overdue`, `due` its next try, while a clean-up for it is not done); once a clean-up after it was refused for want of a grant, with `missing` and no `due`. Where the deployment cannot clean up in place at all, it is listed from the confirmation (`since` the confirmation, `missing`, no `due`), so the confirmation receipt says so. Cleaned up: not listed. The kernel's `residueStateOf` works it out; nothing puts states in a receipt yet. The service's `ResidueRunner` runs the clean-up after an execution of due deletions that put tombstones, again when one not done asks, and once more after a run under way; one run per tenant at a time, in server mode across processes by an advisory lock on the control database taken without waiting; an error is logged as `residue_cleanup_failed` with the store's code and the SQLSTATE only, kept as failed (`why: "failed"`, since the first tombstone not cleaned up, with the next try), and the run is made again after the same back-off as a clean-up not done, in both modes; letting go of the lock with an error is logged too (`step: "unlock"`). The local service's `/health` can carry `residue`, also when a run failed (`why: "failed"`), and `saveslot status` and `saveslot doctor` show it (doctor as a reminder). Both hosts run it: the server after its scan of due deletions carried out any, and after every opening of a tenant (the tombstones the opening's own execution put, or a clean-up not done before, tried again), taking the lock on its own control connection; the local service after its timer's execution and after opening its tenant, and its `/health` gives the runner's last clean-up not done. `openLocalTenant` also returns the deletions its opening carried out (`executed`).
- 50ff83c: Restoring a backup now carries out again a deletion the register has as carried out and the restored log has not, instead of refusing the tenant. When the restored log has its confirmation, `system` appends the tombstone (`restore_backfill`) without working the confirmation out again; when it has not even the confirmation and some of its source data is there, the confirmation is worked out again on the restored log (`restored_executed`, due at once) and its tombstone follows in the same transaction. Both are tried on the restored log, with the check that no content is left at their positions, before the restore writes anything. `saveslot server restore` lists the deletions carried out again. Still refused before anything changes (exit code 5): such a deletion of a whole slot (`deletion_backfill_not_implemented`).
- 1df5435: Restoring a tenant's storage from a backup no longer brings back access taken away after the backup. The anchor store, kept apart from the tenant's storage, now records each connection's latest state and slot range whenever a connection is revoked or its range changes, before the change is recorded in the log; opening a tenant corrects it from the log. The restore flow (`saveslot server restore`) compares it with the restored log and, before the tenant serves, revokes again the connections revoked after the backup and puts back the ranges changed after it, recorded by `system` with `trigger: "restore"`; a slot the restored log does not have is left out of the range, which may end empty (the connection then sees no slot until its range is changed). In the server mode the refresh tokens of every revoked connection are dropped again, and `saveslot server restore` lists, by name and ID, the connections it revoked again and those whose range it put back. `principal.revoked` gains the `system` writing with `trigger: "restore"`, at format version 2 of the event, so a 0.3.x release replaying or importing a log that has it reports a version it does not know (asking for an upgrade) rather than a damaged log. A revocation or a range change now advances the tenant's high-water mark as soon as it commits, so a backup taken before it is refused on opening rather than taken for a change that never committed. Formats: the local anchor file (`control/anchor.json`) goes to format 2, upgraded by the first write after an upgrade; the control database's control plane tables go to format 4, adding one table, so upgrading a server stops every process once (`saveslot server start` or `server init` upgrades it). The new table starts empty and each tenant's connection state is recorded when the new version first opens that tenant (the server opens a tenant when a request comes for it): a tenant restored after the upgrade and before it was opened does not get back the revocations and range changes made before the upgrade, so let it be opened once first, before its backup is put back (opening the put-back copy records the backup's state), or check `saveslot connections list` after the restore. A local data directory restored together with its configuration directory (a whole-home system backup) still goes back as a whole: check `saveslot connections list` after such a restore. Going back to 0.3 in local mode: once 0.4.0 has written the anchor file as format 2, 0.3 refuses it as a corrupt anchor file and `saveslot start` prints "error: the saveslot service did not start (internal)" and exits 7, with no hint to upgrade (rather than reporting the storage as too new, which it does only if 0.4.0 never wrote the anchor). The file is not damaged: do not repair or remove it, which would lose the deletion register; go back only by restoring the backup made before the upgrade.
- 3d8622f: Restoring a backup re-applies privacy deletions from the deletion register instead of refusing a tenant that has register entries. A confirmation the restored log lacks is worked out again by `system` over the source data still there (`restored_pending`, or `restored_unconfirmed` with a new grace period for an entry still at intent); a withdrawal it lacks is made again (`restore_cancel`); where the log is ahead of the register, the register follows it; a deletion none of whose source data the restored log has takes the "absent at restore" mark, with no event. Each step is re-entrant under the "restore in progress" mark. `saveslot server restore` lists the deletions confirmed and withdrawn again, those marked absent, and those the register was behind on. Still refused before anything changes (exit code 5): a deletion the register has as carried out that the restored log has not carried out, or whose content is still in it; a combination no history leaves (cancelled in one, carried out in the other); and a confirmation or withdrawal to make again that this version refuses on the restored log (for instance an item closed after the backup is still open in it): the restore works them all out on the restored log, and rolls that back, before it writes anything, so it never stops halfway.
- 98a43eb: Server mode sends a baseline set of security headers on every response, success or error, redirect or 404: `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`; a response that is not a page also carries `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`, and a page `X-Frame-Options: DENY` (with `frame-ancestors 'none'` when it has no policy of its own). A header a route sets itself is kept, so the authorization page's policy is unchanged. The new setting `SAVESLOT_HSTS` (for example `max-age=31536000; includeSubDomains`) adds `Strict-Transport-Security` to every response; unset, none is sent, and it is refused with a public address of `http://`. The server package exports `addSecurityHeaders`.
- b8e949b: A slot name of the shape of a slot ID (`sl_` and 16 Crockford base32 characters, in any ASCII case) is refused when a slot is created or renamed, `validation_failed` with `reserved_name` at `slot`, so that a `slot` parameter taking a name or a `slot_id` tells them apart by shape: such a string is looked up as an ID only (`pending`, `sources`; `saveslot policy set` resolves its argument as an ID first). A slot named so before stays usable; `saveslot doctor` reminds to rename it.
- 8262c91: The tenant storage format is 6. A store written by 0.1.0 to 0.3.x (format 5) is upgraded in place when this version first opens it: the kernel builds indexes from each table's schema (the time field of an event table, each group of duplicate keys, each reference field, the stretch end of a state table, and the record interval of version tables; a text value indexed by its SHA-256 through the function `saveslot_text_sha256` it creates), and timeless tables get a column `last_ver` for their default order. The wait grows with the data; local mode backs up first. Once upgraded, versions before 0.4.0 refuse the store when they open it, changing nothing: going back means putting back the backup made before the upgrade. Kernel: `STORAGE_FORMAT_VERSION` is 6; `UPGRADE_STEPS` holds the step from 5 to 6; `upgradePath` takes its steps explicitly; `physicalDefinitions` is exported.
- cdc3e02: In local mode, files a crash or a full disk leaves in the data directory (a storage format upgrade, a table rebuild or a residue clean-up killed half way) are now found and reported; saveslot still never deletes them. Each time the service opens the storage, before an upgrade's backup and space check and before any write, it compares the files of the database directory with those of the database's relations and writes the number and total size of the files that belong to none to `run/stray-files.json`. The upgrade's own room is counted without them. When the space is too little with such files there, the error names their number and size and points to `saveslot doctor`, and the service log's `failed` line adds `stray_files` and `stray_bytes`. `saveslot doctor` has a "stray files" item, read from that file, so it is checked also when the service is failed or not running: a reminder with their number and size, and, past 1% of the data directory or after an upgrade failed for want of space, how to reclaim them (put the backup back when it still matches the storage, the storage has not been opened since and the backup holds fewer of these files, export and import into a new home otherwise). A backup's `backup.json` records the stray files it holds. A comparison that fails is logged (`stray_files_not_compared`) and does not stop the start. `run/last-failure.json` keeps why the backup was not made (`backup`). The backend's `open` takes `onStrayFiles` (told the files, or nothing when they could not be compared, and the open's owner token), and `UpgradeAhead` carries `stray`.
- 0de0818: In server mode, a tenant whose storage format upgrade fails on opening (`upgrade_failed`: a statement of the step, or its proof) is not upgraded again on every use: the process remembers the failure and tries again after a back-off of a minute, doubling while it keeps failing, an hour at most. Meanwhile the tenant's uses are answered as the failure was, without opening its storage or taking a place among the open tenants, and the service log has `upgrade_failed` once per wait, at its first refusal, with the tenant, its database, `backoff: true` and `next_at`. Another failure of an opening is not remembered; an opening that succeeds forgets the tenant, and a new database for the tenant (an import's swap, a rebuild) is opened at its next use; a restart tries again at once, and each process keeps its own back-off. `server restore`, `server user` and `server init` do not back off. The kernel exports the back-off as `nextRetryDelay` (`RETRY_FIRST_MS`, `RETRY_MAX_MS`), which the residue clean-up's back-off now uses too, in place of `nextResidueDelay` (`RESIDUE_RETRY_FIRST_MS`, `RESIDUE_RETRY_MAX_MS`, not yet released); the pool tells a refusal through its option `onUpgradeBackoff`.

### Patch Changes

- f531e91: Opening a tenant reconciles the deletion registry with the log, in both modes (the control plane's registry in the server mode): an entry a crash left behind the log is corrected, and one the log lacks is added. A registry in a state the log cannot have reached (the storage went back without the restore flow) stops the tenant as `log_behind_deletion_registry`, naming each deletion with the registry's state and the log's; the local service writes them on its `failed` line.
- ffedb5c: Server mode: dropping an import's staging database, or the database an import replaced, no longer goes ahead on a decision a `server restore` may have overturned. Just before the drop, the tenant directory is read again on the control database connection it was first read on: if that connection broke meanwhile, or the directory names the database again, nothing is dropped (`discard_deferred`), the record is kept and the next opening tries again. A restore during a break of the server's control database connection could otherwise have had the tenant's restored database dropped.
- Updated dependencies [8e0eb8d]
- Updated dependencies [326df3a]
- Updated dependencies [bbb04a6]
- Updated dependencies [10295c9]
- Updated dependencies [6bd1df2]
- Updated dependencies [7cf1406]
- Updated dependencies [50a8ef7]
- Updated dependencies [89217a5]
- Updated dependencies [f531e91]
- Updated dependencies [ffedb5c]
- Updated dependencies [e258c51]
- Updated dependencies [8c748b6]
- Updated dependencies [bfafd04]
- Updated dependencies [3383f4a]
- Updated dependencies [470508d]
- Updated dependencies [4e75cc0]
- Updated dependencies [8a1c8d7]
- Updated dependencies [8a1c8d7]
- Updated dependencies [8a1c8d7]
- Updated dependencies [303b0f7]
- Updated dependencies [b5c12a5]
- Updated dependencies [d5cf40e]
- Updated dependencies [f29f0a8]
- Updated dependencies [0a51ab1]
- Updated dependencies [ad69d55]
- Updated dependencies [494ee94]
- Updated dependencies [0dc84dd]
- Updated dependencies [7302fc2]
- Updated dependencies [1793a55]
- Updated dependencies [1c95901]
- Updated dependencies [50ff83c]
- Updated dependencies [1df5435]
- Updated dependencies [3d8622f]
- Updated dependencies [98a43eb]
- Updated dependencies [b8c6865]
- Updated dependencies [b8e949b]
- Updated dependencies [a936f3b]
- Updated dependencies [77966d2]
- Updated dependencies [8262c91]
- Updated dependencies [cdc3e02]
- Updated dependencies [21f5c33]
- Updated dependencies [8dacc53]
- Updated dependencies [0de0818]
- Updated dependencies [6c39241]
- Updated dependencies [282ae48]
  - @fluxvita/saveslot-server@0.4.0-rc.0
  - @fluxvita/saveslot-service@0.4.0-rc.0
  - @fluxvita/saveslot-store-postgres@0.4.0-rc.0
  - @fluxvita/saveslot-store-pglite@0.4.0-rc.0

## 0.3.0

### Minor Changes

- 58964e1: Server mode: authorization codes, device codes and grants record the login they came from, and for the external login its platform session (`login`, `login_sid`). The control database's tables upgrade at `server start` or `server init`: the control plane's to format 3 (an index of credentials by grant), the authorization server's to 4 (the source columns; every user session grant made before is voided, and the codes in flight are cleared, so the CLI signs in again once while connections are not affected), and the external login's to 2 (ended sessions recorded, a login's platform session required). With the external login, an identity assertion without `sid` is refused.
  
  Signing out now ends what the login issued. On the local accounts, `/account/logout` voids the user sessions and the codes not yet redeemed that came from that web login. With the external login, the platform posts its back-channel sign-out to `POST /oauth/identity/logout` (a logout token, `typ` `logout+jwt`): with `sid`, that platform session's web logins, codes and user sessions end; with `sub` only, all of the account's. Connections are not affected. The session or account is recorded for 150 seconds, so an identity assertion the platform signed before the sign-out and that arrives after it makes no login or session. An identity assertion with `typ` `logout+jwt` or an `events` claim is refused. A credential of a grant is written only while the grant is not voided, and the sweep deletes user session grants a day old that have neither a credential nor a refresh token left. `server init` now prints, under each set of tables it upgraded, each step with what it counted (grants voided, credentials deleted), as the `control_upgrade_step` log line names them.
- 5f7c63f: Server mode: an import holds its tenant across processes. Step ④ seals the target database (`PostgresTenantStore.seal`, a write under the tenant's lock that checks the log holds the genesis event only): from then on a write of the tenant from any process is refused (`unavailable`, `importing`), one waiting on the lock included. Before step ①, the import takes the tenant's holder lock on a control database connection of its own and writes `tenants.import_holder`; another process's import is `rate_limited` (`busy`), and a use of the tenant elsewhere reads the mark and gets `importing` while the lock is held. When the import's process ended midway, the next use takes the lock, finishes or rolls the import back by the re-entry rules, lifts the seal, and clears the mark last. A staging database is dropped on opening only with no holder; the database a swap replaced no longer pushes the high water when closed. Each import uses one more connection to the control database. The kernel's `TenantStore` port gains the optional `seal` and `unseal`, `abortImportOnOpen` an optional `unseal`, `TenantPool` the `holders` option, and `TenantEntry` `importHolder`; `controlImportHolders` and `holderLockKey` are added. An import whose holder connection goes away while its process lives stops before its seal and its swap (`ImportHoldLost`): it confirms its hold on that connection right before ④ and swaps in the same transaction as the confirmation. ①'s staging database and ④'s marker are written on that connection too, each in a transaction with the confirmation, and ⑤ swaps in only the import's own staging database. An import that fails leaving ④'s marker or a seal behind keeps its mark and releases the lock, so that the next use in any process finishes it; a hold clears only its own mark (`ImportHold.clear` takes the import ID). An opening that would take up the anchor's import marker or lift a seal takes the holder lock first and reads the directory row again under it. An opening lifts a seal that neither the anchor's import marker nor a holder's mark accounts for (`tenant_seal_lifted`), and an open tenant whose write was refused as sealed with no holder's mark is opened again by the next use (`tenant_reopened`, reason `sealed`). `swapInStagingIn`, `setStagingIn` and `controlAnchorsOn` are added. The connection a process opens to finish an import or lift a seal is one at a time in a process, another tenant to finish meanwhile answered `unavailable` (`importing`): the connection budget counts 6 fixed connections per process, not 4: one control database connection and one tenant database connection for finishing. A seal is lifted only by the import ID it records: the kernel's `TenantStore.unseal` takes the import ID (PGlite implements neither `seal` nor `unseal`), and `seal` replaces a seal already there with its own ID. A finisher writes the anchor's markers on its holder connection, each in one transaction with a check that it still holds the lock, and confirms the lock before each lift of a seal, as an import taking up an earlier one does; holder connections turn `idle_session_timeout` off.
- 16d5f4c: Server mode: more than one server process can run on one control database. The "server is running" lock is held shared by running processes and alone by a start that finds no other process, which upgrades the control database and records the shared settings' fingerprint before it goes down to shared with no gap. A start that cannot have it alone waits for it at most 30 seconds, each try alone first and then shared; SIGTERM or SIGINT ends the wait at once with exit code 0. Had alone, it upgrades and records as above, so of several starts waiting at once one has it alone and the others have it shared after. Had shared, it changes nothing: a control database of an older format is refused with exit code 5 (every process to be stopped and one to upgrade it alone), settings that differ from the recorded ones are refused with exit code 5, so is a control database with no settings recorded, and a wait that ends unanswered exits with code 7, saying that the lock is held alone (a restore, an upgrade, or another server starting). `server restore` and the control database's upgrade still take the lock alone, so they run only with no server running. Two processes creating one user's tenant at once both get it: the one whose genesis comes second opens the tenant the other made instead of failing. The daemon's `server-lock` gains `shareServerLock`, `awaitServerLock` and `releaseSharedServerLock`; `runServer` gains a `signal` option and the `ControlUpgradeNeedsAlone`, `ServerConfigNotRecorded` and `ServerStartStopped` refusals; the service gains `ConfigFingerprintNotRecorded`.
- 041718e: With the external login configured, an operator can disable and enable an account: `saveslot server user disable --subject <account ID>` (and `enable`), with `--issuer` defaulting to the configured issuer. While it is disabled, every credential of its tenant (CLI sessions, their refresh, connection instances) is refused as `account_disabled`; enabled, the same tokens work again. An account not there gives exit code 4. It runs while the server is running.
- 51ea094: The local service process starts with V8's baseline compiler only (Node's `--liftoff-only`), a new setting `service.low_memory`, on by default: its resident memory roughly halves (idle after a load of 34k rows, about 960 MB down to about 410 MB), and SQL runs 1.3 to 2 times slower. `saveslot config set service.low_memory off` turns it off at the next start (`saveslot config --help` names it among the keys `config set` takes); a start-at-login job takes it at `saveslot service install`. `/health` gives `low_memory`, `saveslot status` shows it, and `saveslot doctor` reminds when the running service or the start-at-login job differs from `config.toml`.

### Patch Changes

- 5368c5b: When `SAVESLOT_TOKEN` is set and is not a connection instance token, the CLI now says the variable is the cause and which case it is (empty, the user session token, another form), with what to do, instead of one sentence naming four possible files. `CredentialError` has three new codes for these: `token_empty`, `token_session` and `token_malformed`; `malformed` is now only about the session file, `profiles.json` and a profile's credentials file. `saveslot mcp` tells the same cases apart on standard error: `no_token` (not set or empty), `session_token`, `malformed_token`. A profile that does not exist (`saveslot profile use`, `--profile`) now exits 4, not found, instead of 6.
- a5f362a: The control database's four groups of tables (the control plane's own, remote authorization's, the local accounts' and the external login's) are now checked and upgraded the same way: only `saveslot server start` and `saveslot server init`, holding the server lock alone, upgrade an older format, every group in a fixed order once all of them have been read. Any other command, and either of those while another server runs, refuses an older format with exit code 5, names the group, and changes nothing; `saveslot server user …` and `saveslot server restore` now check all four groups first. The upgrade's log entries carry the group (`tables`), and a step's counts. No group's format changes here.
- 876f4a9: On a Linux without glibc, such as Alpine, a command that takes the local home's lock (`init`, `start`, `stop`, `status`, `setup`) no longer ends in a stack trace: it says in one line that the lock cannot be taken on this platform and that macOS, or Linux with glibc, is needed, and exits with code 5. Commands that take no lock run as before.
- Updated dependencies [3656884]
- Updated dependencies [a5f362a]
- Updated dependencies [8d23cf5]
- Updated dependencies [75bb9d1]
- Updated dependencies [a517eec]
- Updated dependencies [5d9dd05]
- Updated dependencies [e6f1f2e]
- Updated dependencies [65a9ff7]
- Updated dependencies [58964e1]
- Updated dependencies [e6f1f2e]
- Updated dependencies [e129f0c]
- Updated dependencies [508035f]
- Updated dependencies [c7de613]
- Updated dependencies [5d9dd05]
- Updated dependencies [33b3b6c]
- Updated dependencies [40d2b26]
- Updated dependencies [2a34690]
- Updated dependencies [876f4a9]
- Updated dependencies [cf42915]
- Updated dependencies [eeea3ad]
- Updated dependencies [8fd027c]
- Updated dependencies [b1450cb]
- Updated dependencies [6b31abb]
- Updated dependencies [13d4485]
- Updated dependencies [5f7c63f]
- Updated dependencies [16d5f4c]
- Updated dependencies [51ea094]
- Updated dependencies [1e6fe07]
- Updated dependencies [75bb9d1]
  - @fluxvita/saveslot-server@0.3.0
  - @fluxvita/saveslot-service@0.3.0
  - @fluxvita/saveslot-store-postgres@0.3.0
  - @fluxvita/saveslot-store-pglite@0.3.0

## 0.3.0-rc.1

### Patch Changes

- Updated dependencies [1e6fe07]
  - @fluxvita/saveslot-server@0.3.0-rc.1
  - @fluxvita/saveslot-service@0.3.0-rc.1
  - @fluxvita/saveslot-store-pglite@0.3.0-rc.1
  - @fluxvita/saveslot-store-postgres@0.3.0-rc.1

## 0.3.0-rc.0

### Minor Changes

- 58964e1: Server mode: authorization codes, device codes and grants record the login they came from, and for the external login its platform session (`login`, `login_sid`). The control database's tables upgrade at `server start` or `server init`: the control plane's to format 3 (an index of credentials by grant), the authorization server's to 4 (the source columns; every user session grant made before is voided, and the codes in flight are cleared, so the CLI signs in again once while connections are not affected), and the external login's to 2 (ended sessions recorded, a login's platform session required). With the external login, an identity assertion without `sid` is refused.
  
  Signing out now ends what the login issued. On the local accounts, `/account/logout` voids the user sessions and the codes not yet redeemed that came from that web login. With the external login, the platform posts its back-channel sign-out to `POST /oauth/identity/logout` (a logout token, `typ` `logout+jwt`): with `sid`, that platform session's web logins, codes and user sessions end; with `sub` only, all of the account's. Connections are not affected. The session or account is recorded for 150 seconds, so an identity assertion the platform signed before the sign-out and that arrives after it makes no login or session. An identity assertion with `typ` `logout+jwt` or an `events` claim is refused. A credential of a grant is written only while the grant is not voided, and the sweep deletes user session grants a day old that have neither a credential nor a refresh token left. `server init` now prints, under each set of tables it upgraded, each step with what it counted (grants voided, credentials deleted), as the `control_upgrade_step` log line names them.
- 5f7c63f: Server mode: an import holds its tenant across processes. Step ④ seals the target database (`PostgresTenantStore.seal`, a write under the tenant's lock that checks the log holds the genesis event only): from then on a write of the tenant from any process is refused (`unavailable`, `importing`), one waiting on the lock included. Before step ①, the import takes the tenant's holder lock on a control database connection of its own and writes `tenants.import_holder`; another process's import is `rate_limited` (`busy`), and a use of the tenant elsewhere reads the mark and gets `importing` while the lock is held. When the import's process ended midway, the next use takes the lock, finishes or rolls the import back by the re-entry rules, lifts the seal, and clears the mark last. A staging database is dropped on opening only with no holder; the database a swap replaced no longer pushes the high water when closed. Each import uses one more connection to the control database. The kernel's `TenantStore` port gains the optional `seal` and `unseal`, `abortImportOnOpen` an optional `unseal`, `TenantPool` the `holders` option, and `TenantEntry` `importHolder`; `controlImportHolders` and `holderLockKey` are added. An import whose holder connection goes away while its process lives stops before its seal and its swap (`ImportHoldLost`): it confirms its hold on that connection right before ④ and swaps in the same transaction as the confirmation. ①'s staging database and ④'s marker are written on that connection too, each in a transaction with the confirmation, and ⑤ swaps in only the import's own staging database. An import that fails leaving ④'s marker or a seal behind keeps its mark and releases the lock, so that the next use in any process finishes it; a hold clears only its own mark (`ImportHold.clear` takes the import ID). An opening that would take up the anchor's import marker or lift a seal takes the holder lock first and reads the directory row again under it. An opening lifts a seal that neither the anchor's import marker nor a holder's mark accounts for (`tenant_seal_lifted`), and an open tenant whose write was refused as sealed with no holder's mark is opened again by the next use (`tenant_reopened`, reason `sealed`). `swapInStagingIn`, `setStagingIn` and `controlAnchorsOn` are added. The connection a process opens to finish an import or lift a seal is one at a time in a process, another tenant to finish meanwhile answered `unavailable` (`importing`): the connection budget counts 6 fixed connections per process, not 4: one control database connection and one tenant database connection for finishing. A seal is lifted only by the import ID it records: the kernel's `TenantStore.unseal` takes the import ID (PGlite implements neither `seal` nor `unseal`), and `seal` replaces a seal already there with its own ID. A finisher writes the anchor's markers on its holder connection, each in one transaction with a check that it still holds the lock, and confirms the lock before each lift of a seal, as an import taking up an earlier one does; holder connections turn `idle_session_timeout` off.
- 16d5f4c: Server mode: more than one server process can run on one control database. The "server is running" lock is held shared by running processes and alone by a start that finds no other process, which upgrades the control database and records the shared settings' fingerprint before it goes down to shared with no gap. A start that cannot have it alone waits for it at most 30 seconds, each try alone first and then shared; SIGTERM or SIGINT ends the wait at once with exit code 0. Had alone, it upgrades and records as above, so of several starts waiting at once one has it alone and the others have it shared after. Had shared, it changes nothing: a control database of an older format is refused with exit code 5 (every process to be stopped and one to upgrade it alone), settings that differ from the recorded ones are refused with exit code 5, so is a control database with no settings recorded, and a wait that ends unanswered exits with code 7, saying that the lock is held alone (a restore, an upgrade, or another server starting). `server restore` and the control database's upgrade still take the lock alone, so they run only with no server running. Two processes creating one user's tenant at once both get it: the one whose genesis comes second opens the tenant the other made instead of failing. The daemon's `server-lock` gains `shareServerLock`, `awaitServerLock` and `releaseSharedServerLock`; `runServer` gains a `signal` option and the `ControlUpgradeNeedsAlone`, `ServerConfigNotRecorded` and `ServerStartStopped` refusals; the service gains `ConfigFingerprintNotRecorded`.
- 041718e: With the external login configured, an operator can disable and enable an account: `saveslot server user disable --subject <account ID>` (and `enable`), with `--issuer` defaulting to the configured issuer. While it is disabled, every credential of its tenant (CLI sessions, their refresh, connection instances) is refused as `account_disabled`; enabled, the same tokens work again. An account not there gives exit code 4. It runs while the server is running.
- 51ea094: The local service process starts with V8's baseline compiler only (Node's `--liftoff-only`), a new setting `service.low_memory`, on by default: its resident memory roughly halves (idle after a load of 34k rows, about 960 MB down to about 410 MB), and SQL runs 1.3 to 2 times slower. `saveslot config set service.low_memory off` turns it off at the next start (`saveslot config --help` names it among the keys `config set` takes); a start-at-login job takes it at `saveslot service install`. `/health` gives `low_memory`, `saveslot status` shows it, and `saveslot doctor` reminds when the running service or the start-at-login job differs from `config.toml`.

### Patch Changes

- 5368c5b: When `SAVESLOT_TOKEN` is set and is not a connection instance token, the CLI now says the variable is the cause and which case it is (empty, the user session token, another form), with what to do, instead of one sentence naming four possible files. `CredentialError` has three new codes for these: `token_empty`, `token_session` and `token_malformed`; `malformed` is now only about the session file, `profiles.json` and a profile's credentials file. `saveslot mcp` tells the same cases apart on standard error: `no_token` (not set or empty), `session_token`, `malformed_token`. A profile that does not exist (`saveslot profile use`, `--profile`) now exits 4, not found, instead of 6.
- a5f362a: The control database's four groups of tables (the control plane's own, remote authorization's, the local accounts' and the external login's) are now checked and upgraded the same way: only `saveslot server start` and `saveslot server init`, holding the server lock alone, upgrade an older format, every group in a fixed order once all of them have been read. Any other command, and either of those while another server runs, refuses an older format with exit code 5, names the group, and changes nothing; `saveslot server user …` and `saveslot server restore` now check all four groups first. The upgrade's log entries carry the group (`tables`), and a step's counts. No group's format changes here.
- 876f4a9: On a Linux without glibc, such as Alpine, a command that takes the local home's lock (`init`, `start`, `stop`, `status`, `setup`) no longer ends in a stack trace: it says in one line that the lock cannot be taken on this platform and that macOS, or Linux with glibc, is needed, and exits with code 5. Commands that take no lock run as before.
- Updated dependencies [3656884]
- Updated dependencies [a5f362a]
- Updated dependencies [8d23cf5]
- Updated dependencies [75bb9d1]
- Updated dependencies [a517eec]
- Updated dependencies [5d9dd05]
- Updated dependencies [e6f1f2e]
- Updated dependencies [65a9ff7]
- Updated dependencies [58964e1]
- Updated dependencies [e6f1f2e]
- Updated dependencies [e129f0c]
- Updated dependencies [508035f]
- Updated dependencies [c7de613]
- Updated dependencies [5d9dd05]
- Updated dependencies [33b3b6c]
- Updated dependencies [40d2b26]
- Updated dependencies [2a34690]
- Updated dependencies [876f4a9]
- Updated dependencies [cf42915]
- Updated dependencies [eeea3ad]
- Updated dependencies [8fd027c]
- Updated dependencies [b1450cb]
- Updated dependencies [6b31abb]
- Updated dependencies [13d4485]
- Updated dependencies [5f7c63f]
- Updated dependencies [16d5f4c]
- Updated dependencies [51ea094]
- Updated dependencies [75bb9d1]
  - @fluxvita/saveslot-server@0.3.0-rc.0
  - @fluxvita/saveslot-service@0.3.0-rc.0
  - @fluxvita/saveslot-store-postgres@0.3.0-rc.0
  - @fluxvita/saveslot-store-pglite@0.3.0-rc.0

## 0.2.2

### Patch Changes

- Updated dependencies [ad58e29]
- Updated dependencies [8752616]
- Updated dependencies [2d51ae1]
  - @fluxvita/saveslot-server@0.2.2
  - @fluxvita/saveslot-service@0.2.2
  - @fluxvita/saveslot-store-pglite@0.2.2
  - @fluxvita/saveslot-store-postgres@0.2.2

## 0.2.1

### Patch Changes

- 3324024: `saveslot <command> --help` prints that command's own usage lines and the options, instead of every command; `saveslot --help` still prints them all, and now lists the `server …` commands too. `saveslot config set` of a key this version does not use (such as `http.loopback`) says it cannot be set and names the keys that can, instead of telling you to remove it from the file; `saveslot config --help` names every key `config set` takes, now including `upgrade.backup`.
- e53f057: The authorization page can show apps the deployment knows by their name and icon. A new setting, `SAVESLOT_KNOWN_APPS`, names a JSON file listing apps, each a name, an icon and its hosts. When a request comes from one of those hosts (a client document's address, or the `https` address a self-registered app returns to), the page says "**Cursor** wants access to your saveslot" with the icon, prefills that name for the connection, and no longer says "an app calling itself". Loopback and app-scheme returns are never matched. A file that cannot be read, or an entry out of rule, refuses to start the server. Without the setting the page is unchanged.
- Updated dependencies [e53f057]
- Updated dependencies [2c65bf4]
- Updated dependencies [554207e]
- Updated dependencies [6206f87]
- Updated dependencies [1174b26]
  - @fluxvita/saveslot-server@0.2.1
  - @fluxvita/saveslot-service@0.2.1
  - @fluxvita/saveslot-store-pglite@0.2.1
  - @fluxvita/saveslot-store-postgres@0.2.1

## 0.2.0

### Minor Changes

- d5d9c8f: Before the local service upgrades a storage format in place, it backs the home's data up next to the home, as a home the version before can open; saveslot never removes it. A failed backup stops the upgrade at step `backup`, and `saveslot start` says what to do. It can be skipped with `upgrade.backup = false` or `saveslot start --no-upgrade-backup`.
- a56780a: Server mode takes dynamic client registration (RFC 7591) at `POST /oauth/register`, named as `registration_endpoint` in the authorization server metadata, so hosts that publish no client ID metadata document (Cursor and others) can sign in. Registering stores nothing: the client ID carries what was registered, signed with a key derived from the handle key file, and an authorized client is known by its grants afterwards. The authorization page shows where such a client returns to as its identity and its name only as its own claim, with only reading ticked. Turn it off with `SAVESLOT_OAUTH_DCR=off`. `saveslot connect cursor --profile <server>` now gives the address-only entry.
- 581d07e: Server mode: a new optional setting, `SAVESLOT_SETUP_URL`, names the page that shows how to connect an agent to the deployment. When it is set, the OAuth metadata gives it as `resource_documentation` and `service_documentation`, so an agent that only has the MCP address can find the steps.
- 3ae6e08: Server mode can write a record for each call. With `SAVESLOT_CALL_RECORDS=on` (off by default), the server writes one line of JSON on the standard output at the end of each call that passed authentication: one per `/v1` request and one per MCP tool call. The record says who made the call (tenant, actor, how the credential came to be), what the call was (surface, operation, route), how it ended (outcome, the contract's reason, an incident), and what it did to the tenant's log (appended, replayed or none, with the operation number and restore count). It holds no content: no names, no task, no keys, no values. Every `/v1` answer to an authenticated call on a route gives the call's ID in the `Saveslot-Call` header, readable cross-origin, whether records are on or not. Records never hold a call up: past a bound, or when the output fails, they are dropped, and the drops are counted in a `call_record_failed` warning at most once a minute.
- 27d9ac0: Server mode: the control database's format is 2, and `server start` and `server init` upgrade a format 1 control database while no other server runs on it (holding the server lock alone), each step logged (`control_upgrading`, `control_upgrade_step`, `control_upgraded`; `control_upgrade_failed` with the step and the SQLSTATE). `tenants` gains an `import_holder` column, written by nothing yet. `server start` records a fingerprint of the settings every process must share (trusted proxies, public URL, allowed origins, the login, the handle key IDs, the cell's PostgreSQL server) in the control database, as hashes only, and logs `config_fingerprint_changed` with the names of the settings that changed. The local accounts' login form keys are derived from the handle key file instead of made at random by each process, so a form one process gave is taken by another and a restart no longer expires it; tokens name their key. `CursorKeys.derive`, `PostgresBackend.clusterIdentity` and the fingerprint functions are added; `LocalIdentity` takes `formKeys`.
- d5d9c8f: A store whose storage format is older is upgraded in place when it is opened, step by step, and a store of a newer format than this version knows is refused (`format_too_new`; one too old to upgrade, `format_too_old`). No upgrade step exists yet. While an upgrade runs, the local service's `/health` says `starting` with the step, `saveslot mcp` answers each call `unavailable` naming it, and a failed upgrade is `upgrade_failed` with its step, after which `saveslot start` exits with code 5.

### Patch Changes

- f1fe62e: `saveslot doctor` asks the local service for the hosts' connection instances and their reads only when the service says it is ready, and gives each of these calls up after 10 seconds instead of 60. A service that accepts the connection and does not answer no longer holds `doctor` for a minute at the hosts' step.
- deabb94: `saveslot doctor` gives a reminder for a host whose connection instances have no read besides their self-check, with how that host allows saveslot's tools (Claude Code: allow them when it asks; with `claude -p`, add `--allowedTools "mcp__saveslot"`). A host that has not allowed the tools refuses the agent's calls before they reach saveslot, and without a terminal nothing asks, so a run wrote nothing and said nothing. The reminder is inferred from saveslot's own reads, so a host just connected and not yet used gets it too; it does not change the exit code.
- d5d9c8f: `saveslot init` refuses a data directory that is already there and not empty (exit code 5), before it makes anything of the home, and says how to carry data over with export and import. Before, it opened what was there, which could upgrade an older store in place without a backup and then fail.
- 1d8dfd8: Server mode has a readiness endpoint and a bounded shutdown. `GET /ready` (no token) answers 200 only while the server is ready and 503 while it starts, stops or has failed; the image's health check now asks it, and `/health` still answers 200 in every state. On SIGTERM or SIGINT the server keeps serving for `SAVESLOT_SHUTDOWN_DRAIN` seconds (default 10) with `/ready` at 503, then takes no new connections and waits at most `SAVESLOT_SHUTDOWN_TIMEOUT` seconds (default 30) for the requests in progress before closing the connections still open, then closes the tenants within 10 seconds and releases its lock. A second signal skips what is left of the waits. Before, a client that never finished sending its request body kept the server from stopping, and a request that finished during the stop kept its keep-alive connection open for another five seconds. The container's termination grace period must cover the three steps; the example compose file sets `stop_grace_period: 1m`.
- 9bf87e1: A tenant whose database connection went away (the database restarted, a middlebox or an operator ended it) is opened again on its next use, and so is a tenant whose directory now names another database: before, every request to that tenant failed with `internal` until the tenant was closed for being idle. Uses still on the old connection finish first. When opening it again cannot reach the database, the request is answered `unavailable` (`busy`, `retry_after` 1) and the next use tries once more. Each reopen is logged as the warning `tenant_reopened` with the tenant and the reason (`connection` or `database`).
- 6b8cf09: `saveslot server restore` can name the tenant by its local account's name (`--user <name>`) instead of its ID (`--tenant <tenant>`): exactly one of the two. An account that is not there is exit code 4; an account whose tenant is not made yet, or `--user` with the external login configured, is exit code 5.
- 81220c3: Server mode says which step of a storage format upgrade failed, and nothing of the database's own message. The server log gets `upgrade_failed` with the tenant's database, the step (such as `5->6`) and the SQLSTATE; `server restore`, `server user` and `server init` write the same to standard error, with what to do, and exit 5, where `server restore` used to let the database's message, which may quote stored values, reach standard error. `server restore` and `server user` now log a tenant's upgrade step by step, as `server start` does. The MCP bridge no longer logs `autostart_exit_7` when the service it started is upgrading its store: that is said as `service_upgrading`.
- 01e6898: A local service that is stopping answers `/v1` with `unavailable` reason `stopping` and a `retry_after`, and one that has failed with `stopping` and none, instead of `starting`; in server mode, a `/v1` request while the server stops or after its control database is lost gets the contract's `{error}` body (`unavailable`, `stopping`) rather than a bare 503. `GET /v1/slots/{slot}/policy` refuses `X-Task-Id`, as a management endpoint; `GET /v1/slots/{slot}/tables` with no `tables` reports it `missing`, not `malformed`.
- 7f6d922: Server mode keeps at most `SAVESLOT_TENANT_CONNECTIONS` tenants open per process (default 50), each on one database connection. A tenant to be opened past the limit has the tenant idle for longest closed for it (one whose close failed is tried again); with none idle, its request waits up to 5 seconds and then gets `unavailable` (`busy`) to retry. A request's tenant is not idle between its authentication and the end of its response. A database that refuses the connection as too many (SQLSTATE 53300) gets the same answer, where it used to be `internal`. How long an idle tenant stays open is now `SAVESLOT_TENANT_IDLE` (default 300 seconds).
  
  Tenants are created one at a time in a process, and databases dropped one at a time, so that each process holds at most four connections besides its tenants' and its imports'. A creation waiting more than 5 seconds is answered busy for now: an external login's first sign-in gets 503 with `Retry-After`, the token endpoint `temporarily_unavailable`, and `server user` and `server init` exit 7.
- Updated dependencies [0e16a31]
- Updated dependencies [fa9ac1a]
- Updated dependencies [d5d9c8f]
- Updated dependencies [12c23c6]
- Updated dependencies [d5d9c8f]
- Updated dependencies [11985ef]
- Updated dependencies [68dfce0]
- Updated dependencies [d5d9c8f]
- Updated dependencies [d5d9c8f]
- Updated dependencies [d5d9c8f]
- Updated dependencies [d5d9c8f]
- Updated dependencies [d5d9c8f]
- Updated dependencies [7dd7cb1]
- Updated dependencies [4e30bbc]
- Updated dependencies [62a8144]
- Updated dependencies [d178ff0]
- Updated dependencies [d638c19]
- Updated dependencies [8740f65]
- Updated dependencies [a56780a]
- Updated dependencies [9df0aff]
- Updated dependencies [581d07e]
- Updated dependencies [1d85a28]
- Updated dependencies [90ab30a]
- Updated dependencies [d5d9c8f]
- Updated dependencies [d5d9c8f]
- Updated dependencies [d8aa2e3]
- Updated dependencies [3ae6e08]
- Updated dependencies [7718018]
- Updated dependencies [27d9ac0]
- Updated dependencies [51f75c4]
- Updated dependencies [a7d57b0]
- Updated dependencies [9bf87e1]
- Updated dependencies [81220c3]
- Updated dependencies [01e6898]
- Updated dependencies [d5d9c8f]
- Updated dependencies [d5d9c8f]
- Updated dependencies [7f6d922]
- Updated dependencies [d5d9c8f]
  - @fluxvita/saveslot-server@0.2.0
  - @fluxvita/saveslot-service@0.2.0
  - @fluxvita/saveslot-store-pglite@0.2.0
  - @fluxvita/saveslot-store-postgres@0.2.0

## 0.2.0-rc.2

### Minor Changes

- 581d07e: Server mode: a new optional setting, `SAVESLOT_SETUP_URL`, names the page that shows how to connect an agent to the deployment. When it is set, the OAuth metadata gives it as `resource_documentation` and `service_documentation`, so an agent that only has the MCP address can find the steps.

### Patch Changes

- Updated dependencies [11985ef]
- Updated dependencies [68dfce0]
- Updated dependencies [581d07e]
  - @fluxvita/saveslot-server@0.2.0-rc.2
  - @fluxvita/saveslot-service@0.2.0-rc.2
  - @fluxvita/saveslot-store-pglite@0.2.0-rc.2
  - @fluxvita/saveslot-store-postgres@0.2.0-rc.2

## 0.2.0-rc.1

### Minor Changes

- a56780a: Server mode takes dynamic client registration (RFC 7591) at `POST /oauth/register`, named as `registration_endpoint` in the authorization server metadata, so hosts that publish no client ID metadata document (Cursor and others) can sign in. Registering stores nothing: the client ID carries what was registered, signed with a key derived from the handle key file, and an authorized client is known by its grants afterwards. The authorization page shows where such a client returns to as its identity and its name only as its own claim, with only reading ticked. Turn it off with `SAVESLOT_OAUTH_DCR=off`. `saveslot connect cursor --profile <server>` now gives the address-only entry.
- 27d9ac0: Server mode: the control database's format is 2, and `server start` and `server init` upgrade a format 1 control database while no other server runs on it (holding the server lock alone), each step logged (`control_upgrading`, `control_upgrade_step`, `control_upgraded`; `control_upgrade_failed` with the step and the SQLSTATE). `tenants` gains an `import_holder` column, written by nothing yet. `server start` records a fingerprint of the settings every process must share (trusted proxies, public URL, allowed origins, the login, the handle key IDs, the cell's PostgreSQL server) in the control database, as hashes only, and logs `config_fingerprint_changed` with the names of the settings that changed. The local accounts' login form keys are derived from the handle key file instead of made at random by each process, so a form one process gave is taken by another and a restart no longer expires it; tokens name their key. `CursorKeys.derive`, `PostgresBackend.clusterIdentity` and the fingerprint functions are added; `LocalIdentity` takes `formKeys`.

### Patch Changes

- Updated dependencies [a56780a]
- Updated dependencies [27d9ac0]
  - @fluxvita/saveslot-service@0.2.0-rc.1
  - @fluxvita/saveslot-server@0.2.0-rc.1
  - @fluxvita/saveslot-store-postgres@0.2.0-rc.1
  - @fluxvita/saveslot-store-pglite@0.2.0-rc.1

## 0.2.0-rc.0

### Minor Changes

- d5d9c8f: Before the local service upgrades a storage format in place, it backs the home's data up next to the home, as a home the version before can open; saveslot never removes it. A failed backup stops the upgrade at step `backup`, and `saveslot start` says what to do. It can be skipped with `upgrade.backup = false` or `saveslot start --no-upgrade-backup`.
- 3ae6e08: Server mode can write a record for each call. With `SAVESLOT_CALL_RECORDS=on` (off by default), the server writes one line of JSON on the standard output at the end of each call that passed authentication: one per `/v1` request and one per MCP tool call. The record says who made the call (tenant, actor, how the credential came to be), what the call was (surface, operation, route), how it ended (outcome, the contract's reason, an incident), and what it did to the tenant's log (appended, replayed or none, with the operation number and restore count). It holds no content: no names, no task, no keys, no values. Every `/v1` answer to an authenticated call on a route gives the call's ID in the `Saveslot-Call` header, readable cross-origin, whether records are on or not. Records never hold a call up: past a bound, or when the output fails, they are dropped, and the drops are counted in a `call_record_failed` warning at most once a minute.
- d5d9c8f: A store whose storage format is older is upgraded in place when it is opened, step by step, and a store of a newer format than this version knows is refused (`format_too_new`; one too old to upgrade, `format_too_old`). No upgrade step exists yet. While an upgrade runs, the local service's `/health` says `starting` with the step, `saveslot mcp` answers each call `unavailable` naming it, and a failed upgrade is `upgrade_failed` with its step, after which `saveslot start` exits with code 5.

### Patch Changes

- f1fe62e: `saveslot doctor` asks the local service for the hosts' connection instances and their reads only when the service says it is ready, and gives each of these calls up after 10 seconds instead of 60. A service that accepts the connection and does not answer no longer holds `doctor` for a minute at the hosts' step.
- deabb94: `saveslot doctor` gives a reminder for a host whose connection instances have no read besides their self-check, with how that host allows saveslot's tools (Claude Code: allow them when it asks; with `claude -p`, add `--allowedTools "mcp__saveslot"`). A host that has not allowed the tools refuses the agent's calls before they reach saveslot, and without a terminal nothing asks, so a run wrote nothing and said nothing. The reminder is inferred from saveslot's own reads, so a host just connected and not yet used gets it too; it does not change the exit code.
- d5d9c8f: `saveslot init` refuses a data directory that is already there and not empty (exit code 5), before it makes anything of the home, and says how to carry data over with export and import. Before, it opened what was there, which could upgrade an older store in place without a backup and then fail.
- 1d8dfd8: Server mode has a readiness endpoint and a bounded shutdown. `GET /ready` (no token) answers 200 only while the server is ready and 503 while it starts, stops or has failed; the image's health check now asks it, and `/health` still answers 200 in every state. On SIGTERM or SIGINT the server keeps serving for `SAVESLOT_SHUTDOWN_DRAIN` seconds (default 10) with `/ready` at 503, then takes no new connections and waits at most `SAVESLOT_SHUTDOWN_TIMEOUT` seconds (default 30) for the requests in progress before closing the connections still open, then closes the tenants within 10 seconds and releases its lock. A second signal skips what is left of the waits. Before, a client that never finished sending its request body kept the server from stopping, and a request that finished during the stop kept its keep-alive connection open for another five seconds. The container's termination grace period must cover the three steps; the example compose file sets `stop_grace_period: 1m`.
- 9bf87e1: A tenant whose database connection went away (the database restarted, a middlebox or an operator ended it) is opened again on its next use, and so is a tenant whose directory now names another database: before, every request to that tenant failed with `internal` until the tenant was closed for being idle. Uses still on the old connection finish first. When opening it again cannot reach the database, the request is answered `unavailable` (`busy`, `retry_after` 1) and the next use tries once more. Each reopen is logged as the warning `tenant_reopened` with the tenant and the reason (`connection` or `database`).
- 6b8cf09: `saveslot server restore` can name the tenant by its local account's name (`--user <name>`) instead of its ID (`--tenant <tenant>`): exactly one of the two. An account that is not there is exit code 4; an account whose tenant is not made yet, or `--user` with the external login configured, is exit code 5.
- 81220c3: Server mode says which step of a storage format upgrade failed, and nothing of the database's own message. The server log gets `upgrade_failed` with the tenant's database, the step (such as `5->6`) and the SQLSTATE; `server restore`, `server user` and `server init` write the same to standard error, with what to do, and exit 5, where `server restore` used to let the database's message, which may quote stored values, reach standard error. `server restore` and `server user` now log a tenant's upgrade step by step, as `server start` does. The MCP bridge no longer logs `autostart_exit_7` when the service it started is upgrading its store: that is said as `service_upgrading`.
- 01e6898: A local service that is stopping answers `/v1` with `unavailable` reason `stopping` and a `retry_after`, and one that has failed with `stopping` and none, instead of `starting`; in server mode, a `/v1` request while the server stops or after its control database is lost gets the contract's `{error}` body (`unavailable`, `stopping`) rather than a bare 503. `GET /v1/slots/{slot}/policy` refuses `X-Task-Id`, as a management endpoint; `GET /v1/slots/{slot}/tables` with no `tables` reports it `missing`, not `malformed`.
- 7f6d922: Server mode keeps at most `SAVESLOT_TENANT_CONNECTIONS` tenants open per process (default 50), each on one database connection. A tenant to be opened past the limit has the tenant idle for longest closed for it (one whose close failed is tried again); with none idle, its request waits up to 5 seconds and then gets `unavailable` (`busy`) to retry. A request's tenant is not idle between its authentication and the end of its response. A database that refuses the connection as too many (SQLSTATE 53300) gets the same answer, where it used to be `internal`. How long an idle tenant stays open is now `SAVESLOT_TENANT_IDLE` (default 300 seconds).
  
  Tenants are created one at a time in a process, and databases dropped one at a time, so that each process holds at most four connections besides its tenants' and its imports'. A creation waiting more than 5 seconds is answered busy for now: an external login's first sign-in gets 503 with `Retry-After`, the token endpoint `temporarily_unavailable`, and `server user` and `server init` exit 7.
- Updated dependencies [d5d9c8f]
- Updated dependencies [12c23c6]
- Updated dependencies [d5d9c8f]
- Updated dependencies [d5d9c8f]
- Updated dependencies [d5d9c8f]
- Updated dependencies [d5d9c8f]
- Updated dependencies [d5d9c8f]
- Updated dependencies [d5d9c8f]
- Updated dependencies [7dd7cb1]
- Updated dependencies [4e30bbc]
- Updated dependencies [62a8144]
- Updated dependencies [d178ff0]
- Updated dependencies [d638c19]
- Updated dependencies [8740f65]
- Updated dependencies [9df0aff]
- Updated dependencies [1d85a28]
- Updated dependencies [90ab30a]
- Updated dependencies [d5d9c8f]
- Updated dependencies [d5d9c8f]
- Updated dependencies [d8aa2e3]
- Updated dependencies [3ae6e08]
- Updated dependencies [7718018]
- Updated dependencies [51f75c4]
- Updated dependencies [a7d57b0]
- Updated dependencies [9bf87e1]
- Updated dependencies [81220c3]
- Updated dependencies [01e6898]
- Updated dependencies [d5d9c8f]
- Updated dependencies [d5d9c8f]
- Updated dependencies [7f6d922]
- Updated dependencies [d5d9c8f]
  - @fluxvita/saveslot-server@0.2.0-rc.0
  - @fluxvita/saveslot-store-pglite@0.2.0-rc.0
  - @fluxvita/saveslot-service@0.2.0-rc.0
  - @fluxvita/saveslot-store-postgres@0.2.0-rc.0

## 0.1.0

### Patch Changes

- 0726f63: `SAVESLOT_TRUSTED_PROXIES` takes CIDR ranges as well as single addresses, so a deployment behind a load balancer whose address changes within a subnet, or behind a CDN, can list them. An entry with bits set past its prefix, a prefix length out of range, or one covering every address is refused, and the error names it.
- Updated dependencies [73b0bf6]
- Updated dependencies [4cb4659]
- Updated dependencies [0726f63]
  - @fluxvita/saveslot-server@0.1.0
  - @fluxvita/saveslot-service@0.1.0
  - @fluxvita/saveslot-store-pglite@0.1.0
  - @fluxvita/saveslot-store-postgres@0.1.0

## 0.1.0-rc.0

### Patch Changes

- @fluxvita/saveslot-server@0.1.0-rc.0
  - @fluxvita/saveslot-service@0.1.0-rc.0
  - @fluxvita/saveslot-store-pglite@0.1.0-rc.0
  - @fluxvita/saveslot-store-postgres@0.1.0-rc.0
