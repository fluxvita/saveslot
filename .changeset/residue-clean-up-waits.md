---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-store-postgres": minor
"@fluxvita/saveslot-store-pglite": patch
---

The residue clean-up after a physical deletion (`purgeResidue`) no longer reports done while deleted rows may still be in the database's files. On PostgreSQL it waits, before the tables are rewritten and again before `pg_statistic` is, until nothing that can still see the deleted rows is left: a transaction with an ID or a prepared transaction of any database, a snapshot of the same database, or a replication slot of any database, read by transaction ID from `pg_stat_activity`, `pg_prepared_xacts` and `pg_replication_slots`. It no longer reads anything the server says in words, so it works the same whatever language the server reports in, and a rewrite or `ANALYZE` PostgreSQL skips for want of a grant now throws `purge_permission` instead of going unnoticed. `PurgeOutcome`'s `dead_not_removable` is gone; `snapshot_timeout` now names the holders still keeping the wait (`holders`: a session's database and pid, a prepared transaction's database and GID, a slot's name and database, and when it began where the role can read it), and not done may also be `horizon_unreadable`, naming the view that could not be read and its SQLSTATE. PGlite drops its final check, which nothing there could fail.
