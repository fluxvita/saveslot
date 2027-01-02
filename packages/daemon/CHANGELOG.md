# @fluxvita/saveslot-daemon

## 0.7.3

### Patch Changes

- 843e346: Two hashes that stayed after a deletion no longer tell what was deleted. Deleting content now also erases the hash of what a person confirmed when a pending item that showed the content was decided. And the hash kept of what a deletion would change no longer covers the groups of derived tables; it stayed when the deletion was cancelled. Short content such as a number or a date could be guessed from them. Hashes that earlier versions left are not erased by this. A backup in which an earlier version's deletion left such a hash, or the key of a group of a derived table, is no longer refused (`positions_not_cleared`) after an older backup was restored; `saveslot server restore` says how many of each are left. Nor is a backup refused that was taken before the content of a later deletion was written, when that deletion emptied a group of a derived table the backup has rows of.
- 312329a: On PostgreSQL, `saveslot server restore` on a tenant whose database is missing or empty, as before the backup is put back, ended in an uncaught error. It now says to put back the backup first, with exit code 5, and, where a restore has begun, that it must be the same backup.
- Updated dependencies [ae972cd]
- Updated dependencies [213162f]
- Updated dependencies [eb8f13c]
- Updated dependencies [b01ef47]
- Updated dependencies [33b2306]
- Updated dependencies [ada4460]
- Updated dependencies [b206874]
- Updated dependencies [ebe2f90]
- Updated dependencies [312329a]
- Updated dependencies [49c3b37]
  - @fluxvita/saveslot-server@0.7.3
  - @fluxvita/saveslot-service@0.7.3
  - @fluxvita/saveslot-store-pglite@0.7.3
  - @fluxvita/saveslot-store-postgres@0.7.3

## 0.7.2

### Patch Changes

- 0c2d22b: A server that refuses to start because `SAVESLOT_APP_ROLE`, `SAVESLOT_SQL_ROLE` or `SAVESLOT_TENANT_DELETION_GRACE` differs from the other processes' now names that setting. The error had nothing where the name belongs.
- fccc9cb: Where the sign-in service does not say when a person signed in, the web viewer says before anything is filled in that issuing a connection, widening one, changing a policy and exporting cannot be confirmed in the browser, and gives the command that confirms them (`saveslot approve`). `GET /web/session` has `confirms_in_browser: false` there.
- Updated dependencies [87aed2e]
- Updated dependencies [e33823a]
- Updated dependencies [149c179]
- Updated dependencies [4893375]
- Updated dependencies [e5de468]
- Updated dependencies [bd3ec38]
- Updated dependencies [59b7f52]
- Updated dependencies [fccc9cb]
  - @fluxvita/saveslot-server@0.7.2
  - @fluxvita/saveslot-service@0.7.2
  - @fluxvita/saveslot-store-pglite@0.7.2
  - @fluxvita/saveslot-store-postgres@0.7.2

## 0.7.1

### Patch Changes

- 99c49f9: The server keeps one link for each Artifact, and its owner can make the Artifact public and stop. New operations: `artifact.link`, `artifact.reset_link`, `artifact.publish` (all three from the web viewer only; another user session is answered `insufficient_scope` with `required_scope: "web_session"` and the address of the sharing dialog) and `artifact.unpublish`. `artifact.shares` also gives the link, who can open it and how the public one stands.
- 99c49f9: The server gives what an owner made public to anyone with its link, without signing in: `POST /s/evaluate` on the viewer's origin. A result is kept for up to 15 minutes, so a visit runs no query. Stopping, resetting the link and confirming a privacy deletion take effect within a second; a new revision of the Artifact usually does.
- 99c49f9: Server mode: 0.7.1 upgrades the control database's tables (the control plane's, the external login's and the web viewer's), so every server process has to be stopped once for the upgrade. To go back to 0.7.0 without putting a backup back, stop every process and run `saveslot server downgrade` with 0.7.1: it says what would be lost (every link to an Artifact, what is public, the shares nobody has opened yet, and the email addresses), and asks before it does anything.
- 99c49f9: Server mode: an Artifact is shared with people by their email address, in one step in the web viewer, and they see it once they open its link signed in with that address; nothing is accepted or confirmed elsewhere any more. This needs a sign-in service that verifies addresses, and `SAVESLOT_TRUST_VERIFIED_EMAIL=on`. Shares made before stay as they are; an invitation still open is withdrawn by the upgrade, and an operation that still waits for a confirmation can only be declined.
- 99c49f9: Server mode: what is shared opens on a page of its own, `/s/`, for anyone with the link of a public Artifact and, once signed in, for the people it was shared with. The page runs in a sandbox: it cannot reach the visitor's session or act for them. The former page `/shared/…` is gone.
- Updated dependencies [99c49f9]
- Updated dependencies [99c49f9]
- Updated dependencies [99c49f9]
- Updated dependencies [b04675b]
- Updated dependencies [b04675b]
- Updated dependencies [99c49f9]
- Updated dependencies [99c49f9]
- Updated dependencies [99c49f9]
  - @fluxvita/saveslot-service@0.7.1
  - @fluxvita/saveslot-server@0.7.1
  - @fluxvita/saveslot-store-pglite@0.7.1
  - @fluxvita/saveslot-store-postgres@0.7.1

## 0.7.0

### Minor Changes

- c70b132: **Before you restore a dump of a user's database on another server, make the role `saveslot_sql` there** (`CREATE ROLE saveslot_sql NOLOGIN`): once this version has opened a database with the role, its dumps hold grants to it, and `pg_restore --exit-on-error` stops at them where the role is missing.
  
  In server mode, the queries of `sql` and `lookup` can run as that role, which reads only the business tables and the derived ones. SaveSlot makes it when its own role has `CREATEROLE` or is a superuser; otherwise make it in advance, as the self-hosting guide says. Without it, everything runs as before, and the service log says which (`restricted_sql_role`). `SAVESLOT_SQL_ROLE` gives it another name; the processes of one deployment must have the same setting.
- f19948b: The authorization page lets the user choose which slots an app can use: all, including ones created later, which is chosen beforehand, or only the slots ticked. Before, an app connected this way always got every slot, and its range could only be changed afterwards. When an app whose connection covers only some slots authorizes again, the page fills in those slots, so leaving it as it is does not give all; an app that comes with a new client ID is not recognized. If a slot chosen is gone before the app redeems its code, nothing is issued and the app starts again. Connections there are do not change. An authorization under way during the upgrade has to be started again.
- 63901b8: **A deployer's own front end needs a change before this upgrade.** In server mode, a user session exchanged for an identity assertion (a console session) no longer issues a connection, widens a connection's slot range, changes a slot's policy or exports directly. The server records the operation and answers 403 `reverification_required`, as it does for the web viewer, and the person confirms it on the service's own page or with `saveslot approve`. A front end that does not know this answer sees these four fail, and nothing is carried out.
  
  - What the front end has to do: on 403 `reverification_required`, send the person to `confirm_url` (an export is confirmed on the command line only), then ask `GET /v1/confirmations/{pending}` how it ended and read the data again. A new connection's token is shown on the confirmation page and is not given to the front end.
  - A console session cannot approve what waits: `POST /v1/confirmations/{id}/approve` answers 403 `insufficient_scope` with `required_scope: "cli_session"`. It can list, look up and reject.
  - What it asked for ends with the platform session: a logout notice voids it, and the console session being replaced does not. To have the person sign in again, do so within the same platform session.
  - `SAVESLOT_HOST_RETURN_URL` (optional, the same in every process) is where the confirmation page links back to.
  - A user session signed in on the command line does these operations directly, as before. `GET /v1/confirmations` gives `from` for each: `viewer` or `console`; `saveslot approve` shows it.
- f54a3f8: In server mode, an operation a web session asked for can also be confirmed on a page of the service: the answer 403 `reverification_required` carries its address, `confirm_url`. The page shows what was recorded and what follows from it, and carries it out only under a sign-in made after the operation was asked for; one sign-in carries out one operation. Refusing needs no new sign-in. A new token is shown there once and does not reach the viewer. An export is still carried out on the command line only. The table `pending_operations` gets two columns for this in the same upgrade of remote authorization 5 to 6.
- 4d9ff4a: A web session may now ask to issue a connection, widen a connection's slot range, change a slot's policy and export. None of them is carried out for the page: the server records the operation with its parameters and answers 403 `reverification_required`, and the person confirms that record on the command line with `saveslot approve`, in local mode and in server mode. The result (a token, the exported file) goes to the command line and never to the page. One not confirmed within 10 minutes expires, and signing out of the viewer voids what that session asked for. In server mode the control database gets the table `pending_operations`, in the same upgrade of remote authorization 5 to 6 as the sign-in instants. `saveslot server web revoke-all` also voids every operation that waits, and says how many.
- 47398bd: `saveslot verify` and `saveslot doctor` now say when deletions already carried out left copies of the deleted value in the log, as deletions made by earlier versions could. `doctor` gives how many; `verify` lists where each one is and what kind of copy it is, never what it holds. These copies still go into exports and backups. Where a field's unit or precision was changed since, a copy whose value can no longer be compared is listed apart. They are not counted as problems, and this version does not remove them.
- f9899e4: In server mode, an export asked for in the web viewer or in a deployer's own front end is downloaded from the confirmation page. It no longer needs the command line. The person signs in again and presses "Download", and the file goes from the service to their browser; the front end gets neither the file nor an address for it.
  
  - One confirmation gives one download. One that breaks off is not resumed: start again where it was asked for.
  - The file is not encrypted, and the page says so. For an encrypted file, or a large one over a poor connection, `saveslot approve <id> -o <file> [--encrypt]` works as before.
  - `executed` for an export means that the download began. A front end should say that, and not that the export is complete.
- c3b94f3: A deployer's own front end can connect an agent without the confirmation page soon after the person signed in. In server mode, a console session's `connections.issue` is carried out directly, with the new token in the answer, when the person signed in no more than `SAVESLOT_RECENT_LOGIN_SECONDS` ago (600 by default), the scopes are among the default ones, the slots are listed rather than all, and no more than 3 have been issued for that signing in. Any other is confirmed as before.
  
  - The identity assertion has to carry `auth_time`, the instant the person last signed in interactively. Without it every connection is confirmed.
  - `connections.list` marks such a connection `issued_via: "recent_login"`, and `saveslot connection list` says so.
  - Such a connection stays when the person signs out; only revoking it ends it. A script injected into the front end could use this to connect agents of its own within the limits above. Set `SAVESLOT_RECENT_LOGIN_SECONDS=0` to have every connection confirmed. The setting must be the same in every process.
- cb1561d: Server mode: a login now records when it was established and when the person last signed in, for the operations that will ask for a fresh sign-in; nothing asks for one yet. An identity assertion may carry `auth_time`, the person's last interactive sign-in in whole seconds; an assertion whose `auth_time` is not whole seconds, is negative or is later than its `iat` is refused. The control database is upgraded in place (remote authorization 5 to 6, local accounts 1 to 2, external login 3 to 4): stop every process first. No row is deleted, and nobody signs in again.
- ee17615: A restore of a backup no longer brings back a member revoked since, or the scopes and range it had: they are kept in the anchor store as a connection's are, and put back. `saveslot server restore` lists the members apart. A connection whose scopes in the anchor store are not the restored log's, which normal running cannot leave, now stops the restore before it begins.
  
  - For a host with an anchor store of its own: `AnchorStore.putPrincipal(tenant, entry)` is now `putPrincipals(tenant, entries)`. All the entries are to be stored in one write or none of them: a member is revoked together with the connections it issued. An empty list writes nothing; a principal given twice, or an entry that is not valid, refuses the whole call.
  - For a host that calls `restoreTenant`: `reapplied` has `members` too (`revoked`, `changed`), and `ConnectionStateError.connections` is now `principals`.
- abd8e0b: In server mode, one account's reads sent at the same time are now answered in parallel within a process. Each open tenant keeps its one connection for writes, and its reads may also borrow up to two read-only connections, closed after 60 seconds unused. A new setting, `SAVESLOT_TENANT_READ_CONNECTIONS`, bounds the read-only connections a process holds, all tenants together; it defaults to 10, and 0 turns them off. When they are all in use, or the database refuses one, reads wait as before and none fails; a refused one is logged as `read_connection_refused`, at most once a minute for a tenant.
  
  The connection budget grows by that setting per process: `(SAVESLOT_TENANT_CONNECTIONS + SAVESLOT_TENANT_READ_CONNECTIONS) × processes + 9 × processes + imports × 3`. A deployment that set `max_connections` to exactly the old budget raises it by 10 per process, or sets the new setting to 0.
  
  Requests in flight at the same time have no order among them: a read sent before a write is answered may not see it. A read sent after the write's answer always does.
- 487afce: In server mode, you can share one Artifact with another account of the same deployment. `saveslot artifact share` shows which columns that account would see and gives an invitation link, once. When the person has accepted it, `saveslot artifact share-confirm` shows who it is, with a short code to compare with theirs, and shares it. They see live results and never the SQL, the slot or any other Artifact. `saveslot artifact shares` lists what is shared, and `saveslot artifact unshare` ends it at once.
  
  - A share is paused when what it covers changes: a query, a parameter, a bound column, or the definition of a table it reads. `share-confirm` shows the change, with the SQL before and after, and resumes it.
  - One asked for in the web viewer or in the deployer's front end waits until you confirm it on the confirmation page or with `saveslot approve`.
  - What the other account views is in your read records, marked with the share. It does not count as read by you.
  - The preview and the receipt of a deletion say with how many accounts an Artifact that reads the slot is shared.
  
  The operations are `artifact.share_invite`, `artifact.shares`, `artifact.share_confirm`, `artifact.unshare`, `shared.list` and `shared.evaluate`, for user sessions and web sessions only: a connection cannot share. In local mode they answer `not_in_this_version`.
- e745430: `saveslot verify` now lists values that read as something other than what the log gives, and `saveslot verify --repair` shows each one as it is and as it should be, and puts them all right once you confirm. Two kinds are left by earlier versions: totals of a derived table imported before 0.6.2 from a log with a deletion carried out, and rows whose unit or decimal places changed while a deletion was pending that was then cancelled, on 0.6.0 or earlier (5 kg read as 5 g). If either may have happened to you, run `saveslot verify` after the upgrade, and put the values right before you change the structure of the table: such a change fails while one of its rows is wrong. A row a pending deletion touches has to wait until that deletion is cancelled or carried out. A wrong row that makes the rule of a derived table fail is put right too, and the table is worked out after; until then it is named as not checked. Reads as of a moment before the repair still give what was read then. A connection that read one of the wrong values sees `possibly_affected` on that row afterwards.
- f5a3a12: A web session of the viewer can revoke a connection, rename it, narrow its slot range, and remove an empty slot. A wider range is refused to it, as before.

### Patch Changes

- a34ec3e: Deleting what was said now also removes its value from the records of an earlier deletion on the same row. On a table without time or with an event date, where a value had been put back (by an undo, for example) and something else said about the row was deleted first, that first deletion's record, also when it had since been cancelled, could keep a copy of the value. On a state table the copy could be left only in the record of a conflict or a confirmation that was open on the row at the first deletion, over a shorter interval than the value's. The copy stayed in the log and in exports after the later deletion was carried out, and on the first two kinds of table the changes of the history could show it during its grace period. A deletion made from this version on covers what earlier versions wrote too. What a deletion already carried out left behind is not removed, and one confirmed before the upgrade and not yet carried out still removes only what it listed then.
  
  Some cancellations that went through before are now refused, as state tables did already: cancelling a deletion that closed a conflict or a confirmation, while a later deletion that also covers the record of it is still pending. Cancel the later one first; the refusal names it.
