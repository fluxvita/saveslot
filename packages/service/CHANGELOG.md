# @fluxvita/saveslot-service

## 0.3.0

### Minor Changes

- a5f362a: The control database's four groups of tables (the control plane's own, remote authorization's, the local accounts' and the external login's) are now checked and upgraded the same way: only `saveslot server start` and `saveslot server init`, holding the server lock alone, upgrade an older format, every group in a fixed order once all of them have been read. Any other command, and either of those while another server runs, refuses an older format with exit code 5, names the group, and changes nothing; `saveslot server user …` and `saveslot server restore` now check all four groups first. The upgrade's log entries carry the group (`tables`), and a step's counts. No group's format changes here.
- 8d23cf5: Server mode with more than one process: a read whose snapshot still saw a slot another process removed, and that found one of the slot's physical tables gone, is no longer answered `internal`; any other table not there still is, its relation named in the log. It is done once more on a new snapshot when nothing has been given yet, and answered by the slot removed (for a query on its table, `unknown_table`); meeting it again, `unavailable` (`busy`). Removing a slot waits at most 5 seconds in all to drop its tables while reads on other processes use them, each statement bounded by what is left; past that the removal is given up with nothing changed, and answered `unavailable` (`busy`, `retry_after` 1). Logged as `tenant_table_gone` (with the relation) and `tenant_drop_waited`. The store times the bound (`Tx.execBounded`, PostgreSQL's), not the kernel; a replay or an import drops as it always did.
- 75bb9d1: A schema draft that changes the unit or the precision of a key field of `entity_key`, or tightens its constraint, on a table that has been written to is refused with `not_in_this_version` (`table_written`): the key values after the conversion or the `backfill` might collide. Loosening a constraint and increasing `scale` are applied as before. On a table never written it is applied as before.
- 58964e1: Server mode: authorization codes, device codes and grants record the login they came from, and for the external login its platform session (`login`, `login_sid`). The control database's tables upgrade at `server start` or `server init`: the control plane's to format 3 (an index of credentials by grant), the authorization server's to 4 (the source columns; every user session grant made before is voided, and the codes in flight are cleared, so the CLI signs in again once while connections are not affected), and the external login's to 2 (ended sessions recorded, a login's platform session required). With the external login, an identity assertion without `sid` is refused.
  
  Signing out now ends what the login issued. On the local accounts, `/account/logout` voids the user sessions and the codes not yet redeemed that came from that web login. With the external login, the platform posts its back-channel sign-out to `POST /oauth/identity/logout` (a logout token, `typ` `logout+jwt`): with `sid`, that platform session's web logins, codes and user sessions end; with `sub` only, all of the account's. Connections are not affected. The session or account is recorded for 150 seconds, so an identity assertion the platform signed before the sign-out and that arrives after it makes no login or session. An identity assertion with `typ` `logout+jwt` or an `events` claim is refused. A credential of a grant is written only while the grant is not voided, and the sweep deletes user session grants a day old that have neither a credential nor a refresh token left. `server init` now prints, under each set of tables it upgraded, each step with what it counted (grants voided, credentials deleted), as the `control_upgrade_step` log line names them.
- cf42915: Server mode: a process older than a tenant's storage format, during a rolling update, now answers `unavailable` with the reason `outdated` (no longer `stopping`, which again means only that the service is stopping), `retry_after` 1, and closes the connection (`Connection: close`, on `/v1` and on `/mcp` when a tool call of the request answered so), so that a retry behind a load balancer forwarding by connection may reach a newer process. A client retries after `retry_after`; still `outdated` after a while, an older version is still deployed or the service was rolled back, which is for the operator. The MCP wording says the server is older than the data's storage format and is being replaced. `outdated` is added to the contract's `unavailable` reasons.
- eeea3ad: `policy.set` is reachable: `PUT /v1/slots/{slot}/policy` with `{"auto_apply": [...]}` changes which schema changes a slot applies without a confirmation, for a user session only (a connection gets `insufficient_scope`); the slot by name only. The client has `slots.setPolicy`, and the command line `saveslot policy set <slot> --allow <class> --deny <class>`, which works out the whole set from the policy as it is, shows the change and asks first, and sends it by the slot's name. Given a name that no slot has but that is a slot's ID, the command line uses that slot; a name that looks like another slot's ID names its own slot. An `Idempotency-Key` is refused, as for `slots.remove`.
- 13d4485: A schema change on a table that has been written to can be confirmed: adding or dropping a field, changing a unit or a precision, tightening a constraint with a constant `backfill`. On confirmation saveslot builds the new version's tables and switches in one write transaction; the tenant's reads and writes wait meanwhile, without an error. Such a change is never applied at once, whatever the slot's policy: its `auto` is `false` and the draft waits for confirmation. The draft's impact and the item's detail give `estimated_seconds`, the pause estimated on the data as of the draft; MCP and the CLI say it. A confirmation's receipt gives the version switched to, or `migration` with the state `failed`; a request sent again gets the same. A build that fails is recorded and the earlier version stays current. Opening a tenant finishes a migration a crash left started. Open items on a field the switch changes incompatibly are superseded.
- 5f7c63f: Server mode: an import holds its tenant across processes. Step ④ seals the target database (`PostgresTenantStore.seal`, a write under the tenant's lock that checks the log holds the genesis event only): from then on a write of the tenant from any process is refused (`unavailable`, `importing`), one waiting on the lock included. Before step ①, the import takes the tenant's holder lock on a control database connection of its own and writes `tenants.import_holder`; another process's import is `rate_limited` (`busy`), and a use of the tenant elsewhere reads the mark and gets `importing` while the lock is held. When the import's process ended midway, the next use takes the lock, finishes or rolls the import back by the re-entry rules, lifts the seal, and clears the mark last. A staging database is dropped on opening only with no holder; the database a swap replaced no longer pushes the high water when closed. Each import uses one more connection to the control database. The kernel's `TenantStore` port gains the optional `seal` and `unseal`, `abortImportOnOpen` an optional `unseal`, `TenantPool` the `holders` option, and `TenantEntry` `importHolder`; `controlImportHolders` and `holderLockKey` are added. An import whose holder connection goes away while its process lives stops before its seal and its swap (`ImportHoldLost`): it confirms its hold on that connection right before ④ and swaps in the same transaction as the confirmation. ①'s staging database and ④'s marker are written on that connection too, each in a transaction with the confirmation, and ⑤ swaps in only the import's own staging database. An import that fails leaving ④'s marker or a seal behind keeps its mark and releases the lock, so that the next use in any process finishes it; a hold clears only its own mark (`ImportHold.clear` takes the import ID). An opening that would take up the anchor's import marker or lift a seal takes the holder lock first and reads the directory row again under it. An opening lifts a seal that neither the anchor's import marker nor a holder's mark accounts for (`tenant_seal_lifted`), and an open tenant whose write was refused as sealed with no holder's mark is opened again by the next use (`tenant_reopened`, reason `sealed`). `swapInStagingIn`, `setStagingIn` and `controlAnchorsOn` are added. The connection a process opens to finish an import or lift a seal is one at a time in a process, another tenant to finish meanwhile answered `unavailable` (`importing`): the connection budget counts 6 fixed connections per process, not 4: one control database connection and one tenant database connection for finishing. A seal is lifted only by the import ID it records: the kernel's `TenantStore.unseal` takes the import ID (PGlite implements neither `seal` nor `unseal`), and `seal` replaces a seal already there with its own ID. A finisher writes the anchor's markers on its holder connection, each in one transaction with a check that it still holds the lock, and confirms the lock before each lift of a seal, as an import taking up an earlier one does; holder connections turn `idle_session_timeout` off.
- 16d5f4c: Server mode: more than one server process can run on one control database. The "server is running" lock is held shared by running processes and alone by a start that finds no other process, which upgrades the control database and records the shared settings' fingerprint before it goes down to shared with no gap. A start that cannot have it alone waits for it at most 30 seconds, each try alone first and then shared; SIGTERM or SIGINT ends the wait at once with exit code 0. Had alone, it upgrades and records as above, so of several starts waiting at once one has it alone and the others have it shared after. Had shared, it changes nothing: a control database of an older format is refused with exit code 5 (every process to be stopped and one to upgrade it alone), settings that differ from the recorded ones are refused with exit code 5, so is a control database with no settings recorded, and a wait that ends unanswered exits with code 7, saying that the lock is held alone (a restore, an upgrade, or another server starting). `server restore` and the control database's upgrade still take the lock alone, so they run only with no server running. Two processes creating one user's tenant at once both get it: the one whose genesis comes second opens the tenant the other made instead of failing. The daemon's `server-lock` gains `shareServerLock`, `awaitServerLock` and `releaseSharedServerLock`; `runServer` gains a `signal` option and the `ControlUpgradeNeedsAlone`, `ServerConfigNotRecorded` and `ServerStartStopped` refusals; the service gains `ConfigFingerprintNotRecorded`.
- 75bb9d1: A write sent again after a schema switch dropped one of its fields gets the receipt of the first time with `replayed: true`, instead of `unknown_field`, when the caller can see the slot and the tables it wrote. A request with premises and no explicit `idempotency_key` is still resolved against the current definition first; pass an explicit key for it to be replayed across a switch. A request whose table a switch dropped is not replayed: it is refused as before.

### Patch Changes

- 6b31abb: Server mode: while an account is disabled, the refresh tokens of its connection instances no longer exchange for new tokens. `POST /oauth/token` with `grant_type=refresh_token` answers `invalid_grant` before anything is written, as it already did for a CLI sign-in; the grant and the refresh token are kept, so the same refresh token works again once the account is enabled. A tenant no longer in the directory is refused the same way. `OAuthDeps.identity` now also takes `userState`.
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
- Updated dependencies [cf42915]
- Updated dependencies [24cb128]
- Updated dependencies [c4280d9]
- Updated dependencies [00e072f]
- Updated dependencies [eeea3ad]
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
  - @fluxvita/saveslot-contract-core@0.3.0
  - @fluxvita/saveslot-contract@0.3.0
  - @fluxvita/saveslot-kernel@0.3.0

## 0.3.0-rc.1

### Patch Changes

- Updated dependencies [1e6fe07]
  - @fluxvita/saveslot-kernel@0.3.0-rc.1
  - @fluxvita/saveslot-contract@0.3.0-rc.1
  - @fluxvita/saveslot-contract-core@0.3.0-rc.1

## 0.3.0-rc.0

### Minor Changes

- a5f362a: The control database's four groups of tables (the control plane's own, remote authorization's, the local accounts' and the external login's) are now checked and upgraded the same way: only `saveslot server start` and `saveslot server init`, holding the server lock alone, upgrade an older format, every group in a fixed order once all of them have been read. Any other command, and either of those while another server runs, refuses an older format with exit code 5, names the group, and changes nothing; `saveslot server user …` and `saveslot server restore` now check all four groups first. The upgrade's log entries carry the group (`tables`), and a step's counts. No group's format changes here.
- 8d23cf5: Server mode with more than one process: a read whose snapshot still saw a slot another process removed, and that found one of the slot's physical tables gone, is no longer answered `internal`; any other table not there still is, its relation named in the log. It is done once more on a new snapshot when nothing has been given yet, and answered by the slot removed (for a query on its table, `unknown_table`); meeting it again, `unavailable` (`busy`). Removing a slot waits at most 5 seconds in all to drop its tables while reads on other processes use them, each statement bounded by what is left; past that the removal is given up with nothing changed, and answered `unavailable` (`busy`, `retry_after` 1). Logged as `tenant_table_gone` (with the relation) and `tenant_drop_waited`. The store times the bound (`Tx.execBounded`, PostgreSQL's), not the kernel; a replay or an import drops as it always did.
- 75bb9d1: A schema draft that changes the unit or the precision of a key field of `entity_key`, or tightens its constraint, on a table that has been written to is refused with `not_in_this_version` (`table_written`): the key values after the conversion or the `backfill` might collide. Loosening a constraint and increasing `scale` are applied as before. On a table never written it is applied as before.
- 58964e1: Server mode: authorization codes, device codes and grants record the login they came from, and for the external login its platform session (`login`, `login_sid`). The control database's tables upgrade at `server start` or `server init`: the control plane's to format 3 (an index of credentials by grant), the authorization server's to 4 (the source columns; every user session grant made before is voided, and the codes in flight are cleared, so the CLI signs in again once while connections are not affected), and the external login's to 2 (ended sessions recorded, a login's platform session required). With the external login, an identity assertion without `sid` is refused.
  
  Signing out now ends what the login issued. On the local accounts, `/account/logout` voids the user sessions and the codes not yet redeemed that came from that web login. With the external login, the platform posts its back-channel sign-out to `POST /oauth/identity/logout` (a logout token, `typ` `logout+jwt`): with `sid`, that platform session's web logins, codes and user sessions end; with `sub` only, all of the account's. Connections are not affected. The session or account is recorded for 150 seconds, so an identity assertion the platform signed before the sign-out and that arrives after it makes no login or session. An identity assertion with `typ` `logout+jwt` or an `events` claim is refused. A credential of a grant is written only while the grant is not voided, and the sweep deletes user session grants a day old that have neither a credential nor a refresh token left. `server init` now prints, under each set of tables it upgraded, each step with what it counted (grants voided, credentials deleted), as the `control_upgrade_step` log line names them.
- cf42915: Server mode: a process older than a tenant's storage format, during a rolling update, now answers `unavailable` with the reason `outdated` (no longer `stopping`, which again means only that the service is stopping), `retry_after` 1, and closes the connection (`Connection: close`, on `/v1` and on `/mcp` when a tool call of the request answered so), so that a retry behind a load balancer forwarding by connection may reach a newer process. A client retries after `retry_after`; still `outdated` after a while, an older version is still deployed or the service was rolled back, which is for the operator. The MCP wording says the server is older than the data's storage format and is being replaced. `outdated` is added to the contract's `unavailable` reasons.
- eeea3ad: `policy.set` is reachable: `PUT /v1/slots/{slot}/policy` with `{"auto_apply": [...]}` changes which schema changes a slot applies without a confirmation, for a user session only (a connection gets `insufficient_scope`); the slot by name only. The client has `slots.setPolicy`, and the command line `saveslot policy set <slot> --allow <class> --deny <class>`, which works out the whole set from the policy as it is, shows the change and asks first, and sends it by the slot's name. Given a name that no slot has but that is a slot's ID, the command line uses that slot; a name that looks like another slot's ID names its own slot. An `Idempotency-Key` is refused, as for `slots.remove`.
- 13d4485: A schema change on a table that has been written to can be confirmed: adding or dropping a field, changing a unit or a precision, tightening a constraint with a constant `backfill`. On confirmation saveslot builds the new version's tables and switches in one write transaction; the tenant's reads and writes wait meanwhile, without an error. Such a change is never applied at once, whatever the slot's policy: its `auto` is `false` and the draft waits for confirmation. The draft's impact and the item's detail give `estimated_seconds`, the pause estimated on the data as of the draft; MCP and the CLI say it. A confirmation's receipt gives the version switched to, or `migration` with the state `failed`; a request sent again gets the same. A build that fails is recorded and the earlier version stays current. Opening a tenant finishes a migration a crash left started. Open items on a field the switch changes incompatibly are superseded.
- 5f7c63f: Server mode: an import holds its tenant across processes. Step ④ seals the target database (`PostgresTenantStore.seal`, a write under the tenant's lock that checks the log holds the genesis event only): from then on a write of the tenant from any process is refused (`unavailable`, `importing`), one waiting on the lock included. Before step ①, the import takes the tenant's holder lock on a control database connection of its own and writes `tenants.import_holder`; another process's import is `rate_limited` (`busy`), and a use of the tenant elsewhere reads the mark and gets `importing` while the lock is held. When the import's process ended midway, the next use takes the lock, finishes or rolls the import back by the re-entry rules, lifts the seal, and clears the mark last. A staging database is dropped on opening only with no holder; the database a swap replaced no longer pushes the high water when closed. Each import uses one more connection to the control database. The kernel's `TenantStore` port gains the optional `seal` and `unseal`, `abortImportOnOpen` an optional `unseal`, `TenantPool` the `holders` option, and `TenantEntry` `importHolder`; `controlImportHolders` and `holderLockKey` are added. An import whose holder connection goes away while its process lives stops before its seal and its swap (`ImportHoldLost`): it confirms its hold on that connection right before ④ and swaps in the same transaction as the confirmation. ①'s staging database and ④'s marker are written on that connection too, each in a transaction with the confirmation, and ⑤ swaps in only the import's own staging database. An import that fails leaving ④'s marker or a seal behind keeps its mark and releases the lock, so that the next use in any process finishes it; a hold clears only its own mark (`ImportHold.clear` takes the import ID). An opening that would take up the anchor's import marker or lift a seal takes the holder lock first and reads the directory row again under it. An opening lifts a seal that neither the anchor's import marker nor a holder's mark accounts for (`tenant_seal_lifted`), and an open tenant whose write was refused as sealed with no holder's mark is opened again by the next use (`tenant_reopened`, reason `sealed`). `swapInStagingIn`, `setStagingIn` and `controlAnchorsOn` are added. The connection a process opens to finish an import or lift a seal is one at a time in a process, another tenant to finish meanwhile answered `unavailable` (`importing`): the connection budget counts 6 fixed connections per process, not 4: one control database connection and one tenant database connection for finishing. A seal is lifted only by the import ID it records: the kernel's `TenantStore.unseal` takes the import ID (PGlite implements neither `seal` nor `unseal`), and `seal` replaces a seal already there with its own ID. A finisher writes the anchor's markers on its holder connection, each in one transaction with a check that it still holds the lock, and confirms the lock before each lift of a seal, as an import taking up an earlier one does; holder connections turn `idle_session_timeout` off.
- 16d5f4c: Server mode: more than one server process can run on one control database. The "server is running" lock is held shared by running processes and alone by a start that finds no other process, which upgrades the control database and records the shared settings' fingerprint before it goes down to shared with no gap. A start that cannot have it alone waits for it at most 30 seconds, each try alone first and then shared; SIGTERM or SIGINT ends the wait at once with exit code 0. Had alone, it upgrades and records as above, so of several starts waiting at once one has it alone and the others have it shared after. Had shared, it changes nothing: a control database of an older format is refused with exit code 5 (every process to be stopped and one to upgrade it alone), settings that differ from the recorded ones are refused with exit code 5, so is a control database with no settings recorded, and a wait that ends unanswered exits with code 7, saying that the lock is held alone (a restore, an upgrade, or another server starting). `server restore` and the control database's upgrade still take the lock alone, so they run only with no server running. Two processes creating one user's tenant at once both get it: the one whose genesis comes second opens the tenant the other made instead of failing. The daemon's `server-lock` gains `shareServerLock`, `awaitServerLock` and `releaseSharedServerLock`; `runServer` gains a `signal` option and the `ControlUpgradeNeedsAlone`, `ServerConfigNotRecorded` and `ServerStartStopped` refusals; the service gains `ConfigFingerprintNotRecorded`.
- 75bb9d1: A write sent again after a schema switch dropped one of its fields gets the receipt of the first time with `replayed: true`, instead of `unknown_field`, when the caller can see the slot and the tables it wrote. A request with premises and no explicit `idempotency_key` is still resolved against the current definition first; pass an explicit key for it to be replayed across a switch. A request whose table a switch dropped is not replayed: it is refused as before.

### Patch Changes

- 6b31abb: Server mode: while an account is disabled, the refresh tokens of its connection instances no longer exchange for new tokens. `POST /oauth/token` with `grant_type=refresh_token` answers `invalid_grant` before anything is written, as it already did for a CLI sign-in; the grant and the refresh token are kept, so the same refresh token works again once the account is enabled. A tenant no longer in the directory is refused the same way. `OAuthDeps.identity` now also takes `userState`.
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
- Updated dependencies [cf42915]
- Updated dependencies [24cb128]
- Updated dependencies [c4280d9]
- Updated dependencies [00e072f]
- Updated dependencies [eeea3ad]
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
  - @fluxvita/saveslot-contract@0.3.0-rc.0
  - @fluxvita/saveslot-contract-core@0.3.0-rc.0

## 0.2.2

### Patch Changes

- 8752616: Server mode: when a client starts OAuth without a `scope` parameter (as ChatGPT does), the authorization page now offers all four scopes, `saveslot.read`, `saveslot.write`, `saveslot.schema` and `saveslot.delete`, all ticked, instead of reading and writing only; the user can still untick any but reading. A connection authorized this way can make slots (`saveslot_schema_draft`). Making slots and deleting stay marked as the ones to think twice about, and deleting takes effect only once deletion is available. A client that asks for scopes is offered those, as before.
- @fluxvita/saveslot-contract@0.2.2
  - @fluxvita/saveslot-contract-core@0.2.2
  - @fluxvita/saveslot-kernel@0.2.2

## 0.2.1

### Patch Changes

- @fluxvita/saveslot-contract@0.2.1
  - @fluxvita/saveslot-contract-core@0.2.1
  - @fluxvita/saveslot-kernel@0.2.1

## 0.2.0

### Minor Changes

- d5d9c8f: Before the local service upgrades a storage format in place, it backs the home's data up next to the home, as a home the version before can open; saveslot never removes it. A failed backup stops the upgrade at step `backup`, and `saveslot start` says what to do. It can be skipped with `upgrade.backup = false` or `saveslot start --no-upgrade-backup`.
- a56780a: Server mode takes dynamic client registration (RFC 7591) at `POST /oauth/register`, named as `registration_endpoint` in the authorization server metadata, so hosts that publish no client ID metadata document (Cursor and others) can sign in. Registering stores nothing: the client ID carries what was registered, signed with a key derived from the handle key file, and an authorized client is known by its grants afterwards. The authorization page shows where such a client returns to as its identity and its name only as its own claim, with only reading ticked. Turn it off with `SAVESLOT_OAUTH_DCR=off`. `saveslot connect cursor --profile <server>` now gives the address-only entry.
- 3ae6e08: Server mode can write a record for each call. With `SAVESLOT_CALL_RECORDS=on` (off by default), the server writes one line of JSON on the standard output at the end of each call that passed authentication: one per `/v1` request and one per MCP tool call. The record says who made the call (tenant, actor, how the credential came to be), what the call was (surface, operation, route), how it ended (outcome, the contract's reason, an incident), and what it did to the tenant's log (appended, replayed or none, with the operation number and restore count). It holds no content: no names, no task, no keys, no values. Every `/v1` answer to an authenticated call on a route gives the call's ID in the `Saveslot-Call` header, readable cross-origin, whether records are on or not. Records never hold a call up: past a bound, or when the output fails, they are dropped, and the drops are counted in a `call_record_failed` warning at most once a minute.
- 27d9ac0: Server mode: the control database's format is 2, and `server start` and `server init` upgrade a format 1 control database while no other server runs on it (holding the server lock alone), each step logged (`control_upgrading`, `control_upgrade_step`, `control_upgraded`; `control_upgrade_failed` with the step and the SQLSTATE). `tenants` gains an `import_holder` column, written by nothing yet. `server start` records a fingerprint of the settings every process must share (trusted proxies, public URL, allowed origins, the login, the handle key IDs, the cell's PostgreSQL server) in the control database, as hashes only, and logs `config_fingerprint_changed` with the names of the settings that changed. The local accounts' login form keys are derived from the handle key file instead of made at random by each process, so a form one process gave is taken by another and a restart no longer expires it; tokens name their key. `CursorKeys.derive`, `PostgresBackend.clusterIdentity` and the fingerprint functions are added; `LocalIdentity` takes `formKeys`.
- 51f75c4: In server mode, a tenant's PostgreSQL storage no longer has an owner. Opening it no longer raises an ownership epoch, a write no longer checks one, and no opener makes another give the tenant up (`ownership_lost`). Writes are still serialized by the tenant's lock. A format newer than this version knows (another version upgraded it) refuses the call with `unavailable` (`stopping`, `retry_after` 1) and logs `tenant_format_too_new`; the process goes on serving its other tenants. The OAuth endpoints answer it `503 temporarily_unavailable` with `Retry-After`, not `500`. `@fluxvita/saveslot-store-postgres` no longer exports the `ownership_lost` error code or `PostgresTenantStore.epoch`. Local mode is unchanged.

### Patch Changes

- fa9ac1a: Dynamic client registration no longer limits a client to five redirect URIs: as many as fit in the client ID (at most 2048 characters) are taken, so a host that registers six, such as the Gemini app, can connect. A refusal says which limit was passed and by how much, or which redirect URI was refused and why, and each refused registration is logged as `oauth.register_refused` with its reason and the client's name.
- d5d9c8f: `saveslot init` refuses a data directory that is already there and not empty (exit code 5), before it makes anything of the home, and says how to carry data over with export and import. Before, it opened what was there, which could upgrade an older store in place without a backup and then fail.
- 7718018: In server mode, a request whose tenant's connection was ended a moment before (the database restarted, a middlebox or an operator ended it) is no longer answered `internal`. A read-only call, and the authentication that reads the caller, is made once more on the tenant opened again, and answered. A write is answered `unavailable` (`busy`, `retry_after` 1), with nothing written, and goes through when sent again. A write whose `COMMIT` went unanswered, or that committed and met it while its answer was read, may have taken effect, and is answered `internal`. An MCP request of several calls is made once more only when the call that met it is its only tool call. Each time it is met, the warning `tenant_connection_lost` is logged, with the tenant and the code, also when the call then succeeds.
- a7d57b0: In server mode a read is recorded before it is answered: its read records are written into the tenant's database in a transaction of their own, which takes no tenant lock, instead of waiting in the process for the tenant's next write or close. A read is no longer lost when the process exits or its connection goes away, and a write without `ver` falls back to it even when it comes after the tenant was opened again. When the records cannot be written, the read is answered `unavailable` (`busy`, `retry_after` 1) and its content is not given. The version last read and `since: "my_last_read"` now follow the latest position read, not the latest record written. Local mode keeps its read buffer; there too, `my_last_read` and the version last read are the read of the greatest position, buffered and written together, so they no longer depend on whether the buffer was written out in between.
- 9bf87e1: A tenant whose database connection went away (the database restarted, a middlebox or an operator ended it) is opened again on its next use, and so is a tenant whose directory now names another database: before, every request to that tenant failed with `internal` until the tenant was closed for being idle. Uses still on the old connection finish first. When opening it again cannot reach the database, the request is answered `unavailable` (`busy`, `retry_after` 1) and the next use tries once more. Each reopen is logged as the warning `tenant_reopened` with the tenant and the reason (`connection` or `database`).
- 01e6898: A local service that is stopping answers `/v1` with `unavailable` reason `stopping` and a `retry_after`, and one that has failed with `stopping` and none, instead of `starting`; in server mode, a `/v1` request while the server stops or after its control database is lost gets the contract's `{error}` body (`unavailable`, `stopping`) rather than a bare 503. `GET /v1/slots/{slot}/policy` refuses `X-Task-Id`, as a management endpoint; `GET /v1/slots/{slot}/tables` with no `tables` reports it `missing`, not `malformed`.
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
  - @fluxvita/saveslot-contract@0.2.0
  - @fluxvita/saveslot-kernel@0.2.0
  - @fluxvita/saveslot-contract-core@0.2.0

## 0.2.0-rc.2

### Patch Changes

- @fluxvita/saveslot-contract@0.2.0-rc.2
  - @fluxvita/saveslot-contract-core@0.2.0-rc.2
  - @fluxvita/saveslot-kernel@0.2.0-rc.2

## 0.2.0-rc.1

### Minor Changes

- a56780a: Server mode takes dynamic client registration (RFC 7591) at `POST /oauth/register`, named as `registration_endpoint` in the authorization server metadata, so hosts that publish no client ID metadata document (Cursor and others) can sign in. Registering stores nothing: the client ID carries what was registered, signed with a key derived from the handle key file, and an authorized client is known by its grants afterwards. The authorization page shows where such a client returns to as its identity and its name only as its own claim, with only reading ticked. Turn it off with `SAVESLOT_OAUTH_DCR=off`. `saveslot connect cursor --profile <server>` now gives the address-only entry.
- 27d9ac0: Server mode: the control database's format is 2, and `server start` and `server init` upgrade a format 1 control database while no other server runs on it (holding the server lock alone), each step logged (`control_upgrading`, `control_upgrade_step`, `control_upgraded`; `control_upgrade_failed` with the step and the SQLSTATE). `tenants` gains an `import_holder` column, written by nothing yet. `server start` records a fingerprint of the settings every process must share (trusted proxies, public URL, allowed origins, the login, the handle key IDs, the cell's PostgreSQL server) in the control database, as hashes only, and logs `config_fingerprint_changed` with the names of the settings that changed. The local accounts' login form keys are derived from the handle key file instead of made at random by each process, so a form one process gave is taken by another and a restart no longer expires it; tokens name their key. `CursorKeys.derive`, `PostgresBackend.clusterIdentity` and the fingerprint functions are added; `LocalIdentity` takes `formKeys`.

### Patch Changes

- @fluxvita/saveslot-contract@0.2.0-rc.1
  - @fluxvita/saveslot-contract-core@0.2.0-rc.1
  - @fluxvita/saveslot-kernel@0.2.0-rc.1

## 0.2.0-rc.0

### Minor Changes

- d5d9c8f: Before the local service upgrades a storage format in place, it backs the home's data up next to the home, as a home the version before can open; saveslot never removes it. A failed backup stops the upgrade at step `backup`, and `saveslot start` says what to do. It can be skipped with `upgrade.backup = false` or `saveslot start --no-upgrade-backup`.
- 3ae6e08: Server mode can write a record for each call. With `SAVESLOT_CALL_RECORDS=on` (off by default), the server writes one line of JSON on the standard output at the end of each call that passed authentication: one per `/v1` request and one per MCP tool call. The record says who made the call (tenant, actor, how the credential came to be), what the call was (surface, operation, route), how it ended (outcome, the contract's reason, an incident), and what it did to the tenant's log (appended, replayed or none, with the operation number and restore count). It holds no content: no names, no task, no keys, no values. Every `/v1` answer to an authenticated call on a route gives the call's ID in the `Saveslot-Call` header, readable cross-origin, whether records are on or not. Records never hold a call up: past a bound, or when the output fails, they are dropped, and the drops are counted in a `call_record_failed` warning at most once a minute.
- 51f75c4: In server mode, a tenant's PostgreSQL storage no longer has an owner. Opening it no longer raises an ownership epoch, a write no longer checks one, and no opener makes another give the tenant up (`ownership_lost`). Writes are still serialized by the tenant's lock. A format newer than this version knows (another version upgraded it) refuses the call with `unavailable` (`stopping`, `retry_after` 1) and logs `tenant_format_too_new`; the process goes on serving its other tenants. The OAuth endpoints answer it `503 temporarily_unavailable` with `Retry-After`, not `500`. `@fluxvita/saveslot-store-postgres` no longer exports the `ownership_lost` error code or `PostgresTenantStore.epoch`. Local mode is unchanged.

### Patch Changes

- d5d9c8f: `saveslot init` refuses a data directory that is already there and not empty (exit code 5), before it makes anything of the home, and says how to carry data over with export and import. Before, it opened what was there, which could upgrade an older store in place without a backup and then fail.
- 7718018: In server mode, a request whose tenant's connection was ended a moment before (the database restarted, a middlebox or an operator ended it) is no longer answered `internal`. A read-only call, and the authentication that reads the caller, is made once more on the tenant opened again, and answered. A write is answered `unavailable` (`busy`, `retry_after` 1), with nothing written, and goes through when sent again. A write whose `COMMIT` went unanswered, or that committed and met it while its answer was read, may have taken effect, and is answered `internal`. An MCP request of several calls is made once more only when the call that met it is its only tool call. Each time it is met, the warning `tenant_connection_lost` is logged, with the tenant and the code, also when the call then succeeds.
- a7d57b0: In server mode a read is recorded before it is answered: its read records are written into the tenant's database in a transaction of their own, which takes no tenant lock, instead of waiting in the process for the tenant's next write or close. A read is no longer lost when the process exits or its connection goes away, and a write without `ver` falls back to it even when it comes after the tenant was opened again. When the records cannot be written, the read is answered `unavailable` (`busy`, `retry_after` 1) and its content is not given. The version last read and `since: "my_last_read"` now follow the latest position read, not the latest record written. Local mode keeps its read buffer; there too, `my_last_read` and the version last read are the read of the greatest position, buffered and written together, so they no longer depend on whether the buffer was written out in between.
- 9bf87e1: A tenant whose database connection went away (the database restarted, a middlebox or an operator ended it) is opened again on its next use, and so is a tenant whose directory now names another database: before, every request to that tenant failed with `internal` until the tenant was closed for being idle. Uses still on the old connection finish first. When opening it again cannot reach the database, the request is answered `unavailable` (`busy`, `retry_after` 1) and the next use tries once more. Each reopen is logged as the warning `tenant_reopened` with the tenant and the reason (`connection` or `database`).
- 01e6898: A local service that is stopping answers `/v1` with `unavailable` reason `stopping` and a `retry_after`, and one that has failed with `stopping` and none, instead of `starting`; in server mode, a `/v1` request while the server stops or after its control database is lost gets the contract's `{error}` body (`unavailable`, `stopping`) rather than a bare 503. `GET /v1/slots/{slot}/policy` refuses `X-Task-Id`, as a management endpoint; `GET /v1/slots/{slot}/tables` with no `tables` reports it `missing`, not `malformed`.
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
  - @fluxvita/saveslot-contract@0.2.0-rc.0
  - @fluxvita/saveslot-kernel@0.2.0-rc.0
  - @fluxvita/saveslot-contract-core@0.2.0-rc.0

## 0.1.0

### Patch Changes

- 4cb4659: The authorization server takes the external address with a trailing slash (`https://<domain>/`) as a `resource`, as it takes the address without one: a host that authorizes again after its connection was revoked, as Claude Code does, is no longer refused with `invalid_target`.
- 0726f63: `SAVESLOT_TRUSTED_PROXIES` takes CIDR ranges as well as single addresses, so a deployment behind a load balancer whose address changes within a subnet, or behind a CDN, can list them. An entry with bits set past its prefix, a prefix length out of range, or one covering every address is refused, and the error names it.
- @fluxvita/saveslot-contract@0.1.0
  - @fluxvita/saveslot-contract-core@0.1.0
  - @fluxvita/saveslot-kernel@0.1.0

## 0.1.0-rc.0

### Patch Changes

- @fluxvita/saveslot-contract@0.1.0-rc.0
  - @fluxvita/saveslot-contract-core@0.1.0-rc.0
  - @fluxvita/saveslot-kernel@0.1.0-rc.0
