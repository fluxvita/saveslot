---
"@fluxvita/saveslot-store-postgres": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot-service": patch
---

The residue clean-up runs `pg_switch_wal()`, and checks its grant, on the cell's maintenance database (the one `SAVESLOT_CELL_DATABASE_URL` names): a tenant's database is made from `template0`, which a grant made elsewhere does not reach, so the grant given in the guide never served a tenant and every in-place clean-up was refused. All four grants are now given once for the instance. `saveslot server start` checks them once and logs `residue_cleanup_unavailable` naming any missing, and the not-done line names where to grant `pg_switch_wal()`. `saveslot server restore` refuses a tenant's database put back without UTF8 and the builtin `C.UTF-8` locale with exit code 5 and the `CREATE DATABASE` that makes it as saveslot does, where it threw before.
