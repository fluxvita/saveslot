---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-store-postgres": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-daemon": minor
---

Server mode: an operator can delete a whole tenant, with `saveslot server tenant delete` (`--tenant`, `--user` or `--subject`; `--preview`, `--grace`, `--yes`, `--database-missing`, `--cancel`, `--status`). A deletion freezes the tenant at once: its sign-ins, connections and tokens are refused as a disabled account, a new tenant is not made for its owner, and nothing of it runs in the background; it can be withdrawn until it is due (`SAVESLOT_TENANT_DELETION_GRACE`, 7 days by default, 0 to 21 days). Once due, each server process's scan carries it out in steps that can be taken up again after a crash: the tenant's credentials, its databases (no `FORCE`), the instance's clean-up step (`CHECKPOINT`, `pg_switch_wal()`; what the database role lacks for it is recorded), then its directory row and its account. A deletion whose freeze the tenant's database no longer records, or whose database is gone, is not carried out but left waiting for the operator (`unconfirmed`). The server log gains `tenant_deleted`, `tenant_deletion_overdue`, `tenant_deletion_unconfirmed`, `tenant_deletion_failed` and `tenant_deletion_scan_failed`. A frozen tenant opened for a revocation carries out nothing on opening; the first use after a withdrawal opens it again (`tenant_reopened` with `why` `withdrawn`). `server user list` shows a deletion's state after the tenant ID.

The control database goes from format 5 to 6, which the servers' upgrade makes with all of them stopped: it gains the tenant directory's deletion columns, the tenant states `deleting`, `purging` and `unconfirmed`, and the tables `deleted_tenants` and `tenant_deletion_keys`. `SAVESLOT_TENANT_DELETION_GRACE` joins the settings every process of a deployment must have the same. Each server process takes two more fixed connections to carry a deletion out: the connection budget is now `SAVESLOT_TENANT_CONNECTIONS` × processes + 9 × processes + imports at the same time × 3.

`server restore` refuses a tenant that was deleted or whose deletion is in progress, and clears a freeze its backup brings back.