- 5516e06: In Chinese, the authorization page and the confirmation page call a slot 「数据空间」, as the web viewer does; they said 「slot」 before. The confirmation page gives 「slot」 in brackets the first time, since the command line uses that word. Two sentences of the viewer's list that still said 「Slot」 follow. English texts, the command line and the documents do not change.
- f299b01: A server command refused because the control database's tables are of a format this version does not know, as after going back to an earlier version, now says what to do: run the later version that wrote them, or one later still, on that database.
- cee93b1: Restoring a good backup is no longer refused with "content of these deletions … is in the restored database" because the deletion register's list of places came from another backup's history. It could happen after several restores, where the same number in the log is one record in one backup and another record in the next. The register now records which events a deletion's places are in, and only those the backup has are checked; a backup that still holds deleted content is refused as before.
  
  `server restore` writes `restore_positions_left_out` to its standard error, with the deletion and a number, when the places it works out for a deletion leave out some the register had listed in that backup and that hold content. When a restore is refused, the message now says to put back the last backup taken before the deletions first, not the oldest.
  
  Entries an earlier version wrote get this when the tenant is first opened, where its log has the confirmation the entry was made from. For any other entry a good backup may still be refused, and the message says how to go on; once this version has opened the tenant, no new entries of that kind arise. The register grows by about 100 bytes, and the names of the blocks listed, for each event a deletion's places are in.
- 3254a4b: Where the slot policy asks the user to confirm an undo of what another app wrote (`undo_revoke_others: user_confirms`), undoing another app's revoke of a whole entity in a table of values over time failed with an internal error and recorded nothing. It now waits for the user's confirmation, as the undo of a revoke of some days did. What such an undo shows it would fill is now, for each field, only the days on which the field gets a value back: a field that never had a value is no longer listed, nor are days that another write has filled since. When other writes have left such an undo nothing to give back, it is now closed; before, it stayed open and confirming it failed with an internal error.
- 6909097: The web viewer says "You" where the person signed in did something: in a record's history, a source's details, pending items, the read audit, and who last changed a record, a table's description or an Artifact. It showed their user ID (`u_…`), or in server mode the name they filled in. Connections keep their names. The API's answers do not change.
- Updated dependencies [af6ceb9]
- Updated dependencies [c70b132]
- Updated dependencies [a34ec3e]
- Updated dependencies [c69036f]
- Updated dependencies [8d6fa48]
- Updated dependencies [e61a1d1]
- Updated dependencies [5516e06]
- Updated dependencies [f19948b]
- Updated dependencies [3ba39e3]
- Updated dependencies [0172aa7]
- Updated dependencies [63901b8]
- Updated dependencies [f54a3f8]
- Updated dependencies [4d9ff4a]
- Updated dependencies [47398bd]
- Updated dependencies [c558de0]
- Updated dependencies [3073c91]
- Updated dependencies [731f134]
- Updated dependencies [daf59ba]
- Updated dependencies [70a5997]
- Updated dependencies [f3f59ef]
- Updated dependencies [f9899e4]
- Updated dependencies [5ac0e72]
- Updated dependencies [e152382]
- Updated dependencies [c4fd811]
- Updated dependencies [3a0f5ae]
- Updated dependencies [9d59be5]
- Updated dependencies [c3b94f3]
- Updated dependencies [7038233]
- Updated dependencies [cb1561d]
- Updated dependencies [9d59be5]
- Updated dependencies [ee17615]
- Updated dependencies [0e028f4]
- Updated dependencies [602ae56]
- Updated dependencies [5ae64b3]
- Updated dependencies [53002d2]
- Updated dependencies [6ae7d38]
- Updated dependencies [abd8e0b]
- Updated dependencies [4dab32a]
- Updated dependencies [eb1c710]
- Updated dependencies [54087d4]
- Updated dependencies [cee93b1]
- Updated dependencies [c70b132]
- Updated dependencies [28947e6]
- Updated dependencies [487afce]
- Updated dependencies [35b88ce]
- Updated dependencies [3254a4b]
- Updated dependencies [e745430]
- Updated dependencies [c3b8823]
- Updated dependencies [f5a3a12]
- Updated dependencies [351ed97]
- Updated dependencies [f269d62]
  - @fluxvita/saveslot-service@0.7.0
  - @fluxvita/saveslot-store-postgres@0.7.0
  - @fluxvita/saveslot-server@0.7.0
  - @fluxvita/saveslot-store-pglite@0.7.0

## 0.7.0-rc.1

### Minor Changes

- c70b132: **Before you restore a dump of a user's database on another server, make the role `saveslot_sql` there** (`CREATE ROLE saveslot_sql NOLOGIN`): once this version has opened a database with the role, its dumps hold grants to it, and `pg_restore --exit-on-error` stops at them where the role is missing.
  
  In server mode, the queries of `sql` and `lookup` can run as that role, which reads only the business tables and the derived ones. SaveSlot makes it when its own role has `CREATEROLE` or is a superuser; otherwise make it in advance, as the self-hosting guide says. Without it, everything runs as before, and the service log says which (`restricted_sql_role`). `SAVESLOT_SQL_ROLE` gives it another name; the processes of one deployment must have the same setting.
- e745430: `saveslot verify` now lists values that read as something other than what the log gives, and `saveslot verify --repair` shows each one as it is and as it should be, and puts them all right once you confirm. Two kinds are left by earlier versions: totals of a derived table imported before 0.6.2 from a log with a deletion carried out, and rows whose unit or decimal places changed while a deletion was pending that was then cancelled, on 0.6.0 or earlier (5 kg read as 5 g). If either may have happened to you, run `saveslot verify` after the upgrade, and put the values right before you change the structure of the table: such a change fails while one of its rows is wrong. A row a pending deletion touches has to wait until that deletion is cancelled or carried out. A wrong row that makes the rule of a derived table fail is put right too, and the table is worked out after; until then it is named as not checked. Reads as of a moment before the repair still give what was read then. A connection that read one of the wrong values sees `possibly_affected` on that row afterwards.

### Patch Changes

- f299b01: A server command refused because the control database's tables are of a format this version does not know, as after going back to an earlier version, now says what to do: run the later version that wrote them, or one later still, on that database.
- Updated dependencies [c70b132]
- Updated dependencies [e152382]
- Updated dependencies [9d59be5]
- Updated dependencies [9d59be5]
- Updated dependencies [53002d2]
- Updated dependencies [eb1c710]
- Updated dependencies [c70b132]
- Updated dependencies [28947e6]
- Updated dependencies [e745430]
- Updated dependencies [351ed97]
- Updated dependencies [f269d62]
  - @fluxvita/saveslot-store-postgres@0.7.0-rc.1
  - @fluxvita/saveslot-service@0.7.0-rc.1
  - @fluxvita/saveslot-server@0.7.0-rc.1
  - @fluxvita/saveslot-store-pglite@0.7.0-rc.1

## 0.7.0-rc.0

### Minor Changes

- f19948b: The authorization page lets the user choose which slots an app can use: all, including ones created later, which is chosen beforehand, or only the slots ticked. Before, an app connected this way always got every slot, and its range could only be changed afterwards. When an app whose connection covers only some slots authorizes again, the page fills in those slots, so leaving it as it is does not give all; an app that comes with a new client ID is not recognized. If a slot chosen is gone before the app redeems its code, nothing is issued and the app starts again. Connections there are do not change. An authorization under way during the upgrade has to be started again.
- 63901b8: **A deployer's own front end needs a change before this upgrade.** In server mode, a user session exchanged for an identity assertion (a console session) no longer issues a connection, widens a connection's slot range, changes a slot's policy or exports directly. The server records the operation and answers 403 `reverification_required`, as it does for the web viewer, and the person confirms it on the service's own page or with `saveslot approve`. A front end that does not know this answer sees these four fail, and nothing is carried out.
  
  - What the front end has to do: on 403 `reverification_required`, send the person to `confirm_url` (an export is confirmed on the command line only), then ask `GET /v1/confirmations/{pending}` how it ended and read the data again. A new connection's token is shown on the confirmation page and is not given to the front end.
  - A console session cannot approve what waits: `POST /v1/confirmations/{id}/approve` answers 403 `insufficient_scope` with `required_scope: "cli_session"`. It can list, look up and reject.
  - What it asked for ends with the platform session: a logout notice voids it, and the console session being replaced does not. To have the person sign in again, do so within the same platform session.
  - `SAVESLOT_HOST_RETURN_URL` (optional, the same in every process) is where the confirmation page links back to.
  - A user session signed in on the command line does these operations directly, as before. `GET /v1/confirmations` gives `from` for each: `viewer` or `console`; `saveslot approve` shows it.
- f54a3f8: In server mode, an operation a web session asked for can also be confirmed on a page of the service: the answer 403 `reverification_required` carries its address, `confirm_url`. The page shows what was recorded and what follows from it, and carries it out only under a sign-in made after the operation was asked for; one sign-in carries out one operation. Refusing needs no new sign-in. A new token is shown there once and does not reach the viewer. An export is still carried out on the command line only. The table `pending_operations` gets two columns for this in the same upgrade of remote authorization 5 to 6.
- 4d9ff4a: A web session may now ask to issue a connection, widen a connection's slot range, change a slot's policy and export. None of them is carried out for the page: the server records the operation with its parameters and answers 403 `reverification_required`, and the person confirms that record on the command line with `saveslot approve`, in local mode and in server mode. The result (a token, the exported file) goes to the command line and never to the page. One not confirmed within 10 minutes expires, and signing out of the viewer voids what that session asked for. In server mode the control database gets the table `pending_operations`, in the same upgrade of remote authorization 5 to 6 as the sign-in instants. `saveslot server web revoke-all` also voids every operation that waits, and says how many.
- 47398bd: `saveslot verify` and `saveslot doctor` now say when deletions already carried out left copies of the deleted value in the log, as deletions made by earlier versions could. `doctor` gives how many; `verify` lists where each one is and what kind of copy it is, never what it holds. These copies still go into exports and backups. Where a field's unit or precision was changed since, a copy whose value can no longer be compared is listed apart. They are not counted as problems, and this version does not remove them.
- f9899e4: In server mode, an export asked for in the web viewer or in a deployer's own front end is downloaded from the confirmation page. It no longer needs the command line. The person signs in again and presses "Download", and the file goes from the service to their browser; the front end gets neither the file nor an address for it.
  
  - One confirmation gives one download. One that breaks off is not resumed: start again where it was asked for.
  - The file is not encrypted, and the page says so. For an encrypted file, or a large one over a poor connection, `saveslot approve <id> -o <file> [--encrypt]` works as before.
  - `executed` for an export means that the download began. A front end should say that, and not that the export is complete.
- c3b94f3: A deployer's own front end can connect an agent without the confirmation page soon after the person signed in. In server mode, a console session's `connections.issue` is carried out directly, with the new token in the answer, when the person signed in no more than `SAVESLOT_RECENT_LOGIN_SECONDS` ago (600 by default), the scopes are among the default ones, the slots are listed rather than all, and no more than 3 have been issued for that signing in. Any other is confirmed as before.
  
  - The identity assertion has to carry `auth_time`, the instant the person last signed in interactively. Without it every connection is confirmed.
  - `connections.list` marks such a connection `issued_via: "recent_login"`, and `saveslot connection list` says so.
  - Such a connection stays when the person signs out; only revoking it ends it. A script injected into the front end could use this to connect agents of its own within the limits above. Set `SAVESLOT_RECENT_LOGIN_SECONDS=0` to have every connection confirmed. The setting must be the same in every process.
- cb1561d: Server mode: a login now records when it was established and when the person last signed in, for the operations that will ask for a fresh sign-in; nothing asks for one yet. An identity assertion may carry `auth_time`, the person's last interactive sign-in in whole seconds; an assertion whose `auth_time` is not whole seconds, is negative or is later than its `iat` is refused. The control database is upgraded in place (remote authorization 5 to 6, local accounts 1 to 2, external login 3 to 4): stop every process first. No row is deleted, and nobody signs in again.
- ee17615: A restore of a backup no longer brings back a member revoked since, or the scopes and range it had: they are kept in the anchor store as a connection's are, and put back. `saveslot server restore` lists the members apart. A connection whose scopes in the anchor store are not the restored log's, which normal running cannot leave, now stops the restore before it begins.
  
  - For a host with an anchor store of its own: `AnchorStore.putPrincipal(tenant, entry)` is now `putPrincipals(tenant, entries)`. All the entries are to be stored in one write or none of them: a member is revoked together with the connections it issued. An empty list writes nothing; a principal given twice, or an entry that is not valid, refuses the whole call.
  - For a host that calls `restoreTenant`: `reapplied` has `members` too (`revoked`, `changed`), and `ConnectionStateError.connections` is now `principals`.
- abd8e0b: In server mode, one account's reads sent at the same time are now answered in parallel within a process. Each open tenant keeps its one connection for writes, and its reads may also borrow up to two read-only connections, closed after 60 seconds unused. A new setting, `SAVESLOT_TENANT_READ_CONNECTIONS`, bounds the read-only connections a process holds, all tenants together; it defaults to 10, and 0 turns them off. When they are all in use, or the database refuses one, reads wait as before and none fails; a refused one is logged as `read_connection_refused`, at most once a minute for a tenant.
  
  The connection budget grows by that setting per process: `(SAVESLOT_TENANT_CONNECTIONS + SAVESLOT_TENANT_READ_CONNECTIONS) × processes + 9 × processes + imports × 3`. A deployment that set `max_connections` to exactly the old budget raises it by 10 per process, or sets the new setting to 0.
  
  Requests in flight at the same time have no order among them: a read sent before a write is answered may not see it. A read sent after the write's answer always does.
- 487afce: In server mode, you can share one Artifact with another account of the same deployment. `saveslot artifact share` shows which columns that account would see and gives an invitation link, once. When the person has accepted it, `saveslot artifact share-confirm` shows who it is, with a short code to compare with theirs, and shares it. They see live results and never the SQL, the slot or any other Artifact. `saveslot artifact shares` lists what is shared, and `saveslot artifact unshare` ends it at once.
  
  - A share is paused when what it covers changes: a query, a parameter, a bound column, or the definition of a table it reads. `share-confirm` shows the change, with the SQL before and after, and resumes it.
  - One asked for in the web viewer or in the deployer's front end waits until you confirm it on the confirmation page or with `saveslot approve`.
  - What the other account views is in your read records, marked with the share. It does not count as read by you.
  - The preview and the receipt of a deletion say with how many accounts an Artifact that reads the slot is shared.
  
  The operations are `artifact.share_invite`, `artifact.shares`, `artifact.share_confirm`, `artifact.unshare`, `shared.list` and `shared.evaluate`, for user sessions and web sessions only: a connection cannot share. In local mode they answer `not_in_this_version`.
- f5a3a12: A web session of the viewer can revoke a connection, rename it, narrow its slot range, and remove an empty slot. A wider range is refused to it, as before.

### Patch Changes

- a34ec3e: Deleting what was said now also removes its value from the records of an earlier deletion on the same row. On a table without time or with an event date, where a value had been put back (by an undo, for example) and something else said about the row was deleted first, that first deletion's record, also when it had since been cancelled, could keep a copy of the value. On a state table the copy could be left only in the record of a conflict or a confirmation that was open on the row at the first deletion, over a shorter interval than the value's. The copy stayed in the log and in exports after the later deletion was carried out, and on the first two kinds of table the changes of the history could show it during its grace period. A deletion made from this version on covers what earlier versions wrote too. What a deletion already carried out left behind is not removed, and one confirmed before the upgrade and not yet carried out still removes only what it listed then.
  
  Some cancellations that went through before are now refused, as state tables did already: cancelling a deletion that closed a conflict or a confirmation, while a later deletion that also covers the record of it is still pending. Cancel the later one first; the refusal names it.
- 5516e06: In Chinese, the authorization page and the confirmation page call a slot 「数据空间」, as the web viewer does; they said 「slot」 before. The confirmation page gives 「slot」 in brackets the first time, since the command line uses that word. Two sentences of the viewer's list that still said 「Slot」 follow. English texts, the command line and the documents do not change.
- cee93b1: Restoring a good backup is no longer refused with "content of these deletions … is in the restored database" because the deletion register's list of places came from another backup's history. It could happen after several restores, where the same number in the log is one record in one backup and another record in the next. The register now records which events a deletion's places are in, and only those the backup has are checked; a backup that still holds deleted content is refused as before.
  
  `server restore` writes `restore_positions_left_out` to its standard error, with the deletion and a number, when the places it works out for a deletion leave out some the register had listed in that backup and that hold content. When a restore is refused, the message now says to put back the last backup taken before the deletions first, not the oldest.
  
  Entries an earlier version wrote get this when the tenant is first opened, where its log has the confirmation the entry was made from. For any other entry a good backup may still be refused, and the message says how to go on; once this version has opened the tenant, no new entries of that kind arise. The register grows by about 100 bytes, and the names of the blocks listed, for each event a deletion's places are in.
