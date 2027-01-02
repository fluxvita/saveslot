# @fluxvita/saveslot-store-postgres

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

### Minor Changes

- c70b132: **Before you restore a dump of a user's database on another server, make the role `saveslot_sql` there** (`CREATE ROLE saveslot_sql NOLOGIN`): once this version has opened a database with the role, its dumps hold grants to it, and `pg_restore --exit-on-error` stops at them where the role is missing.
  
  In server mode, the queries of `sql` and `lookup` can run as that role, which reads only the business tables and the derived ones. SaveSlot makes it when its own role has `CREATEROLE` or is a superuser; otherwise make it in advance, as the self-hosting guide says. Without it, everything runs as before, and the service log says which (`restricted_sql_role`). `SAVESLOT_SQL_ROLE` gives it another name; the processes of one deployment must have the same setting.
- abd8e0b: In server mode, one account's reads sent at the same time are now answered in parallel within a process. Each open tenant keeps its one connection for writes, and its reads may also borrow up to two read-only connections, closed after 60 seconds unused. A new setting, `SAVESLOT_TENANT_READ_CONNECTIONS`, bounds the read-only connections a process holds, all tenants together; it defaults to 10, and 0 turns them off. When they are all in use, or the database refuses one, reads wait as before and none fails; a refused one is logged as `read_connection_refused`, at most once a minute for a tenant.
  
  The connection budget grows by that setting per process: `(SAVESLOT_TENANT_CONNECTIONS + SAVESLOT_TENANT_READ_CONNECTIONS) × processes + 9 × processes + imports × 3`. A deployment that set `max_connections` to exactly the old budget raises it by 10 per process, or sets the new setting to 0.
  
  Requests in flight at the same time have no order among them: a read sent before a write is answered may not see it. A read sent after the write's answer always does.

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

### Minor Changes

- c70b132: **Before you restore a dump of a user's database on another server, make the role `saveslot_sql` there** (`CREATE ROLE saveslot_sql NOLOGIN`): once this version has opened a database with the role, its dumps hold grants to it, and `pg_restore --exit-on-error` stops at them where the role is missing.
  
  In server mode, the queries of `sql` and `lookup` can run as that role, which reads only the business tables and the derived ones. SaveSlot makes it when its own role has `CREATEROLE` or is a superuser; otherwise make it in advance, as the self-hosting guide says. Without it, everything runs as before, and the service log says which (`restricted_sql_role`). `SAVESLOT_SQL_ROLE` gives it another name; the processes of one deployment must have the same setting.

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

### Minor Changes

