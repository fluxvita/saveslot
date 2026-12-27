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

For operators, before upgrading: keep disk free on the server for the write-ahead log to grow to `max_wal_size`, and at least 200 MB more, for each server process. The log in ordinary use is not enough to go by: after tables are written over, the next checkpoint takes longer, and what everybody writes meanwhile stays in the log until it is done. The first time each user's database is opened after the upgrade, the tables that deletions touched are written over once, for the deletions already carried out too. That takes the size of the tables again, and up to twice it in the write-ahead log. A log that fills the disk stops the whole server, for every user. So that it does not, at most 64 MB of tables are written over before the server's next checkpoint, and a user whose tables are larger is left as before until you set `SAVESLOT_RESIDUE_REWRITE_LIMIT_MB` (the service log's `rewrite_too_large` names the size and the setting); `0` turns it off. With all grants there, nothing is bounded, as before: keep room for the largest table with its indexes and for the log up to `max_wal_size`.

That user's requests to a table wait while it is written. When the disk is full (`disk_full`) or the connection ends during it (`rewrite_cut_off`), nothing is written over on that server for 24 hours, or until a restart.