- 3254a4b: Where the slot policy asks the user to confirm an undo of what another app wrote (`undo_revoke_others: user_confirms`), undoing another app's revoke of a whole entity in a table of values over time failed with an internal error and recorded nothing. It now waits for the user's confirmation, as the undo of a revoke of some days did. What such an undo shows it would fill is now, for each field, only the days on which the field gets a value back: a field that never had a value is no longer listed, nor are days that another write has filled since. When other writes have left such an undo nothing to give back, it is now closed; before, it stayed open and confirming it failed with an internal error.
- 6909097: The web viewer says "You" where the person signed in did something: in a record's history, a source's details, pending items, the read audit, and who last changed a record, a table's description or an Artifact. It showed their user ID (`u_…`), or in server mode the name they filled in. Connections keep their names. The API's answers do not change.
- Updated dependencies [a34ec3e]
- Updated dependencies [c69036f]
- Updated dependencies [8d6fa48]
- Updated dependencies [e61a1d1]
- Updated dependencies [5516e06]
- Updated dependencies [f19948b]
- Updated dependencies [3ba39e3]
- Updated dependencies [0172aa7]
- Updated dependencies [63901b8]
- Updated dependencies [f54a3f8]
- Updated dependencies [4d9ff4a]
- Updated dependencies [47398bd]
- Updated dependencies [c558de0]
- Updated dependencies [3073c91]
- Updated dependencies [731f134]
- Updated dependencies [daf59ba]
- Updated dependencies [70a5997]
- Updated dependencies [f3f59ef]
- Updated dependencies [f9899e4]
- Updated dependencies [5ac0e72]
- Updated dependencies [c4fd811]
- Updated dependencies [3a0f5ae]
- Updated dependencies [c3b94f3]
- Updated dependencies [7038233]
- Updated dependencies [cb1561d]
- Updated dependencies [ee17615]
- Updated dependencies [0e028f4]
- Updated dependencies [602ae56]
- Updated dependencies [5ae64b3]
- Updated dependencies [6ae7d38]
- Updated dependencies [abd8e0b]
- Updated dependencies [4dab32a]
- Updated dependencies [54087d4]
- Updated dependencies [cee93b1]
- Updated dependencies [487afce]
- Updated dependencies [35b88ce]
- Updated dependencies [3254a4b]
- Updated dependencies [c3b8823]
- Updated dependencies [f5a3a12]
  - @fluxvita/saveslot-service@0.7.0-rc.0
  - @fluxvita/saveslot-server@0.7.0-rc.0
  - @fluxvita/saveslot-store-postgres@0.7.0-rc.0
  - @fluxvita/saveslot-store-pglite@0.7.0-rc.0

## 0.6.2

### Patch Changes

