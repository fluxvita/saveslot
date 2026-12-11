---
"@fluxvita/saveslot-daemon": patch
---

`saveslot server restore` on a tenant database put back with another encoding or locale than saveslot gives one (a database made with a plain `createdb`, say) now exits with code 5 and changes nothing, saying what the database has and the `createdb` command that makes one saveslot opens, instead of crashing with a stack trace. The self-hosting guide now says that the grant on `pg_switch_wal()` has to be given in each user's database (a grant in `postgres` or `template1` does not reach them), how to give it, when a cleanup refused for want of it is done again, and how to create a tenant's database before putting a backup back into it.
