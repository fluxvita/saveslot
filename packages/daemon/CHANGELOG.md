# @fluxvita/saveslot-daemon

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