- abd8e0b: In server mode, one account's reads sent at the same time are now answered in parallel within a process. Each open tenant keeps its one connection for writes, and its reads may also borrow up to two read-only connections, closed after 60 seconds unused. A new setting, `SAVESLOT_TENANT_READ_CONNECTIONS`, bounds the read-only connections a process holds, all tenants together; it defaults to 10, and 0 turns them off. When they are all in use, or the database refuses one, reads wait as before and none fails; a refused one is logged as `read_connection_refused`, at most once a minute for a tenant.
  
  The connection budget grows by that setting per process: `(SAVESLOT_TENANT_CONNECTIONS + SAVESLOT_TENANT_READ_CONNECTIONS) × processes + 9 × processes + imports × 3`. A deployment that set `max_connections` to exactly the old budget raises it by 10 per process, or sets the new setting to 0.
  
  Requests in flight at the same time have no order among them: a read sent before a write is answered may not see it. A read sent after the write's answer always does.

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
- 0143fdd: Server mode on a PostgreSQL that does not give out `pg_checkpoint`, `pg_switch_wal()` or `wal_recycle = off`, as managed services often do not: the text of a deletion carried out is now removed from the files of the user's own database (tables, indexes and statistics). Before, nothing was cleaned there. It stays in the server's write-ahead log until the server overwrites it, and the clean-up is still reported as not done, with what is missing and what is left; its log archives, standbys and backups may keep it longer. `pg_maintain` is no longer needed where SaveSlot made the users' databases itself.
  
  For operators, before upgrading: keep disk free on the server for the write-ahead log to grow to `max_wal_size`, and at least 200 MB more, for each server process. The log in ordinary use is not enough to go by: after tables are written over, the next checkpoint takes longer, and what everybody writes meanwhile stays in the log until it is done. The first time each user's database is opened after the upgrade, the tables that deletions touched are written over once, for the deletions already carried out too. That takes the size of the tables again, and up to twice it in the write-ahead log. A log that fills the disk stops the whole server, for every user. So that it does not, at most 64 MB of tables are written over before the server's next checkpoint, and a user whose tables are larger is left as before until you set `SAVESLOT_RESIDUE_REWRITE_LIMIT_MB` (the service log's `rewrite_too_large` names the size and the setting); `0` turns it off. With all grants there, nothing is bounded, as before: keep room for the largest table with its indexes and for the log up to `max_wal_size`.
  
  That user's requests to a table wait while it is written. When the disk is full (`disk_full`) or the connection ends during it (`rewrite_cut_off`), nothing is written over on that server for 24 hours, or until a restart.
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

- 27a7116: Deleting a whole tenant in server mode:
  
  - It drops nothing on a server the deployment no longer uses. With the instance moved to another server and the former one still up, a round that reached the former one again dropped the databases there and recorded the deletion as done, the copy in use left. It now waits with `other_server`.
  - A cell that stops answering while a deletion is checked no longer holds the control database's connection until TCP gives up: the wait is a few seconds, and the next round tries again.
  - The scratch database of a replay comparison under the tenant's own name is always among those dropped.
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

### Minor Changes

- a5bb2e7: Server mode: an operator can delete a whole tenant, with `saveslot server tenant delete` (`--tenant`, `--user` or `--subject`; `--preview`, `--grace`, `--yes`, `--database-missing`, `--cancel`, `--status`, `--list`). A deletion freezes the tenant at once: its sign-ins, connections and tokens are refused as a disabled account, a new tenant is not made for its owner, and nothing of it runs in the background; it can be withdrawn until it is due (`SAVESLOT_TENANT_DELETION_GRACE`, 7 days by default, 0 to 21 days). Once due, each server process's scan carries it out in steps that can be taken up again after a crash: the tenant's credentials, its databases (no `FORCE`), the instance's clean-up step (`CHECKPOINT`, `pg_switch_wal()`; what the database role lacks for it is recorded), then its directory row and its account. A deletion whose freeze the tenant's database no longer records, or whose database is gone, is not carried out but left waiting for the operator (`unconfirmed`). The databases are dropped only on the server they were on when the deletion passed its point of no return, also after a restart: with the cell on another server it waits (`other_server`), until the address is put back or the operator declares the former server gone (`--database-missing` again), after which it looks for the tenant's databases on the server in use, drops them there when they are the ones that moved along, and waits (`databases_unrecognized`) when it cannot tell; `identity_unreadable`, until the database role may read the server's system identifier again. The server log gains `tenant_deleted`, `tenant_deletion_overdue`, `tenant_deletion_unconfirmed`, `tenant_deletion_waiting`, `tenant_deletion_failed` and `tenant_deletion_scan_failed`; the command itself writes `tenant_deletion_started`, `tenant_deletion_withdrawn` and `tenant_deletion_declared_missing` on its standard error, to be kept by the deployment. A frozen tenant opened for a revocation carries out nothing on opening; the first use after a withdrawal opens it again (`tenant_reopened` with `why` `withdrawn`). `server user list` shows a deletion's state after the tenant ID.
  
  0.6.0 is a stop-all upgrade in server mode: stop every server process, back up the control database and the tenants' databases, then start the new version. Its reason is the control database going from format 5 to 6; each tenant's storage also goes from format 7 to 8 (with `activity`), as it is opened. After it has run, 0.5 refuses to start on the control database and to open an upgraded tenant's storage, so going back to 0.5 means putting back the backups taken before the upgrade. The control database's format 6 gains the tenant directory's deletion columns, the tenant states `deleting`, `purging` and `unconfirmed`, and the tables `deleted_tenants` and `tenant_deletion_keys` (empty: only the operator interface, not provided yet, writes it). `SAVESLOT_TENANT_DELETION_GRACE` joins the settings every process of a deployment must have the same. Each server process counts three more fixed connections (one on which creating a tenant holds its lock, two to carry a deletion out): the connection budget is now `SAVESLOT_TENANT_CONNECTIONS` × processes + 9 × processes + imports at the same time × 3.
  
  `server restore` refuses a tenant that was deleted or whose deletion is in progress, and clears a freeze its backup brings back.

### Patch Changes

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

### Minor Changes

- a5bb2e7: Server mode: an operator can delete a whole tenant, with `saveslot server tenant delete` (`--tenant`, `--user` or `--subject`; `--preview`, `--grace`, `--yes`, `--database-missing`, `--cancel`, `--status`, `--list`). A deletion freezes the tenant at once: its sign-ins, connections and tokens are refused as a disabled account, a new tenant is not made for its owner, and nothing of it runs in the background; it can be withdrawn until it is due (`SAVESLOT_TENANT_DELETION_GRACE`, 7 days by default, 0 to 21 days). Once due, each server process's scan carries it out in steps that can be taken up again after a crash: the tenant's credentials, its databases (no `FORCE`), the instance's clean-up step (`CHECKPOINT`, `pg_switch_wal()`; what the database role lacks for it is recorded), then its directory row and its account. A deletion whose freeze the tenant's database no longer records, or whose database is gone, is not carried out but left waiting for the operator (`unconfirmed`). The databases are dropped only on the server they were on when the deletion passed its point of no return, also after a restart: with the cell on another server it waits (`other_server`), until the address is put back or the operator declares the former server gone (`--database-missing` again), after which it looks for the tenant's databases on the server in use, drops them there when they are the ones that moved along, and waits (`databases_unrecognized`) when it cannot tell; `identity_unreadable`, until the database role may read the server's system identifier again. The server log gains `tenant_deleted`, `tenant_deletion_overdue`, `tenant_deletion_unconfirmed`, `tenant_deletion_waiting`, `tenant_deletion_failed` and `tenant_deletion_scan_failed`; the command itself writes `tenant_deletion_started`, `tenant_deletion_withdrawn` and `tenant_deletion_declared_missing` on its standard error, to be kept by the deployment. A frozen tenant opened for a revocation carries out nothing on opening; the first use after a withdrawal opens it again (`tenant_reopened` with `why` `withdrawn`). `server user list` shows a deletion's state after the tenant ID.
  
  0.6.0 is a stop-all upgrade in server mode: stop every server process, back up the control database and the tenants' databases, then start the new version. Its reason is the control database going from format 5 to 6; each tenant's storage also goes from format 7 to 8 (with `activity`), as it is opened. After it has run, 0.5 refuses to start on the control database and to open an upgraded tenant's storage, so going back to 0.5 means putting back the backups taken before the upgrade. The control database's format 6 gains the tenant directory's deletion columns, the tenant states `deleting`, `purging` and `unconfirmed`, and the tables `deleted_tenants` and `tenant_deletion_keys` (empty: only the operator interface, not provided yet, writes it). `SAVESLOT_TENANT_DELETION_GRACE` joins the settings every process of a deployment must have the same. Each server process counts three more fixed connections (one on which creating a tenant holds its lock, two to carry a deletion out): the connection budget is now `SAVESLOT_TENANT_CONNECTIONS` × processes + 9 × processes + imports at the same time × 3.
  
  `server restore` refuses a tenant that was deleted or whose deletion is in progress, and clears a freeze its backup brings back.

### Patch Changes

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

- 6bd1df2: Server mode: a short break of the control database's connection no longer stops the server at once. The server cuts every tenant connection it has open, so that it writes to no tenant while it holds no lock, and takes no new work (`/health` `starting` with `reason: "control_database_lost"`, `/ready` 503, `/v1` requests `unavailable` (`starting`)); a request that was writing gets a retryable error. It reconnects for 30 seconds at most, each try bounded by the time left, takes the "server is running" lock shared again and compares the server generation with the one it kept, then serves on (`control_database_reconnected`). Not back within 30 seconds, another session holding the lock alone, or the generation changed: it gives up (`control_database_given_up`, with why) and exits 7 as before.
  
  The server generation is a new row of `control_meta` (`server_generation`), added by control format 4 (the step 3 → 4) and raised each time a session gets the lock alone: `server start` when it gets it alone, `server restore`, `server init` when it gets it alone. A version before this one refuses a control database of format 4. `raiseServerGeneration`, `serverGeneration`, `TenantPool.severAll` and an optional `TenantStore.sever` are added.
- e258c51: Writing by `entity_key` no longer reads every entity of the table. Locating the entity that holds a key, and the `existing_keys` and `similar_keys` a receipt lists, now read a new kernel table of storage format 6, `entity_keys`: one row per entity of a state table that declares `entity_key`, with its key as the store holds it and where it was last written, indexed for a lookup by key and for the latest written keys. The answers are the same as before, in content and order: a key field a pending deletion lists still has no value, an entity none of whose key fields can be read is still left out of the keys listed, and an entity with no cell still comes last.
  
  `apply` keeps the table with `row_origins`; a switch recomputes where each entity was last written (and a rebuilt table's keys in the new version's shape); a removed slot's rows go with its tables. The key values are content: the table is listed among the plaintext residue and the tables the residue clean-up rewrites. Opening a store of format 5 builds the table and fills it in the upgrade to format 6, from `row_origins` and the stored key blocks, retired tables included; replay from an empty store gives the same rows.
- 303b0f7: The log's own tables are stored more compactly from storage format 6: `events` and `content` become `log_events` and `log_content`, an event header hash and a block checksum stored as 32 bytes instead of 64 hex characters, so a local home takes less space a row. A hash or checksum that is not 64 lowercase hex characters (only from damage or an old defect) is kept as its text in a column beside, never decoded: export writes the same bytes and `verify` reports the same as before. A tombstone clears both columns with the value.
  
  The upgrade of a format 5 store rewrites the log's tables and, in the same transaction, proves that nothing the log says changed: an event-by-event digest of the old and new tables, the whole `verify` of each with equal results (mismatches the store already had are carried over as they were), and every block a pending deletion lists still unreadable. It takes time in proportion to the log's size. The old tables are dropped in the same step in both modes. When the proof fails, the upgrade fails with `upgrade_failed`, the store stays at format 5, and the error carries what differed and at which event, without an SQLSTATE: `PgliteStoreError.mismatch` and `PostgresStoreError.mismatch` (`{ class, seq }`), the PostgreSQL backend's `upgrade_failed` event and the local service's log with `mismatch` and `seq`. Kernel: `UpgradeStepError` has `mismatch`; `hashText`, `hashParams` and `storedAsBytes` are exported; the backends' test option `formatUpgrade` takes `UpgradeStepSpec` (`upgradeStepOf`).
- 1793a55: The residue clean-up after a physical deletion can now be run and followed. The kernel's `runResidueCleanUp` cleans up the tombstones after the residue progress and moves the progress to the last of them only when the clean-up is done; not done, it is kept with its reason (and, for a wait that ran out, what held it) and tried again after a back-off of one minute, doubling, at most an hour, which `residueStatus` reads. The service's `cleanUpResidue` runs it and logs `residue_cleanup_not_done`. `purgeResidue` takes a `signal`: aborted, the step running finishes and the outcome is `stopped`. Both backends now clear the affected tables' statistics (`pg_clear_attribute_stats`) before `ANALYZE`, so that a table a deletion emptied keeps no old statistics. With a grant missing on PostgreSQL, no clean-up is done in place, and the documentation no longer says a rebuild takes its place.
  
  Two changes to types `@fluxvita/saveslot-store-postgres` exports since 0.3.0, not compatible: `ResidueMode`, when the clean-up cannot be done in place, is now `{ inPlace: false, missing }` instead of `{ rebuild: true, missing }` (the type moved to the kernel's storage port, and store-postgres exports it still); test `mode !== "in_place"` or `mode.inPlace === false`, not `mode.rebuild`. A clean-up asked while another runs on the same store now throws `PurgeRunningError` (code `purge_running`, from the kernel) instead of a plain `Error`; catch it by its class or its code. A clean-up on a store whose `residueMode` is not in place is now refused at its start with `PurgePermissionError`, step `grants`, `missing` listing what is missing, before any table is rewritten.
- 1c95901: The residue clean-up after a physical deletion (`purgeResidue`) no longer reports done while deleted rows may still be in the database's files. On PostgreSQL it waits, before the tables are rewritten and again before `pg_statistic` is, until nothing that can still see the deleted rows is left: a transaction with an ID or a prepared transaction of any database, a snapshot of the same database, or a replication slot of any database, read by transaction ID from `pg_stat_activity`, `pg_prepared_xacts` and `pg_replication_slots`. It no longer reads anything the server says in words, so it works the same whatever language the server reports in, and a rewrite or `ANALYZE` PostgreSQL skips for want of a grant now throws `purge_permission` instead of going unnoticed. `PurgeOutcome`'s `dead_not_removable` is gone; `snapshot_timeout` now names the holders still keeping the wait (`holders`: a session's database and pid, a prepared transaction's database and GID, a slot's name and database, and when it began where the role can read it), and not done may also be `horizon_unreadable`, naming the view that could not be read and its SQLSTATE. PGlite drops its final check, which nothing there could fail.
- 8262c91: The tenant storage format is 6. A store written by 0.1.0 to 0.3.x (format 5) is upgraded in place when this version first opens it: the kernel builds indexes from each table's schema (the time field of an event table, each group of duplicate keys, each reference field, the stretch end of a state table, and the record interval of version tables; a text value indexed by its SHA-256 through the function `saveslot_text_sha256` it creates), and timeless tables get a column `last_ver` for their default order. The wait grows with the data; local mode backs up first. Once upgraded, versions before 0.4.0 refuse the store when they open it, changing nothing: going back means putting back the backup made before the upgrade. Kernel: `STORAGE_FORMAT_VERSION` is 6; `UPGRADE_STEPS` holds the step from 5 to 6; `upgradePath` takes its steps explicitly; `physicalDefinitions` is exported.
- 6c39241: A storage format upgrade step (`UpgradeStep`) is a function given the step's transaction and the backend it runs on, `{ from, run(tx, ctx) }`, instead of a script of statements. Its transaction (`UpgradeTx`) sends one statement a call, by the extended query protocol; a statement controlling the transaction or the session is refused before it is sent (`refusedStatement`), and a change of transaction is found after each statement; either fails the step (`upgrade_failed`, with no SQLSTATE: `UpgradeStepError`). New exports: `UpgradeTx`, `UpgradeContext`, `UpgradeBackend`, `SqlUpgradeStep`, `sqlStep`, `runUpgradeStep`, `guardedTx`, `refusedStatement`, `UpgradeStepError`; `transactionControl` is removed. The backends' test option `formatUpgrade.steps` takes steps as lists of statements (`SqlUpgradeStep`). In local mode an upgrade failure carries a SQLSTATE only when the database refused the step.

### Patch Changes

- ffedb5c: Server mode: dropping an import's staging database, or the database an import replaced, no longer goes ahead on a decision a `server restore` may have overturned. Just before the drop, the tenant directory is read again on the control database connection it was first read on: if that connection broke meanwhile, or the directory names the database again, nothing is dropped (`discard_deferred`), the record is kept and the next opening tries again. A restore during a break of the server's control database connection could otherwise have had the tenant's restored database dropped.
- 7302fc2: On PostgreSQL, a statement of the residue clean-up after a physical deletion (`purgeResidue`) now waits for its locks at most 5 seconds. Before, a `VACUUM FULL` behind another process's read of the same table waited for as long as that read lasted, and every read and write of that tenant in this process waited behind it. A statement that runs out of time leaves the clean-up not done, a new `PurgeOutcome` `{ ok: false, why: "lock_timeout", step }`, to be tried again like a wait that ran out.
- e4e9e08: The residue clean-up runs `pg_switch_wal()`, and checks its grant, on the cell's maintenance database (the one `SAVESLOT_CELL_DATABASE_URL` names): a tenant's database is made from `template0`, which a grant made elsewhere does not reach, so the grant given in the guide never served a tenant and every in-place clean-up was refused. All four grants are now given once for the instance. `saveslot server start` checks them once and logs `residue_cleanup_unavailable` naming any missing, and the not-done line names where to grant `pg_switch_wal()`. `saveslot server restore` refuses a tenant's database put back without UTF8 and the builtin `C.UTF-8` locale with exit code 5 and the `CREATE DATABASE` that makes it as saveslot does, where it threw before.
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

- e4e9e08: The residue clean-up runs `pg_switch_wal()`, and checks its grant, on the cell's maintenance database (the one `SAVESLOT_CELL_DATABASE_URL` names): a tenant's database is made from `template0`, which a grant made elsewhere does not reach, so the grant given in the guide never served a tenant and every in-place clean-up was refused. All four grants are now given once for the instance. `saveslot server start` checks them once and logs `residue_cleanup_unavailable` naming any missing, and the not-done line names where to grant `pg_switch_wal()`. `saveslot server restore` refuses a tenant's database put back without UTF8 and the builtin `C.UTF-8` locale with exit code 5 and the `CREATE DATABASE` that makes it as saveslot does, where it threw before.
- Updated dependencies [76c472b]
- Updated dependencies [5575f1b]
- Updated dependencies [80165e7]
- Updated dependencies [cc5d31d]
- Updated dependencies [63c534b]
  - @fluxvita/saveslot-kernel@0.4.0-rc.1

## 0.4.0-rc.0

### Minor Changes

- 6bd1df2: Server mode: a short break of the control database's connection no longer stops the server at once. The server cuts every tenant connection it has open, so that it writes to no tenant while it holds no lock, and takes no new work (`/health` `starting` with `reason: "control_database_lost"`, `/ready` 503, `/v1` requests `unavailable` (`starting`)); a request that was writing gets a retryable error. It reconnects for 30 seconds at most, each try bounded by the time left, takes the "server is running" lock shared again and compares the server generation with the one it kept, then serves on (`control_database_reconnected`). Not back within 30 seconds, another session holding the lock alone, or the generation changed: it gives up (`control_database_given_up`, with why) and exits 7 as before.
  
  The server generation is a new row of `control_meta` (`server_generation`), added by control format 4 (the step 3 → 4) and raised each time a session gets the lock alone: `server start` when it gets it alone, `server restore`, `server init` when it gets it alone. A version before this one refuses a control database of format 4. `raiseServerGeneration`, `serverGeneration`, `TenantPool.severAll` and an optional `TenantStore.sever` are added.
- e258c51: Writing by `entity_key` no longer reads every entity of the table. Locating the entity that holds a key, and the `existing_keys` and `similar_keys` a receipt lists, now read a new kernel table of storage format 6, `entity_keys`: one row per entity of a state table that declares `entity_key`, with its key as the store holds it and where it was last written, indexed for a lookup by key and for the latest written keys. The answers are the same as before, in content and order: a key field a pending deletion lists still has no value, an entity none of whose key fields can be read is still left out of the keys listed, and an entity with no cell still comes last.
  
  `apply` keeps the table with `row_origins`; a switch recomputes where each entity was last written (and a rebuilt table's keys in the new version's shape); a removed slot's rows go with its tables. The key values are content: the table is listed among the plaintext residue and the tables the residue clean-up rewrites. Opening a store of format 5 builds the table and fills it in the upgrade to format 6, from `row_origins` and the stored key blocks, retired tables included; replay from an empty store gives the same rows.
- 303b0f7: The log's own tables are stored more compactly from storage format 6: `events` and `content` become `log_events` and `log_content`, an event header hash and a block checksum stored as 32 bytes instead of 64 hex characters, so a local home takes less space a row. A hash or checksum that is not 64 lowercase hex characters (only from damage or an old defect) is kept as its text in a column beside, never decoded: export writes the same bytes and `verify` reports the same as before. A tombstone clears both columns with the value.
  
  The upgrade of a format 5 store rewrites the log's tables and, in the same transaction, proves that nothing the log says changed: an event-by-event digest of the old and new tables, the whole `verify` of each with equal results (mismatches the store already had are carried over as they were), and every block a pending deletion lists still unreadable. It takes time in proportion to the log's size. The old tables are dropped in the same step in both modes. When the proof fails, the upgrade fails with `upgrade_failed`, the store stays at format 5, and the error carries what differed and at which event, without an SQLSTATE: `PgliteStoreError.mismatch` and `PostgresStoreError.mismatch` (`{ class, seq }`), the PostgreSQL backend's `upgrade_failed` event and the local service's log with `mismatch` and `seq`. Kernel: `UpgradeStepError` has `mismatch`; `hashText`, `hashParams` and `storedAsBytes` are exported; the backends' test option `formatUpgrade` takes `UpgradeStepSpec` (`upgradeStepOf`).
- 1793a55: The residue clean-up after a physical deletion can now be run and followed. The kernel's `runResidueCleanUp` cleans up the tombstones after the residue progress and moves the progress to the last of them only when the clean-up is done; not done, it is kept with its reason (and, for a wait that ran out, what held it) and tried again after a back-off of one minute, doubling, at most an hour, which `residueStatus` reads. The service's `cleanUpResidue` runs it and logs `residue_cleanup_not_done`. `purgeResidue` takes a `signal`: aborted, the step running finishes and the outcome is `stopped`. Both backends now clear the affected tables' statistics (`pg_clear_attribute_stats`) before `ANALYZE`, so that a table a deletion emptied keeps no old statistics. With a grant missing on PostgreSQL, no clean-up is done in place, and the documentation no longer says a rebuild takes its place.
  
  Two changes to types `@fluxvita/saveslot-store-postgres` exports since 0.3.0, not compatible: `ResidueMode`, when the clean-up cannot be done in place, is now `{ inPlace: false, missing }` instead of `{ rebuild: true, missing }` (the type moved to the kernel's storage port, and store-postgres exports it still); test `mode !== "in_place"` or `mode.inPlace === false`, not `mode.rebuild`. A clean-up asked while another runs on the same store now throws `PurgeRunningError` (code `purge_running`, from the kernel) instead of a plain `Error`; catch it by its class or its code. A clean-up on a store whose `residueMode` is not in place is now refused at its start with `PurgePermissionError`, step `grants`, `missing` listing what is missing, before any table is rewritten.
- 1c95901: The residue clean-up after a physical deletion (`purgeResidue`) no longer reports done while deleted rows may still be in the database's files. On PostgreSQL it waits, before the tables are rewritten and again before `pg_statistic` is, until nothing that can still see the deleted rows is left: a transaction with an ID or a prepared transaction of any database, a snapshot of the same database, or a replication slot of any database, read by transaction ID from `pg_stat_activity`, `pg_prepared_xacts` and `pg_replication_slots`. It no longer reads anything the server says in words, so it works the same whatever language the server reports in, and a rewrite or `ANALYZE` PostgreSQL skips for want of a grant now throws `purge_permission` instead of going unnoticed. `PurgeOutcome`'s `dead_not_removable` is gone; `snapshot_timeout` now names the holders still keeping the wait (`holders`: a session's database and pid, a prepared transaction's database and GID, a slot's name and database, and when it began where the role can read it), and not done may also be `horizon_unreadable`, naming the view that could not be read and its SQLSTATE. PGlite drops its final check, which nothing there could fail.
- 8262c91: The tenant storage format is 6. A store written by 0.1.0 to 0.3.x (format 5) is upgraded in place when this version first opens it: the kernel builds indexes from each table's schema (the time field of an event table, each group of duplicate keys, each reference field, the stretch end of a state table, and the record interval of version tables; a text value indexed by its SHA-256 through the function `saveslot_text_sha256` it creates), and timeless tables get a column `last_ver` for their default order. The wait grows with the data; local mode backs up first. Once upgraded, versions before 0.4.0 refuse the store when they open it, changing nothing: going back means putting back the backup made before the upgrade. Kernel: `STORAGE_FORMAT_VERSION` is 6; `UPGRADE_STEPS` holds the step from 5 to 6; `upgradePath` takes its steps explicitly; `physicalDefinitions` is exported.
- 6c39241: A storage format upgrade step (`UpgradeStep`) is a function given the step's transaction and the backend it runs on, `{ from, run(tx, ctx) }`, instead of a script of statements. Its transaction (`UpgradeTx`) sends one statement a call, by the extended query protocol; a statement controlling the transaction or the session is refused before it is sent (`refusedStatement`), and a change of transaction is found after each statement; either fails the step (`upgrade_failed`, with no SQLSTATE: `UpgradeStepError`). New exports: `UpgradeTx`, `UpgradeContext`, `UpgradeBackend`, `SqlUpgradeStep`, `sqlStep`, `runUpgradeStep`, `guardedTx`, `refusedStatement`, `UpgradeStepError`; `transactionControl` is removed. The backends' test option `formatUpgrade.steps` takes steps as lists of statements (`SqlUpgradeStep`). In local mode an upgrade failure carries a SQLSTATE only when the database refused the step.

### Patch Changes

- ffedb5c: Server mode: dropping an import's staging database, or the database an import replaced, no longer goes ahead on a decision a `server restore` may have overturned. Just before the drop, the tenant directory is read again on the control database connection it was first read on: if that connection broke meanwhile, or the directory names the database again, nothing is dropped (`discard_deferred`), the record is kept and the next opening tries again. A restore during a break of the server's control database connection could otherwise have had the tenant's restored database dropped.
- 7302fc2: On PostgreSQL, a statement of the residue clean-up after a physical deletion (`purgeResidue`) now waits for its locks at most 5 seconds. Before, a `VACUUM FULL` behind another process's read of the same table waited for as long as that read lasted, and every read and write of that tenant in this process waited behind it. A statement that runs out of time leaves the clean-up not done, a new `PurgeOutcome` `{ ok: false, why: "lock_timeout", step }`, to be tried again like a wait that ran out.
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
