---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-store-postgres": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

Server mode on a PostgreSQL that does not give out `pg_checkpoint`, `pg_switch_wal()` or `wal_recycle = off`, as managed services often do not: the text of a deletion carried out is now removed from the files of the user's own database (tables, indexes and statistics). Before, nothing was cleaned there. It stays in the server's write-ahead log until the server overwrites it, and the clean-up is still reported as not done, with what is missing and what is left; its log archives, standbys and backups may keep it longer. `pg_maintain` is no longer needed where SaveSlot made the users' databases itself.

For operators: the first time each user's database is opened after the upgrade, the tables that deletions touched are written over once, for the deletions already carried out too. This needs free disk space of about the largest table with its indexes, and that user's requests to a table wait while it is written. One user's tables are written at a time in a process. When the disk is full, the clean-up is tried again 24 hours later (`disk_full` in the service log), or at once after a restart.
