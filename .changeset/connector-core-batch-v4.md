---
"@fluxvita/saveslot-connector-core": patch
---

Moving a database from sealed records to records in the clear (layout version 4) is faster. `migrate()` writes the records it opened back 500 to a statement instead of one a statement, so the step no longer takes a round trip to the database for every record. On a local PostgreSQL 18, 200,000 records take 4.7 s instead of 14.0 s; on a database across a network the gain is larger, since the round trips were most of the time. It is still one transaction, done whole or not at all, and what it writes is the same.
