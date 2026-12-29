---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-store-postgres": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-daemon": minor
---

In server mode, the queries of `sql` and `lookup` can run as a database role that reads only the business tables and the derived ones (`SAVESLOT_SQL_ROLE`, `saveslot_sql` by default). SaveSlot makes it when its own role has `CREATEROLE`; otherwise make it in advance, as the self-hosting guide says. Without it, everything runs as before. The service log says which (`restricted_sql_role`). The processes of one deployment must have the same setting, and a dump of a user's database now holds grants to the role: make it on a server before you restore there.
