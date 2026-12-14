---
"@fluxvita/saveslot-connector-core": minor
---

Listing a person's sources (`sources`), their subscriptions (`subscriptions`, with how far each is `behind`) and the linked tables' catalog figures (`linked.catalog`) no longer count the source account's records on every call. connector-core keeps each table's counts as its records are written, in the same transaction, and reads a table's earliest and latest event time from the ends of its event-time index. On a local PostgreSQL 18 with 3 million records in one source account (4 million in all), `sources` takes 0.9 ms instead of 1.36 s, `subscriptions` 0.3 ms instead of 0.79 s and the catalog of three tables 0.8 ms instead of 0.85 s; a write of 100 records takes the same time as before. The figures given are the same.

`migrate()` moves the database to layout version 8, which counts the records there are once and indexes a table's changes by table (what a sync reads after its position) in place of by source account; it rewrites no record. It took 8.7 s for the 4 million records above, while writes wait. This is one way: after it, the `migrate()` of a 0.4 build refuses the database, so going back to 0.4 means putting back a backup taken before the upgrade. Stop every process of an earlier build before the upgrade: one left running writes records without changing the counts, and the counts of the tables it wrote to stay wrong.
