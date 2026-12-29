---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-store-postgres": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-daemon": minor
---

**Before you restore a dump of a user's database on another server, make the role `saveslot_sql` there** (`CREATE ROLE saveslot_sql NOLOGIN`): once this version has opened a database with the role, its dumps hold grants to it, and `pg_restore --exit-on-error` stops at them where the role is missing.

In server mode, the queries of `sql` and `lookup` can run as that role, which reads only the business tables and the derived ones. SaveSlot makes it when its own role has `CREATEROLE` or is a superuser; otherwise make it in advance, as the self-hosting guide says. Without it, everything runs as before, and the service log says which (`restricted_sql_role`). `SAVESLOT_SQL_ROLE` gives it another name; the processes of one deployment must have the same setting.