- 46b54a0: Deleting what was said now also removes its value from writes that took it back a second time. When a value was changed and the change undone, and then changed and undone again (or put back by confirming an undo, or by returning to the earlier value in a conflict), the later write kept a copy of the value. After the source of the value was deleted and the deletion carried out, the current value was right, but the timeline of the row's history and exports still had the deleted one. A deletion made from this version on also covers what earlier versions wrote. What a deletion already carried out left behind is not removed, and one confirmed before the upgrade and not yet carried out still removes only what it listed then.
- bdd71af: Deleting what was said now also removes a date it gave from two more places in the record of a pending item. One is the current value shown for an undo that waits for a confirmation, where what the undo covers ends at a write of another field and the value itself goes on. The other is what the item would overwrite, where one request changed the same field twice and the second change cut the first. After the write that gave the date was deleted and the deletion carried out, the date could stay in the log and in exports, without the words or the value. A deletion made from this version on also covers what earlier versions wrote. What a deletion already carried out left behind is not removed, and one confirmed before the upgrade and not yet carried out still removes only what it listed then.
- ea5b253: Server mode with more than one process: when removing a slot and a read of the same slot wait for each other, and PostgreSQL ends one of them for the deadlock, that call is now answered `unavailable` (`busy`, try again after 1 second) instead of `internal`. Nothing was changed by it, and sending it again works. A whole slot's deletion that falls due and is ended this way stays pending and is tried again. The service log has a new event for such a call, `deadlock`.
- 9255fbc: Deleting a source no longer lets an older value take the place of the one a person chose in a conflict. Before, where a value written before the choice had been given no end and stopped at the deleted write, the deletion let it run on over the days of the choice, and the chosen value, or the previous value put back, was lost there without being listed. Now the choice keeps its days, and the older value goes on after them. A value already lost to a deletion that was carried out does not come back.
- dc2e7c7: The `## saveslot` section and the skill, after connecting: two hosts whose instruction files link to one file now see its section as SaveSlot's (the record of what SaveSlot wrote is kept by the file's resolved path); temporary files and skill directories a crashed write left are removed by the next write or install; a new instruction file takes the permissions the umask leaves instead of 0644; a blank line ends a block quote when finding the section's end; an installed package no longer takes `node_modules/skills/saveslot` for its skill; `saveslot doctor` gives the hosts' lines, an older skill among them, before the home is set up; and a relative `CODEX_HOME`, which is ignored, is said where Codex's files are written or removed, and by `doctor`.
- 3b63573: `saveslot mcp`, the process each MCP host starts, takes less than half the memory it took and answers sooner: it loads only what it needs to forward to the local service and to start it, no longer the whole command line with the kernel and the storage.
- de734de: Viewer pages of one browser that show the same Artifact with the same parameters no longer evaluate it twice when the browser is slow to pass the first page's result to the others.
- 14f3d80: **The product is written SaveSlot where people read it.** The command line's output and help, its errors, the MCP texts (the instructions, tool descriptions, receipts and refusals, the prompts, the rules a host's agent is given), the authorization and sign-in pages, and the web viewer's title now write SaveSlot. What is typed or matched stays lowercase: the command `saveslot`, the packages, `~/.saveslot` and its files, `SAVESLOT_*`, the scopes `saveslot.*`, the host entry named `saveslot` and the `## saveslot` section, and the `saveslot …:` tags of log lines.
- ee8ac7e: A write to an entity already changed many times is faster: it reads the entity's history once, no longer a second time for its receipt. The receipt does not change, and neither does a resend's.
- 0143fdd: Server mode on a PostgreSQL that does not give out `pg_checkpoint`, `pg_switch_wal()` or `wal_recycle = off`, as managed services often do not: the text of a deletion carried out is now removed from the files of the user's own database (tables, indexes and statistics). Before, nothing was cleaned there. It stays in the server's write-ahead log until the server overwrites it, and the clean-up is still reported as not done, with what is missing and what is left; its log archives, standbys and backups may keep it longer. `pg_maintain` is no longer needed where SaveSlot made the users' databases itself.
  
  For operators, before upgrading: keep disk free on the server for the write-ahead log to grow to `max_wal_size`, and at least 200 MB more, for each server process. The log in ordinary use is not enough to go by: after tables are written over, the next checkpoint takes longer, and what everybody writes meanwhile stays in the log until it is done. The first time each user's database is opened after the upgrade, the tables that deletions touched are written over once, for the deletions already carried out too. That takes the size of the tables again, and up to twice it in the write-ahead log. A log that fills the disk stops the whole server, for every user. So that it does not, at most 64 MB of tables are written over before the server's next checkpoint, and a user whose tables are larger is left as before until you set `SAVESLOT_RESIDUE_REWRITE_LIMIT_MB` (the service log's `rewrite_too_large` names the size and the setting); `0` turns it off. With all grants there, nothing is bounded, as before: keep room for the largest table with its indexes and for the log up to `max_wal_size`.
  
  That user's requests to a table wait while it is written. When the disk is full (`disk_full`) or the connection ends during it (`rewrite_cut_off`), nothing is written over on that server for 24 hours, or until a restart.
- b4c6daf: A write to an entity already changed many times is faster: working out its current state no longer takes time with the square of its changes, during which the process answered nothing else. What is stored does not change.
- 8b12372: Deleting sources and cancelling some of those deletions now gives the same state whatever order it was done in. Before, where a conflict had been settled by taking a candidate that partly repeated the value already there, the order could change which write a day was recorded as coming from, and later writes to that row could be refused with an internal error.
  
  Where the value chosen in a conflict reaches further once a source is deleted, over a value somebody gave there later or over days somebody revoked, the preview and the receipt now list each such stretch with the value before (`null` for revoked days) and after (`now_overridden`), on the command line, over MCP and in the viewer. A deletion that put a pending write in effect could be impossible to cancel only because the sources of that write came out in another order; it can be cancelled now.
  
  **When upgrading:** a deletion confirmed before the upgrade and still pending can make such a row wait. A write to it, or another deletion that touches it, is refused with `pending_deletion_target`, which names the deletion and says when it is due. Nothing has to be done: the row takes writes again once the deletion is carried out, at most 24 hours after it was confirmed, or once it is cancelled. Other rows are not affected. After a backup from before the upgrade is restored, a deletion the restore confirms again has seven days from then.
- f4d3e52: After a schema change dropped a field, a write that had given it a value could not be undone: the undo failed with `internal`, and nothing was written. Going back to the state before a conflict about a whole record (`take_previous`), and confirming an undo that was waiting when the field was dropped, failed the same way, and the details of such an item could not be opened. The other fields are now written back, and the ones left out are named in a new optional member, `dropped_fields`, of the receipt, the item's details and the decision's receipt. A write whose only changes were on fields dropped since is refused as `undo_target`, with the reason and the fields. Undos that failed before can be sent again.
- ce01dd0: A deleted value that 0.6.0 left in the database is now removed. When 0.6.0 carried out a deletion confirmed by 0.6.1, on a row written before an optional field was added to its table, the value stayed in the tables of the version before the field. No read and no export gave it, but it was in the database and in backups made since. It is found and removed when the store is opened; nothing needs to be done. Backups already made keep it. What cannot be removed is reported in the service's log as `row_not_repaired`, and the store opens all the same. An empty cell that 0.6.0 could add to the record of a row, when it cancelled a deletion after a field had been added, is put right too; it held nothing and no read showed it.
- acd8379: Browser tabs now show the current page name followed by the localized viewer label and SaveSlot. Artifact, Slot and table tabs use the displayed name once the page loads. A page that is not found says so on its tab too.
- 9335c1d: When the web viewer's own files do not load, or take long, the page says so in both languages and offers to load again. Before, it stayed blank, also when only its stylesheet hung.
- bb0497f: The web viewer's drawers and dialogs work with the keyboard and a screen reader: opening one moves the focus into it, the page behind cannot be reached until it closes, and closing it returns the focus to what opened it. Escape closes each of them but the layout editor, which holds an edit. An Artifact's layout drawer is no longer under the page's top bar, which hid its title and its Close button.
- Updated dependencies [46b54a0]
- Updated dependencies [bdd71af]
- Updated dependencies [40a3f16]
- Updated dependencies [ea5b253]
- Updated dependencies [9255fbc]
- Updated dependencies [ecef95a]
- Updated dependencies [9261335]
- Updated dependencies [c36def6]
- Updated dependencies [38ffdd4]
- Updated dependencies [bf123d3]
- Updated dependencies [3b63573]
- Updated dependencies [de734de]
- Updated dependencies [c79532c]
- Updated dependencies [cf3c191]
- Updated dependencies [6b4e5eb]
- Updated dependencies [172db03]
- Updated dependencies [acd8637]
- Updated dependencies [f30cf53]
- Updated dependencies [14f3d80]
- Updated dependencies [d909f95]
- Updated dependencies [7a3c604]
- Updated dependencies [ee8ac7e]
- Updated dependencies [a360904]
- Updated dependencies [0143fdd]
- Updated dependencies [9c88e67]
- Updated dependencies [b4c6daf]
- Updated dependencies [bb0497f]
- Updated dependencies [b5d8bb4]
- Updated dependencies [9d02edb]
- Updated dependencies [652508f]
- Updated dependencies [8b12372]
- Updated dependencies [f4d3e52]
- Updated dependencies [8d7e763]
- Updated dependencies [ce01dd0]
- Updated dependencies [acd8379]
  - @fluxvita/saveslot-service@0.6.2
  - @fluxvita/saveslot-server@0.6.2
  - @fluxvita/saveslot-store-pglite@0.6.2
  - @fluxvita/saveslot-store-postgres@0.6.2

## 0.6.1

### Patch Changes

- f4fb3e2: Deleting what was said now also removes the dates it gave from three more places in the log and in exports: the values a write recorded as overwritten when it was sent with `acknowledge`, and what an open or closed item says is in effect now, was before, and would be changed. Before, such a date could stay there after the deletion was carried out, without the words or the value. A deletion made from this version on also covers what earlier versions wrote. One confirmed before the upgrade and not yet carried out still removes only what it listed then, so such a date can stay; what a deletion already carried out left behind is not removed.
  
  Upgrading does not refresh any item. An open item whose entries now name more of the writes their dates came from is refreshed once, the next time its row is written to or a deletion touches it, even though what it shows is the same. A confirmation prepared before that refresh is then refused as changed and has to be asked for again, once.
- 4d810d1: Deleting what was said now also removes the dates it gave where another deletion on the same row, confirmed first and still in its grace period or cancelled since, had worked out a stretch again: what that deletion or its cancellation recorded of the later writes, and the period an item awaiting a decision covers. Before, such a date could stay in the log and in exports after both deletions were carried out, without the words or the value. A deletion made from this version on also covers what earlier versions wrote.
  
  Upgrading does not refresh any item. An open item whose period now names more of the writes its dates came from is refreshed once, the next time its row is written to or a deletion touches it; a confirmation prepared before that has to be asked for again, once.
- 48966ba: Deleting what was said now also removes a date it gave from the record of an undo. Where a revoke was undone on an entity that an earlier revoke had already taken a period from, and a value had been written into that period, the undo recorded a period ending where that value ended, without saying which write the date came from. After that write was deleted and the deletion carried out, the date could stay in the log and in exports, without the words or the value. The same could happen with a candidate of a pending item whose period ended where a decision before it did, and with a decision to take a candidate that an earlier deletion had left in effect for a part of its period only. A deletion made from this version on also covers what earlier versions wrote. What a deletion already carried out left behind is not removed, and one confirmed before the upgrade and not yet carried out still removes only what it listed then.
- 36d928b: Where a conflict item has several candidates, what each one would change no longer includes a stretch that only another candidate would change. It could happen when the candidate's own write was partly in effect, on another field. Only what `pending` and a write's receipt showed was wrong; what taking a candidate writes was not affected.
- 69e7f1a: A source can now be deleted when it wrote to a row before optional fields were added to that row's table. Before, adding one optional field was enough for every such deletion to be refused, for good. This also holds for stores that already had fields added by an earlier version: nothing has to be done after the upgrade. A deletion confirmed first can still be cancelled after an optional field is added.
  
  Other changes that rebuild a table still have such deletions refused: a required field, a field with a `backfill`, a change of unit or a lower precision, a dropped field.
- 52ecabc: `server restore` with a control database older than the tenant's data no longer gives a connection back access that was taken from it. Where the control database may not have seen a connection's last revocation or change of range, the connection stays revoked, or gets only the slots both sides have, also in a later restore of an older backup.
- 4f6739a: The parameter bar no longer offers a date range preset it does not know (one a newer service saved) as an option with no text. When such a preset is the range shown, the list gives its dates.
- 6c4854a: Where a tenant's storage was put back without the restore procedure while the tenant was open, cancelling a deletion the deletion register has as carried out is refused and changes nothing. It used to be accepted, and the register then said the deletion was cancelled. A confirmation or a cancellation refused for the register now writes `deletion_registry_mismatch` to the service log, with the deletions by ID; the remedy is the restore procedure.
- bc32e24: An entity that refused every write after a deletion was carried out takes writes again. In 0.5.4 and earlier, cancelling one of several deletions on the same entity could leave a revoke that another of them had taken away; the values read were right, but once that other deletion was carried out, each write failed with an internal error. Such entities are found and put right when the store is opened, also where a field was added to the table since; nothing needs to be done. The values, the history and the versions stay as they are. An entity with no value left once its deletions are carried out still refuses writes. One that cannot be put right is reported in the service's log as `row_not_repaired`, and the store opens all the same.
- 04995a1: A backup taken before two deletions is restored where it was refused with `deletion_again_not_implemented`: of two sentences given in one request, each for a row of its own; and of the sentence that revoked a row, or undid a write to it, and the one that wrote the row, when the first was deleted first. When a restore stops at its bound on the orders it tries, the error no longer says that deleted content is still in the backup.
- 204b719: A good backup is no longer refused at every restore with `positions_not_cleared` when it has only a part of what a deletion deleted, and another backup gave the same places to other content. The positions that are then not checked are counted in the log, `restore_positions_not_checked`.
- cffab9b: When `server restore` refuses a backup with `positions_not_cleared`, the error now says that the backup itself may be good, and which backup to restore first to get past it.
- 27a7116: Deleting a whole tenant in server mode:
  
  - It drops nothing on a server the deployment no longer uses. With the instance moved to another server and the former one still up, a round that reached the former one again dropped the databases there and recorded the deletion as done, the copy in use left. It now waits with `other_server`.
  - A cell that stops answering while a deletion is checked no longer holds the control database's connection until TCP gives up: the wait is a few seconds, and the next round tries again.
  - The scratch database of a replay comparison under the tenant's own name is always among those dropped.
- Updated dependencies [f4fb3e2]
- Updated dependencies [4d810d1]
- Updated dependencies [48966ba]
- Updated dependencies [7050288]
- Updated dependencies [ed52aa9]
- Updated dependencies [61b7f69]
- Updated dependencies [0821436]
- Updated dependencies [8386bf3]
- Updated dependencies [36d928b]
- Updated dependencies [69e7f1a]
- Updated dependencies [dccbcf8]
- Updated dependencies [e9f8394]
- Updated dependencies [52ecabc]
- Updated dependencies [4f6739a]
- Updated dependencies [aa664cd]
- Updated dependencies [10cc08d]
- Updated dependencies [6c4854a]
- Updated dependencies [bc32e24]
- Updated dependencies [20754c5]
- Updated dependencies [fcb3d67]
- Updated dependencies [9d1abfc]
- Updated dependencies [204b719]
- Updated dependencies [1c2e458]
- Updated dependencies [27a7116]
  - @fluxvita/saveslot-service@0.6.1
  - @fluxvita/saveslot-server@0.6.1
  - @fluxvita/saveslot-store-postgres@0.6.1
  - @fluxvita/saveslot-store-pglite@0.6.1

## 0.6.0

### Minor Changes

- 5a522f9: In server mode, a tenant whose application-layer schema was made with the first layer of isolation alone is moved to the second at an opening once the application-layer role can be used: when a deployer adds the role (or saveslot's role gets `CREATEROLE`) after the tenant's schema was made. The schema and its tables are given to the role in the opening's transaction, before the tenant serves, and saveslot's own role is left with no privilege on them, as for a schema made with the role. No step by hand is needed any longer. A move that waits more than two seconds for a lock (another process's read holding a table) or fails otherwise is undone: the tenant keeps the first layer, its Artifacts are served as before, and the next opening tries again. The service log's `app_storage_layer` says `moved` for a tenant moved, and `could` with `not_moved`, why, for one that was not; it no longer has `message`, which said how to do it by hand. A read that began just before another process moved the tenant is answered `unavailable` (`busy`), and succeeds when tried again. **This changes what backups need**: a tenant with the second layer cannot be dumped or restored as saveslot's own role, as its `saveslot_app` schema belongs to the application-layer role. Where the role can already be used, tenants still at the first layer are moved when this version first opens them, so check which role takes the backups before upgrading; where there is no role yet, change backups before adding it (the self-hosting guide, section 5, says how).
- 743f942: **The read audit gives each connection's latest reads in one call.** `reads.list` takes `per_connection` (1 to 50): of the reads the other filters keep, each connection's latest n, and the user session's own latest n as one more reader, all newest first. Until now this took one call per connection, so that one busy agent did not push the others out of a page. It is not paged: with `limit` or `cursor` it is `invalid_argument` (`mutually_exclusive`), outside 1 to 50 `invalid_argument` (`malformed`); the result has no `next_cursor`, and `total` is the number of reads given. Over HTTP it is `GET /v1/reads?per_connection=n`; on the command line, `saveslot reads --per-connection n`.
- 6a3285d: The outer layer of carrying out a whole slot's deletion: `saveslot slot delete <slot>` shows the slot's deletion preview and asks for the slot's name to confirm it, `--now` with no grace period (`immediate`), `--preview` for the preview and its handle only; `saveslot deletion apply <dc_…>` asks for the slot's name for a whole slot's handle and takes `--now`; the receipt says whether it was deleted and executed, or confirmed with its execution left to due execution. `GET /v1/deletions/overdue` (`deletions.overdue`, the user session's, read without a read record) gives the deletions overdue for physical erasure, either kind, and `saveslot status` and `saveslot doctor` show them with the home's user session, each its kind, its ID, its due time and how long past it, with no slot name; `/health`, which any caller may read, says nothing of them. The client has `deletions.overdue()`. `saveslot deletion apply <dc_…> --now` with a privacy deletion's handle is refused before asking.
- 591bc7f: A whole slot can be deleted with everything recorded of it. `saveslot slot delete <slot>` shows what goes and asks for the slot's name; the deletion can be cancelled within its grace period (`saveslot deletion cancel`), or carried out at once with `--now`; `saveslot deletion list` and `saveslot deletion status` show whole-slot deletions, and `saveslot status` and `saveslot doctor` show deletions overdue for physical erasure. Over HTTP: `deletion_preview` with `kind: "slot"`, for any caller with `saveslot.delete`; and, for user sessions only, `delete` of its handle (with `immediate`), `slots.cancel_deletion`, `slots.list_deletions`, `slots.deletion_status` and `deletions.overdue`. Over MCP, `deletion_preview` takes `slot_id` to preview a whole slot's deletion; only the user confirms it. The deletion register keeps whole-slot entries, a restore makes such deletions up in the log, and an import takes them. Tenants write whole-slot deletions only at storage format 8.
  
  Read records written before 0.6.0 of a `pending` list or of `sources`, when a whole slot is deleted, stay, with the parts of that slot taken out: they hold no content of the slot; `task` is a label the caller gave itself and stays as it was. A restricted SQL read that also read other slots keeps its structural fingerprint as it was: it still holds the opaque IDs of the deleted slot and its tables, no names and no content (07-scope-v1 §7).
  
  An export that holds a whole slot's deletion, whether pending, cancelled or carried out, says event format 4 in its manifest, so 0.4 and 0.5 refuse to import it, as written by a newer version, and the home it was to go into stays empty.
  
  A connection's slot range changed while one of its slots is being deleted takes that slot out for good: it no longer comes back when the deletion is cancelled. `saveslot connection slots` with a list of slots sends it also when it is the range as listed.
- a5bb2e7: Server mode: an operator can delete a whole tenant, with `saveslot server tenant delete` (`--tenant`, `--user` or `--subject`; `--preview`, `--grace`, `--yes`, `--database-missing`, `--cancel`, `--status`, `--list`). A deletion freezes the tenant at once: its sign-ins, connections and tokens are refused as a disabled account, a new tenant is not made for its owner, and nothing of it runs in the background; it can be withdrawn until it is due (`SAVESLOT_TENANT_DELETION_GRACE`, 7 days by default, 0 to 21 days). Once due, each server process's scan carries it out in steps that can be taken up again after a crash: the tenant's credentials, its databases (no `FORCE`), the instance's clean-up step (`CHECKPOINT`, `pg_switch_wal()`; what the database role lacks for it is recorded), then its directory row and its account. A deletion whose freeze the tenant's database no longer records, or whose database is gone, is not carried out but left waiting for the operator (`unconfirmed`). The databases are dropped only on the server they were on when the deletion passed its point of no return, also after a restart: with the cell on another server it waits (`other_server`), until the address is put back or the operator declares the former server gone (`--database-missing` again), after which it looks for the tenant's databases on the server in use, drops them there when they are the ones that moved along, and waits (`databases_unrecognized`) when it cannot tell; `identity_unreadable`, until the database role may read the server's system identifier again. The server log gains `tenant_deleted`, `tenant_deletion_overdue`, `tenant_deletion_unconfirmed`, `tenant_deletion_waiting`, `tenant_deletion_failed` and `tenant_deletion_scan_failed`; the command itself writes `tenant_deletion_started`, `tenant_deletion_withdrawn` and `tenant_deletion_declared_missing` on its standard error, to be kept by the deployment. A frozen tenant opened for a revocation carries out nothing on opening; the first use after a withdrawal opens it again (`tenant_reopened` with `why` `withdrawn`). `server user list` shows a deletion's state after the tenant ID.
  
  0.6.0 is a stop-all upgrade in server mode: stop every server process, back up the control database and the tenants' databases, then start the new version. Its reason is the control database going from format 5 to 6; each tenant's storage also goes from format 7 to 8 (with `activity`), as it is opened. After it has run, 0.5 refuses to start on the control database and to open an upgraded tenant's storage, so going back to 0.5 means putting back the backups taken before the upgrade. The control database's format 6 gains the tenant directory's deletion columns, the tenant states `deleting`, `purging` and `unconfirmed`, and the tables `deleted_tenants` and `tenant_deletion_keys` (empty: only the operator interface, not provided yet, writes it). `SAVESLOT_TENANT_DELETION_GRACE` joins the settings every process of a deployment must have the same. Each server process counts three more fixed connections (one on which creating a tenant holds its lock, two to carry a deletion out): the connection budget is now `SAVESLOT_TENANT_CONNECTIONS` × processes + 9 × processes + imports at the same time × 3.
  
  `server restore` refuses a tenant that was deleted or whose deletion is in progress, and clears a freeze its backup brings back.

### Patch Changes

- ba1826e: Cancelling a deletion no longer fails with an internal error when, on the same entity of a state table, another pending deletion took a revoke away and an earlier one had moved the revoke's end. Before, the deletion could not be cancelled and was carried out when its 24 hours were over, with the content the user wanted back.
- 3ca7051: Once a deletion is carried out, the days its write stated are no longer left in the log, and so in exports, by another deletion of the same entity confirmed before it. It happened on tables that hold a state over time, in two cases: on a table with no required field; and, on any of them, where a write with no end given had stopped at the deleted write's first day. No words and no values were left, only days. This holds for deletions confirmed from this version on: what a deletion confirmed by an earlier version recorded stays as it is, so days already left there stay, and those of a write deleted later can stay there too.
- 64a1b65: In local mode, a service killed, or a machine that lost power, in the first moments of a start could leave an empty `postmaster.pid` in the data directory, and no start succeeded after that (`the saveslot service did not start (internal)`). No data was lost. The service now removes this file when it is empty, before the database starts and with the data directory's lock held, and records `empty_lock_file_removed` in its log. A file with content is not touched.
- 849dd87: The request handlers now read a request's path and query the way the listener reads its target. A path that begins `//` stays a path, and what follows it is never read as a host. On the local socket, a request such as `//anything/v1/catalog` used to be served as `/v1/catalog`; it is now not found, as it already was on the HTTP listeners.
- a965312: `saveslot server restore`, run again after it stopped partway and then refused, no longer says that nothing was changed: it says that the restore has begun and is not finished, that the tenant does not serve until it is, and what to do next. The exit code is 5 as before.
- d1ef340: Restoring a backup after a crash no longer deletes a sentence nobody deleted, or stops halfway with `positions_not_cleared`, where two backups have different sentences under one `seq`. The deletion register records the ID of each deleted sentence and a restore goes by it; a restore numbers on from the largest `seq` the register names; and the high-water mark is advanced after each deletion is confirmed, cancelled or carried out. A deletion an earlier version registered, found in a restored backup by its `seq` alone, is not carried out at once: its content is hidden, and it can be cancelled for 24 hours.
- ffb8d2e: `saveslot server restore` lists a whole slot's deletion it made up as `pi_… (whole slot sl_…)`, with when it is due again and how to cancel it, a backup older than the slot, and the privacy deletions carried out with it. A tenant that does not open for its deletion registry names each deletion's kind in the service log, and a whole slot's deletion's slot by ID there and in server mode's refusal: in local mode's log, an entry of `deletions` is now `pi_…:<registry>/<log>:privacy` or `pi_…:<registry>/<log>:slot:sl_…`, where it ended after the two states. `saveslot import` refused for a deletion's placeholders without their content gives a next step with the deletion's confirmation.
- 7e8ddf4: In local mode, when the backup made before a storage format upgrade could not be made, `saveslot start` said that this version cannot upgrade the store. It now says that the backup was not made, that nothing was upgraded and the data was not changed, why (not enough space, no permission, a symbolic link, or an earlier backup of other data, with its path, to be moved and not deleted), and to start again once that is dealt with. A backup that takes longer than a minute no longer makes `saveslot start` give up waiting, and `saveslot mcp` answers as during the rest of the upgrade meanwhile.
- fda83d5: The viewer can link its brand to the page configured by `SAVESLOT_WEB_HOME_URL` and open an Artifact at its link on another origin. Artifact links can select declared choices and date presets through sign-in.
- a13c406: On a self-hosted server with local accounts, the first sign-in to the web viewer no longer stops on the password page. The person was signed in, but some browsers, Chrome and Safari among them, blocked the way on to the viewer's origin, and the viewer had to be opened again. The login page now answers that sign-in with a page that moves on by itself, with a link for a browser that does not; its content security policy is as it was.
- 4a88d0a: The web viewer's layout editor now sends only a JSON Patch, never the whole Spec. An edit that would need more than 50 operations is not saved: the editor says so and asks for the edit to be saved in parts. It writes only the members it knows and moves blocks with `move`, so keys a newer version saved on a block or on the Spec are kept. It edits only when the viewer and the service are the same minor version; otherwise it is read-only and says which two versions differ. To tell, `WebSession` (`GET /web/session`, `POST /web/session`) now gives the service's `version`, the same as `/ready` gives.
- Updated dependencies [8e98aca]
- Updated dependencies [2b37113]
- Updated dependencies [36bb91e]
- Updated dependencies [5a522f9]
- Updated dependencies [c1ad751]
- Updated dependencies [ec51059]
- Updated dependencies [d2cac66]
- Updated dependencies [8a60b26]
- Updated dependencies [0824d6e]
- Updated dependencies [ba1826e]
- Updated dependencies [dc991f3]
- Updated dependencies [765d384]
- Updated dependencies [6a451c6]
- Updated dependencies [4a2fe2f]
- Updated dependencies [ba96502]
- Updated dependencies [3ca7051]
- Updated dependencies [1b37163]
- Updated dependencies [bf5fe99]
- Updated dependencies [36156ed]
- Updated dependencies [3473ff6]
- Updated dependencies [24afd87]
- Updated dependencies [64a1b65]
- Updated dependencies [3d896d8]
- Updated dependencies [24dd25f]
- Updated dependencies [849dd87]
- Updated dependencies [485a7ba]
- Updated dependencies [9d7a95a]
- Updated dependencies [a820791]
- Updated dependencies [e0b0069]
- Updated dependencies [3fcf2c6]
- Updated dependencies [9d6160c]
- Updated dependencies [8027344]
- Updated dependencies [49a981c]
- Updated dependencies [64923e3]
- Updated dependencies [7c69cb2]
- Updated dependencies [47c379e]
- Updated dependencies [743f942]
- Updated dependencies [ea77697]
- Updated dependencies [273fcf4]
- Updated dependencies [a965312]
- Updated dependencies [d1ef340]
- Updated dependencies [9c83dae]
- Updated dependencies [2dc58f9]
- Updated dependencies [6a3285d]
- Updated dependencies [1390a00]
- Updated dependencies [2471c46]
- Updated dependencies [ffb8d2e]
- Updated dependencies [6c1ab3a]
- Updated dependencies [6b42425]
- Updated dependencies [fda83d5]
- Updated dependencies [15d3c43]
- Updated dependencies [caf3d80]
- Updated dependencies [1d89965]
- Updated dependencies [a13c406]
- Updated dependencies [4a88d0a]
- Updated dependencies [591bc7f]
- Updated dependencies [a5bb2e7]
  - @fluxvita/saveslot-service@0.6.0
  - @fluxvita/saveslot-server@0.6.0
  - @fluxvita/saveslot-store-pglite@0.6.0
  - @fluxvita/saveslot-store-postgres@0.6.0

## 0.6.0-rc.0

### Minor Changes

- 5a522f9: In server mode, a tenant whose application-layer schema was made with the first layer of isolation alone is moved to the second at an opening once the application-layer role can be used: when a deployer adds the role (or saveslot's role gets `CREATEROLE`) after the tenant's schema was made. The schema and its tables are given to the role in the opening's transaction, before the tenant serves, and saveslot's own role is left with no privilege on them, as for a schema made with the role. No step by hand is needed any longer. A move that waits more than two seconds for a lock (another process's read holding a table) or fails otherwise is undone: the tenant keeps the first layer, its Artifacts are served as before, and the next opening tries again. The service log's `app_storage_layer` says `moved` for a tenant moved, and `could` with `not_moved`, why, for one that was not; it no longer has `message`, which said how to do it by hand. A read that began just before another process moved the tenant is answered `unavailable` (`busy`), and succeeds when tried again. **This changes what backups need**: a tenant with the second layer cannot be dumped or restored as saveslot's own role, as its `saveslot_app` schema belongs to the application-layer role. Where the role can already be used, tenants still at the first layer are moved when this version first opens them, so check which role takes the backups before upgrading; where there is no role yet, change backups before adding it (the self-hosting guide, section 5, says how).
- 743f942: **The read audit gives each connection's latest reads in one call.** `reads.list` takes `per_connection` (1 to 50): of the reads the other filters keep, each connection's latest n, and the user session's own latest n as one more reader, all newest first. Until now this took one call per connection, so that one busy agent did not push the others out of a page. It is not paged: with `limit` or `cursor` it is `invalid_argument` (`mutually_exclusive`), outside 1 to 50 `invalid_argument` (`malformed`); the result has no `next_cursor`, and `total` is the number of reads given. Over HTTP it is `GET /v1/reads?per_connection=n`; on the command line, `saveslot reads --per-connection n`.
- 6a3285d: The outer layer of carrying out a whole slot's deletion: `saveslot slot delete <slot>` shows the slot's deletion preview and asks for the slot's name to confirm it, `--now` with no grace period (`immediate`), `--preview` for the preview and its handle only; `saveslot deletion apply <dc_…>` asks for the slot's name for a whole slot's handle and takes `--now`; the receipt says whether it was deleted and executed, or confirmed with its execution left to due execution. `GET /v1/deletions/overdue` (`deletions.overdue`, the user session's, read without a read record) gives the deletions overdue for physical erasure, either kind, and `saveslot status` and `saveslot doctor` show them with the home's user session, each its kind, its ID, its due time and how long past it, with no slot name; `/health`, which any caller may read, says nothing of them. The client has `deletions.overdue()`. `saveslot deletion apply <dc_…> --now` with a privacy deletion's handle is refused before asking.
- 591bc7f: A whole slot can be deleted with everything recorded of it. `saveslot slot delete <slot>` shows what goes and asks for the slot's name; the deletion can be cancelled within its grace period (`saveslot deletion cancel`), or carried out at once with `--now`; `saveslot deletion list` and `saveslot deletion status` show whole-slot deletions, and `saveslot status` and `saveslot doctor` show deletions overdue for physical erasure. Over HTTP: `deletion_preview` with `kind: "slot"`, for any caller with `saveslot.delete`; and, for user sessions only, `delete` of its handle (with `immediate`), `slots.cancel_deletion`, `slots.list_deletions`, `slots.deletion_status` and `deletions.overdue`. Over MCP, `deletion_preview` takes `slot_id` to preview a whole slot's deletion; only the user confirms it. The deletion register keeps whole-slot entries, a restore makes such deletions up in the log, and an import takes them. Tenants write whole-slot deletions only at storage format 8.
  
  Read records written before 0.6.0 of a `pending` list or of `sources`, when a whole slot is deleted, stay, with the parts of that slot taken out: they hold no content of the slot; `task` is a label the caller gave itself and stays as it was. A restricted SQL read that also read other slots keeps its structural fingerprint as it was: it still holds the opaque IDs of the deleted slot and its tables, no names and no content (07-scope-v1 §7).
  
  An export that holds a whole slot's deletion, whether pending, cancelled or carried out, says event format 4 in its manifest, so 0.4 and 0.5 refuse to import it, as written by a newer version, and the home it was to go into stays empty.
  
  A connection's slot range changed while one of its slots is being deleted takes that slot out for good: it no longer comes back when the deletion is cancelled. `saveslot connection slots` with a list of slots sends it also when it is the range as listed.
- a5bb2e7: Server mode: an operator can delete a whole tenant, with `saveslot server tenant delete` (`--tenant`, `--user` or `--subject`; `--preview`, `--grace`, `--yes`, `--database-missing`, `--cancel`, `--status`, `--list`). A deletion freezes the tenant at once: its sign-ins, connections and tokens are refused as a disabled account, a new tenant is not made for its owner, and nothing of it runs in the background; it can be withdrawn until it is due (`SAVESLOT_TENANT_DELETION_GRACE`, 7 days by default, 0 to 21 days). Once due, each server process's scan carries it out in steps that can be taken up again after a crash: the tenant's credentials, its databases (no `FORCE`), the instance's clean-up step (`CHECKPOINT`, `pg_switch_wal()`; what the database role lacks for it is recorded), then its directory row and its account. A deletion whose freeze the tenant's database no longer records, or whose database is gone, is not carried out but left waiting for the operator (`unconfirmed`). The databases are dropped only on the server they were on when the deletion passed its point of no return, also after a restart: with the cell on another server it waits (`other_server`), until the address is put back or the operator declares the former server gone (`--database-missing` again), after which it looks for the tenant's databases on the server in use, drops them there when they are the ones that moved along, and waits (`databases_unrecognized`) when it cannot tell; `identity_unreadable`, until the database role may read the server's system identifier again. The server log gains `tenant_deleted`, `tenant_deletion_overdue`, `tenant_deletion_unconfirmed`, `tenant_deletion_waiting`, `tenant_deletion_failed` and `tenant_deletion_scan_failed`; the command itself writes `tenant_deletion_started`, `tenant_deletion_withdrawn` and `tenant_deletion_declared_missing` on its standard error, to be kept by the deployment. A frozen tenant opened for a revocation carries out nothing on opening; the first use after a withdrawal opens it again (`tenant_reopened` with `why` `withdrawn`). `server user list` shows a deletion's state after the tenant ID.
  
  0.6.0 is a stop-all upgrade in server mode: stop every server process, back up the control database and the tenants' databases, then start the new version. Its reason is the control database going from format 5 to 6; each tenant's storage also goes from format 7 to 8 (with `activity`), as it is opened. After it has run, 0.5 refuses to start on the control database and to open an upgraded tenant's storage, so going back to 0.5 means putting back the backups taken before the upgrade. The control database's format 6 gains the tenant directory's deletion columns, the tenant states `deleting`, `purging` and `unconfirmed`, and the tables `deleted_tenants` and `tenant_deletion_keys` (empty: only the operator interface, not provided yet, writes it). `SAVESLOT_TENANT_DELETION_GRACE` joins the settings every process of a deployment must have the same. Each server process counts three more fixed connections (one on which creating a tenant holds its lock, two to carry a deletion out): the connection budget is now `SAVESLOT_TENANT_CONNECTIONS` × processes + 9 × processes + imports at the same time × 3.
  
  `server restore` refuses a tenant that was deleted or whose deletion is in progress, and clears a freeze its backup brings back.

### Patch Changes

- ba1826e: Cancelling a deletion no longer fails with an internal error when, on the same entity of a state table, another pending deletion took a revoke away and an earlier one had moved the revoke's end. Before, the deletion could not be cancelled and was carried out when its 24 hours were over, with the content the user wanted back.
- 3ca7051: Once a deletion is carried out, the days its write stated are no longer left in the log, and so in exports, by another deletion of the same entity confirmed before it. It happened on tables that hold a state over time, in two cases: on a table with no required field; and, on any of them, where a write with no end given had stopped at the deleted write's first day. No words and no values were left, only days. This holds for deletions confirmed from this version on: what a deletion confirmed by an earlier version recorded stays as it is, so days already left there stay, and those of a write deleted later can stay there too.
- 64a1b65: In local mode, a service killed, or a machine that lost power, in the first moments of a start could leave an empty `postmaster.pid` in the data directory, and no start succeeded after that (`the saveslot service did not start (internal)`). No data was lost. The service now removes this file when it is empty, before the database starts and with the data directory's lock held, and records `empty_lock_file_removed` in its log. A file with content is not touched.
- 849dd87: The request handlers now read a request's path and query the way the listener reads its target. A path that begins `//` stays a path, and what follows it is never read as a host. On the local socket, a request such as `//anything/v1/catalog` used to be served as `/v1/catalog`; it is now not found, as it already was on the HTTP listeners.
- a965312: `saveslot server restore`, run again after it stopped partway and then refused, no longer says that nothing was changed: it says that the restore has begun and is not finished, that the tenant does not serve until it is, and what to do next. The exit code is 5 as before.
- d1ef340: Restoring a backup after a crash no longer deletes a sentence nobody deleted, or stops halfway with `positions_not_cleared`, where two backups have different sentences under one `seq`. The deletion register records the ID of each deleted sentence and a restore goes by it; a restore numbers on from the largest `seq` the register names; and the high-water mark is advanced after each deletion is confirmed, cancelled or carried out. A deletion an earlier version registered, found in a restored backup by its `seq` alone, is not carried out at once: its content is hidden, and it can be cancelled for 24 hours.
- ffb8d2e: `saveslot server restore` lists a whole slot's deletion it made up as `pi_… (whole slot sl_…)`, with when it is due again and how to cancel it, a backup older than the slot, and the privacy deletions carried out with it. A tenant that does not open for its deletion registry names each deletion's kind in the service log, and a whole slot's deletion's slot by ID there and in server mode's refusal: in local mode's log, an entry of `deletions` is now `pi_…:<registry>/<log>:privacy` or `pi_…:<registry>/<log>:slot:sl_…`, where it ended after the two states. `saveslot import` refused for a deletion's placeholders without their content gives a next step with the deletion's confirmation.
- 7e8ddf4: In local mode, when the backup made before a storage format upgrade could not be made, `saveslot start` said that this version cannot upgrade the store. It now says that the backup was not made, that nothing was upgraded and the data was not changed, why (not enough space, no permission, a symbolic link, or an earlier backup of other data, with its path, to be moved and not deleted), and to start again once that is dealt with. A backup that takes longer than a minute no longer makes `saveslot start` give up waiting, and `saveslot mcp` answers as during the rest of the upgrade meanwhile.
- fda83d5: The viewer can link its brand to the page configured by `SAVESLOT_WEB_HOME_URL` and open an Artifact at its link on another origin. Artifact links can select declared choices and date presets through sign-in.
- a13c406: On a self-hosted server with local accounts, the first sign-in to the web viewer no longer stops on the password page. The person was signed in, but some browsers, Chrome and Safari among them, blocked the way on to the viewer's origin, and the viewer had to be opened again. The login page now answers that sign-in with a page that moves on by itself, with a link for a browser that does not; its content security policy is as it was.
- 4a88d0a: The web viewer's layout editor now sends only a JSON Patch, never the whole Spec. An edit that would need more than 50 operations is not saved: the editor says so and asks for the edit to be saved in parts. It writes only the members it knows and moves blocks with `move`, so keys a newer version saved on a block or on the Spec are kept. It edits only when the viewer and the service are the same minor version; otherwise it is read-only and says which two versions differ. To tell, `WebSession` (`GET /web/session`, `POST /web/session`) now gives the service's `version`, the same as `/ready` gives.
- Updated dependencies [8e98aca]
- Updated dependencies [2b37113]
- Updated dependencies [36bb91e]
- Updated dependencies [5a522f9]
- Updated dependencies [c1ad751]
- Updated dependencies [ec51059]
- Updated dependencies [d2cac66]
- Updated dependencies [8a60b26]
- Updated dependencies [0824d6e]
- Updated dependencies [ba1826e]
- Updated dependencies [dc991f3]
- Updated dependencies [765d384]
- Updated dependencies [6a451c6]
- Updated dependencies [4a2fe2f]
- Updated dependencies [ba96502]
- Updated dependencies [3ca7051]
- Updated dependencies [1b37163]
- Updated dependencies [bf5fe99]
- Updated dependencies [36156ed]
- Updated dependencies [3473ff6]
- Updated dependencies [24afd87]
- Updated dependencies [64a1b65]
- Updated dependencies [3d896d8]
- Updated dependencies [24dd25f]
- Updated dependencies [849dd87]
- Updated dependencies [485a7ba]
- Updated dependencies [9d7a95a]
- Updated dependencies [a820791]
- Updated dependencies [e0b0069]
- Updated dependencies [3fcf2c6]
- Updated dependencies [9d6160c]
- Updated dependencies [8027344]
- Updated dependencies [49a981c]
- Updated dependencies [64923e3]
- Updated dependencies [7c69cb2]
- Updated dependencies [47c379e]
- Updated dependencies [743f942]
- Updated dependencies [ea77697]
- Updated dependencies [273fcf4]
- Updated dependencies [a965312]
- Updated dependencies [d1ef340]
- Updated dependencies [9c83dae]
- Updated dependencies [2dc58f9]
- Updated dependencies [6a3285d]
- Updated dependencies [1390a00]
- Updated dependencies [2471c46]
- Updated dependencies [ffb8d2e]
- Updated dependencies [6c1ab3a]
- Updated dependencies [6b42425]
- Updated dependencies [fda83d5]
- Updated dependencies [15d3c43]
- Updated dependencies [caf3d80]
- Updated dependencies [1d89965]
- Updated dependencies [a13c406]
- Updated dependencies [4a88d0a]
- Updated dependencies [591bc7f]
- Updated dependencies [a5bb2e7]
  - @fluxvita/saveslot-service@0.6.0-rc.0
  - @fluxvita/saveslot-server@0.6.0-rc.0
  - @fluxvita/saveslot-store-pglite@0.6.0-rc.0
  - @fluxvita/saveslot-store-postgres@0.6.0-rc.0

## 0.5.4

### Patch Changes

- @fluxvita/saveslot-service@0.5.4
  - @fluxvita/saveslot-store-pglite@0.5.4
  - @fluxvita/saveslot-store-postgres@0.5.4
  - @fluxvita/saveslot-server@0.5.4

## 0.5.3

### Patch Changes

- @fluxvita/saveslot-service@0.5.3
  - @fluxvita/saveslot-store-pglite@0.5.3
  - @fluxvita/saveslot-store-postgres@0.5.3
  - @fluxvita/saveslot-server@0.5.3

## 0.5.2

### Patch Changes

- 973f8d3: A request whose target is in absolute form (`GET https://host/… HTTP/1.1`) is now routed by the host in its target, which takes precedence over `Host`, as RFC 9112 requires. Before, it was routed by `Host`, so the target and `Host` could name two different origins. The host in the target is compared as written, as `Host` is. A target with a scheme other than `http` or `https`, with user information, with an empty host, or that is not a valid URL is refused with 400, as is a target of no form the service takes; a path that begins `//` is a path, not found, never read as a host. This holds in server mode and on the local viewer's listener.
  
  On HTTPS, the sign-in cookie of local accounts is now `__Host-saveslot_login`, as the spec already said, so a sibling host under the same domain cannot plant or shadow it. A browser signed in before the upgrade signs in once more: the old name is no longer read, and the next login or logout clears it; a logout from such a browser still ends its login. Logins from the command line are not affected.
- Updated dependencies [973f8d3]
- Updated dependencies [3ddc7a4]
- Updated dependencies [87e77d3]
- Updated dependencies [b56017a]
- Updated dependencies [bb5c600]
- Updated dependencies [087c7b1]
- Updated dependencies [aad48e0]
- Updated dependencies [73faf72]
- Updated dependencies [2d87db1]
- Updated dependencies [b02761c]
- Updated dependencies [94c7c75]
- Updated dependencies [bbe6076]
- Updated dependencies [32f2ca2]
- Updated dependencies [1b29c0c]
- Updated dependencies [d06da17]
- Updated dependencies [c20bbf0]
- Updated dependencies [7976b94]
- Updated dependencies [3660195]
- Updated dependencies [dc69df4]
- Updated dependencies [91a2f04]
- Updated dependencies [29d3181]
- Updated dependencies [693d995]
- Updated dependencies [d0796e9]
- Updated dependencies [4a2eecf]
- Updated dependencies [77316ca]
- Updated dependencies [b309ebc]
- Updated dependencies [85267e7]
- Updated dependencies [67f1fb4]
- Updated dependencies [a0ab89f]
- Updated dependencies [d748425]
- Updated dependencies [980bd78]
  - @fluxvita/saveslot-server@0.5.2
  - @fluxvita/saveslot-service@0.5.2
  - @fluxvita/saveslot-store-pglite@0.5.2
  - @fluxvita/saveslot-store-postgres@0.5.2

## 0.5.1

### Patch Changes

- d3a8d55: In local mode, an anchor file (`control/anchor.json`) of a format newer than this version reads is now refused as written by a newer saveslot, not as damaged: `saveslot start` reports `anchor_too_new` with exit code 5 and says to upgrade, nothing is changed, and `saveslot doctor` says the same and not to repair or delete the file, which holds the deletion register. A file that does not parse, or whose format is missing or not a positive whole number, is still reported as damaged.
- 8c290d6: Carrying out a deletion no longer leaves the deleted write's dates in an awaiting item's impact. Where a revoke or an undo would remove another principal's values, the item lists the stretches it would take away; a stretch cut by another write ended or started at that write's dates, and only the stretch's own writer was recorded as its source. Deleting the cutting write left those dates readable in the item's entries and in exports, though the item's details and the rows were clean.
  
  The same held for an awaiting undo's range (`scope_valid`) where a later write stopped its write-back.
  
  These entries and ranges now record every contribution their ends come from. A deletion also lists those written by earlier versions (0.4.0 to 0.5.0) when it takes away or restates the contribution one of their ends came from, worked out from the log by the same rule, not from dates that match: an end comes from the range's edge, from the writer's own item, or from a later write in effect on the same field that cuts it, and an undo's range from the later writes that keep part of it out. A write on another field, an earlier write or a candidate that merely ends on the same date is not a source, so deleting it no longer clears such an entry. An undo's gaps are now listed as one stretch where adjacent pieces are, as its values are; an item's `impact.filled_gaps` now name their `field`, one per field and stretch, and the agent's and the command line's item views name the field on each gap line.
  
  Deletions already carried out are not undone: dates they left in these entries stay in the log.
  
  After the upgrade, an open revoke or undo awaiting confirmation may be refreshed once, the next time it is judged again (a write to its row): its entries now name more sources, and an undo's gaps are merged. Every open revoke of another principal's values is refreshed this way, since its entries now name the revoke at its range's ends; an undo whose stretches nothing cut is not. A confirmation obtained before that refresh, the confirmation page included, is answered with `confirmation_mismatch`: look at the item again and confirm it.
- 6084440: `saveslot verify` and `log.verify` now report the blocks that deletions carried out before 0.5.0 left in awaiting items' entries: a value or a date the deletion should have cleared, still readable and exported. They are listed by position and item, never by content, in two kinds:
  - **to clear**: the original the entry copied was cleared. The deletion that cleared it is named. This release cannot tell the entries that will not be clearable, so the count is an upper bound on what a later release clears.
  - **inconsistent**: the log cannot tell. Reported only, never cleared.
  
  They are not problems: `verify`'s exit code does not change. In local mode `saveslot doctor` reminds you of how many there are. The service works the count out in the background after it starts and after due deletions run, and skips this check until it is done. In server mode, `log.verify` gives the list per tenant.
  
  Nothing is cleared in this release. Exports made before a deletion was carried out still hold what it deleted; discard them.
- 8feea43: When the local service fails to start, the record of why (`run/last-failure.json`, which `saveslot status` and `saveslot doctor` read) is now written before the service stops and releases the home. Before, a service that stopped right after a failed start could release the home first, so the record could be missing.
- Updated dependencies [8c290d6]
- Updated dependencies [6084440]
  - @fluxvita/saveslot-server@0.5.1
  - @fluxvita/saveslot-service@0.5.1
  - @fluxvita/saveslot-store-pglite@0.5.1
  - @fluxvita/saveslot-store-postgres@0.5.1

## 0.5.0

### Minor Changes

- 4e24988: Each tenant's database gains an application-layer schema, `saveslot_app`, made when the tenant is opened, with a format of its own. Artifacts are kept there. Restricted SQL cannot reach it, and runs only as saveslot's own role. In server mode a second layer keeps it apart: a role, `SAVESLOT_APP_ROLE` (`saveslot_app` by default), owns the schema, and saveslot's role takes its privileges only within a transaction that uses the schema. saveslot makes the role when its own role has `CREATEROLE`; otherwise a deployer makes it and grants it (see the self-hosting guide). The layer is judged by what saveslot's role can actually do, when the schema is made and at each opening: a superuser, a member of `pg_read_all_data` or `pg_write_all_data`, or a role that inherits the role's privileges gets the first layer alone. The service log records which layer each tenant's schema has (`app_storage_layer`). A tenant whose application-layer storage cannot be opened, as when the role was dropped, still serves everything else; only what uses that storage answers `unavailable`, and the log says why (`app_storage_unavailable`). `SAVESLOT_APP_ROLE` is one of the settings every process shares.
- 4e24988: The Artifact deletion register: Artifacts deleted after a backup are not brought back by restoring it. In server mode it is two tables of the control database, which goes to format 5; the step from 4 adds them empty, and upgrading needs every process stopped, as before. In local mode it is `control/artifact-register.json`, beside the anchor and backed up with it. A file the service cannot read is refused, never rebuilt, and `saveslot doctor` checks it. When a tenant is opened, the register is reconciled with what the tenant holds, or, after a restore or an import, applied: what it lists is deleted again. `saveslot server restore` lists the Artifacts that came back, by ID and revision.
- 524df28: Connecting Claude Code or Codex now ends with saveslot's text and skill in place. `saveslot setup` and `saveslot connect <host>` show, in the one consent of connecting, the host's user-level instruction file (`~/.claude/CLAUDE.md`, or `AGENTS.md` in `$CODEX_HOME` or `~/.codex`) with the whole `## saveslot` section, and the skill directory (`~/.claude/skills/saveslot/`, or `skills/saveslot/` in Codex's home, never `~/.agents/skills/`) with its files, and write them once agreed; `--yes` agrees where no one can be asked. An existing `## saveslot` section is replaced in place, up to the next heading of the same or a higher level (a `#` in a code block is not a heading), and the rest of the file is left as it is; a section saveslot did not write, or one edited since, is shown whole as what would be replaced, and answering no keeps it. saveslot keeps the path and hash of what it last wrote to each file in `host-files.json` under the home. The file is written through a temporary file and a rename, through a symbolic link to the file it points to; a write that fails does not fail connecting, and the connecting message is printed as before.
  
  The `## saveslot` section is rendered from the rules' one source in the contract package, in the user's voice: the two lines before the rules, then every numbered rule, with no tool name. It follows the connection's scopes and slot range: a read-only connection's has no write rules, and one without `saveslot.schema` or limited to some slots none of the sentences on creating a slot. `saveslot snippet` prints the default connection's, and its Chinese edition has the rules in English, as their source has them. The contract package gives `TOOL_SCOPES` and `toolsOfScopes`, the tools the server lists to a set of scopes.
  
  New commands: `saveslot snippet <host> --write` and `--remove` (only a section that is what saveslot last wrote; otherwise the difference is shown and nothing removed); `saveslot skill [--path]`; `saveslot skill install <host>` and `saveslot skill uninstall <host> [--force]`. The skill's single source is `skills/saveslot/` in the repository, its rules rendered from the contract package word for word as the server's `instructions` has them, and it is published with the `@fluxvita/saveslot` package. An installed skill carries a manifest (every entry's path and hash, and the installing version, which is also in its `SKILL.md` header); only a directory that has saveslot's manifest and matches it exactly is replaced or removed, the replacement leaving either the old directory or the new one; symbolic links inside it are never followed, and a skill directory that is itself a link is refused. `saveslot status` and `saveslot doctor` say when an installed skill is older than this saveslot.
- ccb0421: In server mode, an item only the user in person may confirm (its `user_session_only` is not empty, under the slot policy `undo_revoke_others: user_confirms`) now has a one-time confirmation page. The item's detail gives its address as `confirm_url`, and so does a write receipt for each new item of cause `other_writer`; showing the item again while the address is live gives the same address. The MCP text hands it to the user instead of the command. Local mode is unchanged.
  
  `GET /confirm/{token}` sends a browser that is not signed in to the same login as the authorization page, whatever state the token is in (whether it was used or has expired is said only after the login, to the account's user); the login's `return_to` carries an opaque handle, never the token. Signed in as the account the token belongs to, the page shows the item as `pending_show` gives it (the value in effect, the proposal or candidates, whose values confirming would remove, the connection that asked and the writer), with the decisions of `user_session_only`, `reject` where the item takes it, and Decline. `POST /confirm/{token}` takes the choice with a one-time form token, bound to the choices the page offered, and the login page's `Origin` check; it refuses a choice the page did not offer, and a submission within 1 second of the page being shown (again, from another tab), without using the token, and otherwise uses the token once: Decline does nothing, a choice is resolved with the user's session against the `item_ver` the token is bound to, and when the item changed a new token for its new version is issued and the page shown again. Another account's user is told only that the link belongs to another account. The pages carry the login page's headers and `Cross-Origin-Opener-Policy: same-origin`. A token is 128 bits and unpredictable, valid for 10 minutes and once, and the control database keeps only its hash; the request log names the routes, never their paths.
  
  This changes the control database's remote authorization tables to format 5 (`oauth_format`): `confirmations` is added, empty. The upgrade is stop-all, as every change of the control database's formats: stop every process, then `saveslot server start` or `saveslot server init` upgrades it; no row is deleted. An earlier version refuses format 5.
- 73e8aba: **An evaluation run can give the local service a provider of linked tables.** `saveslot start --eval-clock <moment> --eval-linked-provider <address> --eval-linked-key-file <file>` (`--foreground` likewise) gives that run a provider named `channels`, so that evals whose fixture has a connected source can list `channel_list` and `channel_tables` and add linked tables. The two options go together and only with `--eval-clock`; the address and the key file are taken as server mode takes `SAVESLOT_LINKED_PROVIDER_URL` and `SAVESLOT_LINKED_PROVIDER_KEY_FILE`, and a service given ones it cannot use does not start (`eval_linked_invalid`, `eval_linked_refused`). Like `--eval-clock`, they are not in `--help`, read no environment variable and no `config.toml`, and the automatic start of `saveslot mcp` never carries them. Local mode has no provider otherwise. `localCallers` takes the providers (`linked`).
- 44ac473: **Agents find saveslot's official skills over MCP.** An agent in a host with no skill installed can now find the official skills, the guides for keeping one kind of record, with the MCP tool `skill_read`. Without an `id` it lists them, each with when to use it, and ends with a line saying to draft a slot as usual when none fits. With an `id` it reads that skill's guide, or a file the guide names (`file`). The tool is listed to a connection with `saveslot.schema`, where `slot_create` is, and `slot_create`'s description points to it. The skills are the ones this version depends on (`@fluxvita/saveslot-skills`, `^0.2.0`), so they name this version's tools; their text is saveslot's own and is given outside the untrusted boundary when it matches what was released.
  
  The read operation `skills` gives the same over HTTP (`GET /v1/skills`, `GET /v1/skills/{id}` with `file`) to any credential with `saveslot.read`. It reads no data of the tenant and records nothing in the read_log; an unknown skill or file is `not_found` (`skill`, `skill_file`). The command line reads them with `saveslot skill read [<id>] [--file <path>]`. A server-mode deployment can hide skills by id with `SAVESLOT_HIDDEN_SKILLS`.
  
  To make room in the default tool list (still at most 6,570 tokens), repeated parameter texts are shorter: `task` ("Task label for all its calls; never user words or data."), `cursor`, the history tools' `row`, and the result-limit line of the tools that page by cursor ("Pages past 36,000 bytes: …"); `limit` no longer states its default (the contract's still applies, and over MCP the result budget may show fewer).
- 4e24988: Server mode refuses a control database that has a group of tables this version does not know: a `<group>_format` row of a later version's group, whose rows this version would neither upgrade nor void on a sign-out or a password change. Every command that opens the control database (`server start`, `server init`, `server user …`, `server restore`, `server web revoke-all`) exits with code 5 before changing anything, naming the group and, when the group recorded it, the version to use. A group added from 0.5.0 on records the version that added it (`<group>_since`); the web viewer's records `web_since`.
- 904ae7d: **Hosts that serve only the token API, for a same-origin proxy in front of the service.** A hosted deployment can put its own front end on another host name and forward a same-origin path there to the service, which saves a CORS preflight on each request that carries `Authorization`. `SAVESLOT_API_ALIASES` lists such hosts: DNS host names separated by commas, each optionally with `:port`. Whether the web viewer is on or off, a request whose `Host` is one of them is served only on `/v1/…`, `/oauth/token` and `/oauth/revoke`, and gets 421 on every page, `/mcp` and `/web/…`; `/health` and `/ready` answer as on any host. An entry that is not a DNS host name (a wildcard or an IP address included), that repeats, or that has the host name of `SAVESLOT_PUBLIC_URL` or, with the viewer on, of `SAVESLOT_WEB_ORIGIN` stops the server at start. With the viewer off, hosts other than the aliases are still not looked at. The aliases are part of the configuration fingerprint every process of a deployment shares.
- 4e24988: The local service gives the web viewer's address: `POST /v1/web/open`, the user session's only (an app's token is refused with `insufficient_scope`), with a `path` on the viewer that can name no other host or scheme. The first call opens the viewer's own loopback listener, on `127.0.0.1` at a port the system gives and on `::1` at the same port when it can, until the service stops; every call issues a one-time code, valid 60 seconds, in the address after `#`. The listener serves the viewer's files and `/web/…` only: a request's `Host` must be `127.0.0.1`, `[::1]` or `localhost` with its port (421 otherwise), an `Origin` one of its three origins (403), and it answers no CORS. The page redeems the code once for a short-lived token, valid 12 hours, sent in `X-Web-Session`; a second redemption is refused and voids the token the first gave. Codes and tokens are only in the service's memory, and the service log has when and how each redemption ended, never a code or a token. In server mode, `POST /v1/web/open` answers the viewer's address with no code.
- 4e24988: Server mode can turn the web viewer on: `SAVESLOT_WEB=on` with `SAVESLOT_WEB_ORIGIN`, the viewer's address on a host other than `SAVESLOT_PUBLIC_URL`'s. The two origins are told apart by the `Host` a request names, never by `X-Forwarded-Host`. The viewer's host serves the viewer's files (the entry page for its client-side routes, hashed files cached for a year) and `/web/…`, under the viewer's Content-Security-Policy and headers. On the service's host, `/web/…` is answered 421, and a request naming neither host is answered 421 too; `/health` and `/ready` answer whatever the host. The viewer origin answers no CORS preflight. With the viewer off, the default, `Host` is not looked at and `/web/…` does not exist (404). `SAVESLOT_ARTIFACT_URL` gives an Artifact's `link`, with the viewer on or off (by default the viewer's address of it when the viewer is on; none when it is off), and `SAVESLOT_WEB_HELP_URL` a help link the viewer shows. These four settings join those every process must share. A start with the viewer on and no viewer files in the build is refused (exit code 5) before anything is opened. With the viewer on, a request with two `Host` headers is answered 400. The files the build named with their content's hash, as its manifest lists them, are cached for a year; every other file is `no-cache`. The self-hosting guide says what turning the viewer on needs: a second host name, its certificate, and both hosts routed with `Host` passed on.
- 4e24988: The service's package carries the web viewer's files (`dist/web`), with the build's manifest of its hashed files, so a release can turn the viewer on with `SAVESLOT_WEB=on`. The container image carries them too. The package grows by about 70 KB packed, 225 KB unpacked, at the viewer as it is now.
- 4e24988: Server mode answers the web viewer's routes when it is turned on. `GET /oauth/web?code_challenge=…` on the service origin signs a browser in through the identity provider and sends the whole page back to the viewer origin with a one-time code in the fragment. `POST /web/session` redeems the code with its verifier for a web session, kept in the `__Host-saveslot-web` cookie (12 hours, `HttpOnly`, `Secure`, `SameSite=Strict`); a session the browser had is voided. `GET /web/session` gives the session with its CSRF token, an HMAC of the session token that is not stored. `POST /web/logout` ends the login the session came from. The rest of `/web/…` runs the `/v1` route of the same path with a web session as the credential, for the operations a web session may call: the Artifact operations except `artifact.create`. Every non-GET request must come from the viewer origin and carry the CSRF token; an operation outside the set is `insufficient_scope` (`user_session`) before its idempotency record is looked up; a 401 names the login address and has no OAuth challenge. A web session's `artifact.update` or `artifact.restore` that changes the query part is `invalid_argument` (`queries_need_agent`). `artifact.get`'s revisions say whether each has the current revision's query part (`queries_same`). A web session authenticates as its user's user session does.
  
  The identity provider interface has a new method, `endLoginById(user, login, now)`, which ends a login by its ID as `endLogin` ends a browser's; both built-in providers have it. `inLogin` now gives the login's name to show as well as its platform session ID, and web sessions record that name (in the web viewer's tables, format 1).
- 4e24988: Server mode keeps the web viewer's sessions in the control database: a group of tables of its own (`web_codes`, `web_sessions`, its format in `web_format`), made only in a deployment that turns the viewer on. A one-time code is bound to a login (its platform session ID taken from the login's row) and the page's `code_challenge` and lasts 60 seconds; redeemed once with its verifier, it gives a 12-hour session. A second redemption while the code is kept is refused and deletes the session the first gave. A web session authenticates as its user's user session does: a disabled account, a tenant not active and a disabled user principal refuse it with the same reason. A sign-out deletes the login's codes before it voids its grants and its web sessions after; an external login's web session carries the login's platform session ID, so a sign-out by that ID reaches it. A local password change deletes the user's codes and web sessions. `saveslot server web revoke-all` voids every web session and code, as after the control database is restored from a backup; the server's periodic sweep deletes expired ones too, and logs `web_sweep_failed` when it cannot.

### Patch Changes

- 2ed3dc3: The web viewer gets the SaveSlot brand mark and a favicon, a darker flat dark theme, and a quiet character-field background on the page margins that stops when the tab is hidden and stays still under reduced motion. Long unbroken text such as URLs now wraps inside cards, boards, lists and tables instead of overflowing.
- 932b150: In server mode, the web viewer opened with no session starts the sign-in itself, as 02-sessions §2.1 says, instead of stopping on the "signed out" page until the person clicks "Sign in": someone already signed in on the service, or on the identity provider it signs in through, lands on the page without doing anything. A sign-in whose code could not be redeemed, a viewer the person signed out of, and local mode still stop on that page.
- 9743982: A deletion register entry of a kind or with a key this version does not know is taken as written by a newer release: the tenant is refused as newer (`too_new`), as a store of a newer format is, and nothing is changed. Local mode's `saveslot start` reports `anchor_too_new` with exit code 5 instead of failing as `internal`; in server mode a request that opens that tenant is answered `unavailable` (`outdated`). The check is made when a tenant is opened. Before, such an entry was read as a damaged anchor.
- 4e24988: Artifacts can be read and evaluated. The service answers `artifact.catalog`, `artifact.list`, `artifact.get` (with `evaluate` and `check`), `artifact.evaluate` and `artifact.health`; they need `saveslot.read`. An evaluation runs each query of the Spec once, as the caller, with the visible range narrowed to the Artifact's slot, at one instant; parameters are checked and their date ranges taken in the slot's time zone (`this_week`, `this_month` and `this_year` are the whole calendar period). A query that fails fails alone; queries not reached within the evaluation's budget are `skipped`; the response is cut at 4 MiB from the later queries. The budget is provisional: 3 seconds a query, 10 seconds an evaluation in server mode and 5 in local mode. Each result carries an `etag`: the owner's from the write position (nothing run when nothing changed), a connection's from the result; checks with `if_none_match` are at least 30 seconds apart. An `insight` shows when it was written, and to the owner whether the data moved since. A connection sees only the Artifacts of slots in its range and not removed, and what it cannot see is `not_found`. The contract gains the types of Artifact operations, their error and detail codes, and the Artifact warnings.
- 4e24988: Expired Artifact idempotency records are physically deleted: every hour in a tenant that is open, when a tenant is opened and before it is closed. A tenant that is closed keeps them until it is opened again. A clean-up that fails is logged (`artifact_requests_cleanup_failed`) and does not stop the opening, the close or the service.
- 4e24988: Artifacts can be created, changed, restored and deleted. The service answers `artifact.create`, `artifact.update` (a whole Spec or a JSON Patch), `artifact.restore` and `artifact.delete`, which need `saveslot.artifact`; a user session has it, and a connection has it when it is issued with it. Saving validates the structure and the references, runs every query as the caller on the slot with the parameters' defaults, and checks the bindings against the columns that run gives; any error leaves the existing revision as it was, and the trial run's reads name the revision made, or 0. A change carries `base_rev`, a revision token, checked under the Artifact's row lock (`artifact_outdated`). Each Artifact keeps its latest 100 revisions; a tenant holds at most 200 Artifacts. Requests are idempotent: a retry within the window is replayed, with no text kept, also after the Artifact was deleted. A deletion is registered in the Artifact deletion register before it commits. An insight's baseline is computed at save when it or its queries changed, and copied otherwise. The kernel's `sql` can hand a read to its caller to keep later (`deferKeep`).
- 9d301b4: A deletion no longer lists blocks it has nothing to do with, and no longer misses blocks it must clear, after a cancellation made while another deletion was pending on the same row. Before, such a later deletion compared its own replay with blocks that cancellation gave, made with the other deletion in effect:
  - carrying it out could erase the row's point-in-time history: `history` as of a moment before the deleted write returned no rows;
  - in the mirror case it left blocks resting on what it deleted.
  
  An awaiting item's proposal entries now name every contribution their value and interval ends come from, and a deletion lists them by that. Entries written by earlier versions name only the proposal itself: a deletion lists such an entry when any entry ever given for its item rests on what it deletes, including entries given under a deletion that was later cancelled. Before, an entry an earlier deletion had refreshed could keep a deleted value or interval end readable after the deletion was carried out.
  
  Current values were not affected.
  
  What this release cannot undo:
  - **Deletions already carried out.** Their effects stay: point-in-time history they erased stays erased, and content they left in an item's entries stays in the log.
  - **Deletions confirmed before this release.** A deletion confirmed in the 24 hours before the upgrade, on a row that had a cancellation while another deletion was pending, keeps the list of positions its confirmation recorded. To get the new list, cancel it and confirm it again. That restarts its 24-hour grace period, and its content is readable in between. The cancellation can be refused, and the recorded list is then carried out, when:
    - another deletion on the row was carried out;
    - the row was written or decided on during the grace period;
    - the grace period is over.
- edebc0b: A sign-in refused on the identity provider's own paths (such as `/oauth/identity/callback` with an expired or already used state) now shows a page the person can read, in their browser's language, saying what to do next, instead of an empty error page. The authorization page, the device code page, the confirmation page and the web viewer's sign-in give the same page when the identity provider refuses to begin a sign-in. The status, headers and cookies are unchanged, and the page still does not say which check failed. These paths now write a request line too, as every other request does (route names `oauth.identity_callback`, `oauth.identity_logout`, `oauth.identity_client`, `account.login` and `account.logout`), so a refused sign-in can be found in the service log.
- 6dc0f2f: Server mode: with `SAVESLOT_SETUP_URL` set, the HTTP API's 401 and its 404 for a request to no route under `/v1/` end their `message` with "; to connect an agent, read <setup page>", so an agent that reached the API by guessing its paths finds the steps. Code and reason are unchanged; `/mcp` is unchanged.
- 5afc428: `saveslot server start` refused for settings that differ, or for the control database's upgrade, now says that a server still stopping is one of the causes: it holds the server lock until it has exited, after `SAVESLOT_SHUTDOWN_DRAIN` and its closing, so a start meanwhile is refused; wait for it to exit, then start. Before, the error named only a server running and another start at the same moment, though no other server seemed to run.
- Updated dependencies [744b995]
- Updated dependencies [55624f4]
- Updated dependencies [9743982]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [a0e6b57]
- Updated dependencies [6df19c0]
- Updated dependencies [a2dc4ab]
- Updated dependencies [8d71a1b]
- Updated dependencies [f4437e5]
- Updated dependencies [55624f4]
- Updated dependencies [ccb0421]
- Updated dependencies [ccb0421]
- Updated dependencies [aec92ff]
- Updated dependencies [aec92ff]
- Updated dependencies [9d301b4]
- Updated dependencies [aec92ff]
- Updated dependencies [73e8aba]
- Updated dependencies [409f090]
- Updated dependencies [edebc0b]
- Updated dependencies [9331085]
- Updated dependencies [0fe0a7f]
- Updated dependencies [4e24988]
- Updated dependencies [240f579]
- Updated dependencies [eb50964]
- Updated dependencies [4e24988]
- Updated dependencies [7449c56]
- Updated dependencies [192a19e]
- Updated dependencies [d9d443e]
- Updated dependencies [bb70025]
- Updated dependencies [3179373]
- Updated dependencies [1854f9b]
- Updated dependencies [49e22b3]
- Updated dependencies [e1474f6]
- Updated dependencies [9116fe3]
- Updated dependencies [010baa2]
- Updated dependencies [6e035d8]
- Updated dependencies [4e24988]
- Updated dependencies [6dc0f2f]
- Updated dependencies [44ac473]
- Updated dependencies [b2f61c0]
- Updated dependencies [8e16a54]
- Updated dependencies [4e24988]
- Updated dependencies [7476da4]
- Updated dependencies [904ae7d]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [273b659]
  - @fluxvita/saveslot-server@0.5.0
  - @fluxvita/saveslot-service@0.5.0
  - @fluxvita/saveslot-store-pglite@0.5.0
  - @fluxvita/saveslot-store-postgres@0.5.0

## 0.5.0-rc.2

### Patch Changes

- 9d301b4: A deletion no longer lists blocks it has nothing to do with, and no longer misses blocks it must clear, after a cancellation made while another deletion was pending on the same row. Before, such a later deletion compared its own replay with blocks that cancellation gave, made with the other deletion in effect:
  - carrying it out could erase the row's point-in-time history: `history` as of a moment before the deleted write returned no rows;
  - in the mirror case it left blocks resting on what it deleted.
  
  An awaiting item's proposal entries now name every contribution their value and interval ends come from, and a deletion lists them by that. Entries written by earlier versions name only the proposal itself: a deletion lists such an entry when any entry ever given for its item rests on what it deletes, including entries given under a deletion that was later cancelled. Before, an entry an earlier deletion had refreshed could keep a deleted value or interval end readable after the deletion was carried out.
  
  Current values were not affected.
  
  What this release cannot undo:
  - **Deletions already carried out.** Their effects stay: point-in-time history they erased stays erased, and content they left in an item's entries stays in the log.
  - **Deletions confirmed before this release.** A deletion confirmed in the 24 hours before the upgrade, on a row that had a cancellation while another deletion was pending, keeps the list of positions its confirmation recorded. To get the new list, cancel it and confirm it again. That restarts its 24-hour grace period, and its content is readable in between. The cancellation can be refused, and the recorded list is then carried out, when:
    - another deletion on the row was carried out;
    - the row was written or decided on during the grace period;
    - the grace period is over.
- Updated dependencies [9d301b4]
- Updated dependencies [6e035d8]
- Updated dependencies [8e16a54]
  - @fluxvita/saveslot-service@0.5.0-rc.2
  - @fluxvita/saveslot-server@0.5.0-rc.2
  - @fluxvita/saveslot-store-pglite@0.5.0-rc.2
  - @fluxvita/saveslot-store-postgres@0.5.0-rc.2

## 0.5.0-rc.1

### Patch Changes

- Updated dependencies [744b995]
- Updated dependencies [b2f61c0]
  - @fluxvita/saveslot-server@0.5.0-rc.1
  - @fluxvita/saveslot-service@0.5.0-rc.1
  - @fluxvita/saveslot-store-pglite@0.5.0-rc.1
  - @fluxvita/saveslot-store-postgres@0.5.0-rc.1

## 0.5.0-rc.0

### Minor Changes

- 4e24988: Each tenant's database gains an application-layer schema, `saveslot_app`, made when the tenant is opened, with a format of its own. Artifacts are kept there. Restricted SQL cannot reach it, and runs only as saveslot's own role. In server mode a second layer keeps it apart: a role, `SAVESLOT_APP_ROLE` (`saveslot_app` by default), owns the schema, and saveslot's role takes its privileges only within a transaction that uses the schema. saveslot makes the role when its own role has `CREATEROLE`; otherwise a deployer makes it and grants it (see the self-hosting guide). The layer is judged by what saveslot's role can actually do, when the schema is made and at each opening: a superuser, a member of `pg_read_all_data` or `pg_write_all_data`, or a role that inherits the role's privileges gets the first layer alone. The service log records which layer each tenant's schema has (`app_storage_layer`). A tenant whose application-layer storage cannot be opened, as when the role was dropped, still serves everything else; only what uses that storage answers `unavailable`, and the log says why (`app_storage_unavailable`). `SAVESLOT_APP_ROLE` is one of the settings every process shares.
- 4e24988: The Artifact deletion register: Artifacts deleted after a backup are not brought back by restoring it. In server mode it is two tables of the control database, which goes to format 5; the step from 4 adds them empty, and upgrading needs every process stopped, as before. In local mode it is `control/artifact-register.json`, beside the anchor and backed up with it. A file the service cannot read is refused, never rebuilt, and `saveslot doctor` checks it. When a tenant is opened, the register is reconciled with what the tenant holds, or, after a restore or an import, applied: what it lists is deleted again. `saveslot server restore` lists the Artifacts that came back, by ID and revision.
- 524df28: Connecting Claude Code or Codex now ends with saveslot's text and skill in place. `saveslot setup` and `saveslot connect <host>` show, in the one consent of connecting, the host's user-level instruction file (`~/.claude/CLAUDE.md`, or `AGENTS.md` in `$CODEX_HOME` or `~/.codex`) with the whole `## saveslot` section, and the skill directory (`~/.claude/skills/saveslot/`, or `skills/saveslot/` in Codex's home, never `~/.agents/skills/`) with its files, and write them once agreed; `--yes` agrees where no one can be asked. An existing `## saveslot` section is replaced in place, up to the next heading of the same or a higher level (a `#` in a code block is not a heading), and the rest of the file is left as it is; a section saveslot did not write, or one edited since, is shown whole as what would be replaced, and answering no keeps it. saveslot keeps the path and hash of what it last wrote to each file in `host-files.json` under the home. The file is written through a temporary file and a rename, through a symbolic link to the file it points to; a write that fails does not fail connecting, and the connecting message is printed as before.
  
  The `## saveslot` section is rendered from the rules' one source in the contract package, in the user's voice: the two lines before the rules, then every numbered rule, with no tool name. It follows the connection's scopes and slot range: a read-only connection's has no write rules, and one without `saveslot.schema` or limited to some slots none of the sentences on creating a slot. `saveslot snippet` prints the default connection's, and its Chinese edition has the rules in English, as their source has them. The contract package gives `TOOL_SCOPES` and `toolsOfScopes`, the tools the server lists to a set of scopes.
  
  New commands: `saveslot snippet <host> --write` and `--remove` (only a section that is what saveslot last wrote; otherwise the difference is shown and nothing removed); `saveslot skill [--path]`; `saveslot skill install <host>` and `saveslot skill uninstall <host> [--force]`. The skill's single source is `skills/saveslot/` in the repository, its rules rendered from the contract package word for word as the server's `instructions` has them, and it is published with the `@fluxvita/saveslot` package. An installed skill carries a manifest (every entry's path and hash, and the installing version, which is also in its `SKILL.md` header); only a directory that has saveslot's manifest and matches it exactly is replaced or removed, the replacement leaving either the old directory or the new one; symbolic links inside it are never followed, and a skill directory that is itself a link is refused. `saveslot status` and `saveslot doctor` say when an installed skill is older than this saveslot.
- ccb0421: In server mode, an item only the user in person may confirm (its `user_session_only` is not empty, under the slot policy `undo_revoke_others: user_confirms`) now has a one-time confirmation page. The item's detail gives its address as `confirm_url`, and so does a write receipt for each new item of cause `other_writer`; showing the item again while the address is live gives the same address. The MCP text hands it to the user instead of the command. Local mode is unchanged.
  
  `GET /confirm/{token}` sends a browser that is not signed in to the same login as the authorization page, whatever state the token is in (whether it was used or has expired is said only after the login, to the account's user); the login's `return_to` carries an opaque handle, never the token. Signed in as the account the token belongs to, the page shows the item as `pending_show` gives it (the value in effect, the proposal or candidates, whose values confirming would remove, the connection that asked and the writer), with the decisions of `user_session_only`, `reject` where the item takes it, and Decline. `POST /confirm/{token}` takes the choice with a one-time form token, bound to the choices the page offered, and the login page's `Origin` check; it refuses a choice the page did not offer, and a submission within 1 second of the page being shown (again, from another tab), without using the token, and otherwise uses the token once: Decline does nothing, a choice is resolved with the user's session against the `item_ver` the token is bound to, and when the item changed a new token for its new version is issued and the page shown again. Another account's user is told only that the link belongs to another account. The pages carry the login page's headers and `Cross-Origin-Opener-Policy: same-origin`. A token is 128 bits and unpredictable, valid for 10 minutes and once, and the control database keeps only its hash; the request log names the routes, never their paths.
  
  This changes the control database's remote authorization tables to format 5 (`oauth_format`): `confirmations` is added, empty. The upgrade is stop-all, as every change of the control database's formats: stop every process, then `saveslot server start` or `saveslot server init` upgrades it; no row is deleted. An earlier version refuses format 5.
- 73e8aba: **An evaluation run can give the local service a provider of linked tables.** `saveslot start --eval-clock <moment> --eval-linked-provider <address> --eval-linked-key-file <file>` (`--foreground` likewise) gives that run a provider named `channels`, so that evals whose fixture has a connected source can list `channel_list` and `channel_tables` and add linked tables. The two options go together and only with `--eval-clock`; the address and the key file are taken as server mode takes `SAVESLOT_LINKED_PROVIDER_URL` and `SAVESLOT_LINKED_PROVIDER_KEY_FILE`, and a service given ones it cannot use does not start (`eval_linked_invalid`, `eval_linked_refused`). Like `--eval-clock`, they are not in `--help`, read no environment variable and no `config.toml`, and the automatic start of `saveslot mcp` never carries them. Local mode has no provider otherwise. `localCallers` takes the providers (`linked`).
- 44ac473: **Agents find saveslot's official skills over MCP.** An agent in a host with no skill installed can now find the official skills, the guides for keeping one kind of record, with the MCP tool `skill_read`. Without an `id` it lists them, each with when to use it, and ends with a line saying to draft a slot as usual when none fits. With an `id` it reads that skill's guide, or a file the guide names (`file`). The tool is listed to a connection with `saveslot.schema`, where `slot_create` is, and `slot_create`'s description points to it. The skills are the ones this version depends on (`@fluxvita/saveslot-skills`, `^0.2.0`), so they name this version's tools; their text is saveslot's own and is given outside the untrusted boundary when it matches what was released.
  
  The read operation `skills` gives the same over HTTP (`GET /v1/skills`, `GET /v1/skills/{id}` with `file`) to any credential with `saveslot.read`. It reads no data of the tenant and records nothing in the read_log; an unknown skill or file is `not_found` (`skill`, `skill_file`). The command line reads them with `saveslot skill read [<id>] [--file <path>]`. A server-mode deployment can hide skills by id with `SAVESLOT_HIDDEN_SKILLS`.
  
  To make room in the default tool list (still at most 6,570 tokens), repeated parameter texts are shorter: `task` ("Task label for all its calls; never user words or data."), `cursor`, the history tools' `row`, and the result-limit line of the tools that page by cursor ("Pages past 36,000 bytes: …"); `limit` no longer states its default (the contract's still applies, and over MCP the result budget may show fewer).
- 4e24988: Server mode refuses a control database that has a group of tables this version does not know: a `<group>_format` row of a later version's group, whose rows this version would neither upgrade nor void on a sign-out or a password change. Every command that opens the control database (`server start`, `server init`, `server user …`, `server restore`, `server web revoke-all`) exits with code 5 before changing anything, naming the group and, when the group recorded it, the version to use. A group added from 0.5.0 on records the version that added it (`<group>_since`); the web viewer's records `web_since`.
- 904ae7d: **Hosts that serve only the token API, for a same-origin proxy in front of the service.** A hosted deployment can put its own front end on another host name and forward a same-origin path there to the service, which saves a CORS preflight on each request that carries `Authorization`. `SAVESLOT_API_ALIASES` lists such hosts: DNS host names separated by commas, each optionally with `:port`. Whether the web viewer is on or off, a request whose `Host` is one of them is served only on `/v1/…`, `/oauth/token` and `/oauth/revoke`, and gets 421 on every page, `/mcp` and `/web/…`; `/health` and `/ready` answer as on any host. An entry that is not a DNS host name (a wildcard or an IP address included), that repeats, or that has the host name of `SAVESLOT_PUBLIC_URL` or, with the viewer on, of `SAVESLOT_WEB_ORIGIN` stops the server at start. With the viewer off, hosts other than the aliases are still not looked at. The aliases are part of the configuration fingerprint every process of a deployment shares.
- 4e24988: The local service gives the web viewer's address: `POST /v1/web/open`, the user session's only (an app's token is refused with `insufficient_scope`), with a `path` on the viewer that can name no other host or scheme. The first call opens the viewer's own loopback listener, on `127.0.0.1` at a port the system gives and on `::1` at the same port when it can, until the service stops; every call issues a one-time code, valid 60 seconds, in the address after `#`. The listener serves the viewer's files and `/web/…` only: a request's `Host` must be `127.0.0.1`, `[::1]` or `localhost` with its port (421 otherwise), an `Origin` one of its three origins (403), and it answers no CORS. The page redeems the code once for a short-lived token, valid 12 hours, sent in `X-Web-Session`; a second redemption is refused and voids the token the first gave. Codes and tokens are only in the service's memory, and the service log has when and how each redemption ended, never a code or a token. In server mode, `POST /v1/web/open` answers the viewer's address with no code.
- 4e24988: Server mode can turn the web viewer on: `SAVESLOT_WEB=on` with `SAVESLOT_WEB_ORIGIN`, the viewer's address on a host other than `SAVESLOT_PUBLIC_URL`'s. The two origins are told apart by the `Host` a request names, never by `X-Forwarded-Host`. The viewer's host serves the viewer's files (the entry page for its client-side routes, hashed files cached for a year) and `/web/…`, under the viewer's Content-Security-Policy and headers. On the service's host, `/web/…` is answered 421, and a request naming neither host is answered 421 too; `/health` and `/ready` answer whatever the host. The viewer origin answers no CORS preflight. With the viewer off, the default, `Host` is not looked at and `/web/…` does not exist (404). `SAVESLOT_ARTIFACT_URL` gives an Artifact's `link`, with the viewer on or off (by default the viewer's address of it when the viewer is on; none when it is off), and `SAVESLOT_WEB_HELP_URL` a help link the viewer shows. These four settings join those every process must share. A start with the viewer on and no viewer files in the build is refused (exit code 5) before anything is opened. With the viewer on, a request with two `Host` headers is answered 400. The files the build named with their content's hash, as its manifest lists them, are cached for a year; every other file is `no-cache`. The self-hosting guide says what turning the viewer on needs: a second host name, its certificate, and both hosts routed with `Host` passed on.
- 4e24988: The service's package carries the web viewer's files (`dist/web`), with the build's manifest of its hashed files, so a release can turn the viewer on with `SAVESLOT_WEB=on`. The container image carries them too. The package grows by about 70 KB packed, 225 KB unpacked, at the viewer as it is now.
- 4e24988: Server mode answers the web viewer's routes when it is turned on. `GET /oauth/web?code_challenge=…` on the service origin signs a browser in through the identity provider and sends the whole page back to the viewer origin with a one-time code in the fragment. `POST /web/session` redeems the code with its verifier for a web session, kept in the `__Host-saveslot-web` cookie (12 hours, `HttpOnly`, `Secure`, `SameSite=Strict`); a session the browser had is voided. `GET /web/session` gives the session with its CSRF token, an HMAC of the session token that is not stored. `POST /web/logout` ends the login the session came from. The rest of `/web/…` runs the `/v1` route of the same path with a web session as the credential, for the operations a web session may call: the Artifact operations except `artifact.create`. Every non-GET request must come from the viewer origin and carry the CSRF token; an operation outside the set is `insufficient_scope` (`user_session`) before its idempotency record is looked up; a 401 names the login address and has no OAuth challenge. A web session's `artifact.update` or `artifact.restore` that changes the query part is `invalid_argument` (`queries_need_agent`). `artifact.get`'s revisions say whether each has the current revision's query part (`queries_same`). A web session authenticates as its user's user session does.
  
  The identity provider interface has a new method, `endLoginById(user, login, now)`, which ends a login by its ID as `endLogin` ends a browser's; both built-in providers have it. `inLogin` now gives the login's name to show as well as its platform session ID, and web sessions record that name (in the web viewer's tables, format 1).
- 4e24988: Server mode keeps the web viewer's sessions in the control database: a group of tables of its own (`web_codes`, `web_sessions`, its format in `web_format`), made only in a deployment that turns the viewer on. A one-time code is bound to a login (its platform session ID taken from the login's row) and the page's `code_challenge` and lasts 60 seconds; redeemed once with its verifier, it gives a 12-hour session. A second redemption while the code is kept is refused and deletes the session the first gave. A web session authenticates as its user's user session does: a disabled account, a tenant not active and a disabled user principal refuse it with the same reason. A sign-out deletes the login's codes before it voids its grants and its web sessions after; an external login's web session carries the login's platform session ID, so a sign-out by that ID reaches it. A local password change deletes the user's codes and web sessions. `saveslot server web revoke-all` voids every web session and code, as after the control database is restored from a backup; the server's periodic sweep deletes expired ones too, and logs `web_sweep_failed` when it cannot.

### Patch Changes

- 9743982: A deletion register entry of a kind or with a key this version does not know is taken as written by a newer release: the tenant is refused as newer (`too_new`), as a store of a newer format is, and nothing is changed. Local mode's `saveslot start` reports `anchor_too_new` with exit code 5 instead of failing as `internal`; in server mode a request that opens that tenant is answered `unavailable` (`outdated`). The check is made when a tenant is opened. Before, such an entry was read as a damaged anchor.
- 4e24988: Artifacts can be read and evaluated. The service answers `artifact.catalog`, `artifact.list`, `artifact.get` (with `evaluate` and `check`), `artifact.evaluate` and `artifact.health`; they need `saveslot.read`. An evaluation runs each query of the Spec once, as the caller, with the visible range narrowed to the Artifact's slot, at one instant; parameters are checked and their date ranges taken in the slot's time zone (`this_week`, `this_month` and `this_year` are the whole calendar period). A query that fails fails alone; queries not reached within the evaluation's budget are `skipped`; the response is cut at 4 MiB from the later queries. The budget is provisional: 3 seconds a query, 10 seconds an evaluation in server mode and 5 in local mode. Each result carries an `etag`: the owner's from the write position (nothing run when nothing changed), a connection's from the result; checks with `if_none_match` are at least 30 seconds apart. An `insight` shows when it was written, and to the owner whether the data moved since. A connection sees only the Artifacts of slots in its range and not removed, and what it cannot see is `not_found`. The contract gains the types of Artifact operations, their error and detail codes, and the Artifact warnings.
- 4e24988: Expired Artifact idempotency records are physically deleted: every hour in a tenant that is open, when a tenant is opened and before it is closed. A tenant that is closed keeps them until it is opened again. A clean-up that fails is logged (`artifact_requests_cleanup_failed`) and does not stop the opening, the close or the service.
- 4e24988: Artifacts can be created, changed, restored and deleted. The service answers `artifact.create`, `artifact.update` (a whole Spec or a JSON Patch), `artifact.restore` and `artifact.delete`, which need `saveslot.artifact`; a user session has it, and a connection has it when it is issued with it. Saving validates the structure and the references, runs every query as the caller on the slot with the parameters' defaults, and checks the bindings against the columns that run gives; any error leaves the existing revision as it was, and the trial run's reads name the revision made, or 0. A change carries `base_rev`, a revision token, checked under the Artifact's row lock (`artifact_outdated`). Each Artifact keeps its latest 100 revisions; a tenant holds at most 200 Artifacts. Requests are idempotent: a retry within the window is replayed, with no text kept, also after the Artifact was deleted. A deletion is registered in the Artifact deletion register before it commits. An insight's baseline is computed at save when it or its queries changed, and copied otherwise. The kernel's `sql` can hand a read to its caller to keep later (`deferKeep`).
- edebc0b: A sign-in refused on the identity provider's own paths (such as `/oauth/identity/callback` with an expired or already used state) now shows a page the person can read, in their browser's language, saying what to do next, instead of an empty error page. The authorization page, the device code page, the confirmation page and the web viewer's sign-in give the same page when the identity provider refuses to begin a sign-in. The status, headers and cookies are unchanged, and the page still does not say which check failed. These paths now write a request line too, as every other request does (route names `oauth.identity_callback`, `oauth.identity_logout`, `oauth.identity_client`, `account.login` and `account.logout`), so a refused sign-in can be found in the service log.
- 6dc0f2f: Server mode: with `SAVESLOT_SETUP_URL` set, the HTTP API's 401 and its 404 for a request to no route under `/v1/` end their `message` with "; to connect an agent, read <setup page>", so an agent that reached the API by guessing its paths finds the steps. Code and reason are unchanged; `/mcp` is unchanged.
- 5afc428: `saveslot server start` refused for settings that differ, or for the control database's upgrade, now says that a server still stopping is one of the causes: it holds the server lock until it has exited, after `SAVESLOT_SHUTDOWN_DRAIN` and its closing, so a start meanwhile is refused; wait for it to exit, then start. Before, the error named only a server running and another start at the same moment, though no other server seemed to run.
- Updated dependencies [55624f4]
- Updated dependencies [9743982]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [a0e6b57]
- Updated dependencies [6df19c0]
- Updated dependencies [a2dc4ab]
- Updated dependencies [8d71a1b]
- Updated dependencies [f4437e5]
- Updated dependencies [55624f4]
- Updated dependencies [ccb0421]
- Updated dependencies [ccb0421]
- Updated dependencies [aec92ff]
- Updated dependencies [aec92ff]
- Updated dependencies [aec92ff]
- Updated dependencies [73e8aba]
- Updated dependencies [409f090]
- Updated dependencies [edebc0b]
- Updated dependencies [9331085]
- Updated dependencies [0fe0a7f]
- Updated dependencies [4e24988]
- Updated dependencies [240f579]
- Updated dependencies [eb50964]
- Updated dependencies [4e24988]
- Updated dependencies [7449c56]
- Updated dependencies [192a19e]
- Updated dependencies [d9d443e]
- Updated dependencies [bb70025]
- Updated dependencies [3179373]
- Updated dependencies [1854f9b]
- Updated dependencies [49e22b3]
- Updated dependencies [e1474f6]
- Updated dependencies [9116fe3]
- Updated dependencies [010baa2]
- Updated dependencies [4e24988]
- Updated dependencies [6dc0f2f]
- Updated dependencies [44ac473]
- Updated dependencies [4e24988]
- Updated dependencies [7476da4]
- Updated dependencies [904ae7d]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [273b659]
  - @fluxvita/saveslot-server@0.5.0-rc.0
  - @fluxvita/saveslot-service@0.5.0-rc.0
  - @fluxvita/saveslot-store-pglite@0.5.0-rc.0
  - @fluxvita/saveslot-store-postgres@0.5.0-rc.0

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
