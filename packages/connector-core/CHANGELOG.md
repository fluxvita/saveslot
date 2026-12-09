# @fluxvita/saveslot-connector-core

## 0.2.0

### Minor Changes

- 49720ec: A host can now make connector-core forget one source account of a person, and every record kept for it, for example when the person disconnects a data source and the host's policy for that source is to delete what it reported. `forgetSourceAccount(account, sourceAccount)` removes, in one transaction, the source account's connections (the credential of every installation reporting into it answers `401` from then on), its layouts, records and idempotency keys, and the subscriptions that take from it. It returns `{ connections }`: the service connections of those subscriptions, which the host revokes, as with `unsubscribe` and `forgetAccount`. A write into the source account already under way finishes first and is removed with the rest. The service connections are given only once, so a host that must not lose them reads them from `subscriptions` before the call and revokes both lists after it. The call waits for this process's syncs of those subscriptions; once the host has revoked the connections, nothing more is synced. What the subscriptions already synced into slots is the slots' own data and is left as it is. It cannot be undone. A source account of another account, or one already forgotten, is `404 not_found` (`reason: source_account`), and nothing is removed. `disconnect` is unchanged: it stops one connection's credential and keeps the records.

## 0.1.0

### Minor Changes

- b58188f: First release of connector-core, on a version line of its own, apart from the saveslot packages. A host server creates it with `createConnectorCore` over its own database (a `pg` pool or PGlite) and mounts `handle` where connectors reach it: connectors written with the connector SDK report into it as they would into the service, per account and source. The host lists what a person's sources have (`sources`), shows a table's records, read-only and paged (`records`), and reads an event table's records by a range of event time (`records` with `time: { from?, to? }`). It subscribes a slot to the tables and fields the person chooses (`subscribe`): those go into a table of the slot, by source key, and follow every change of the source, a deletion revoking its row. A record the slot refuses is set aside where the host sees it (`skipped`); the others go on. Tables and fields come with the names the connector gave them in people's languages (`labels`), and `displayName` picks the one to show.
  
  Records are kept in the clear, as JSON, each with its event time. Only a subscription's service token is sealed with the host's `key` (AES-256-GCM); a connector's credential is kept as a digest. connector-core does not encrypt records at rest and does not check that anything else does. That is the deployment's job, and it covers the database's storage (for PGlite, the volume its data directory is on) and everything that copies it: replicas, write-ahead log archives and point-in-time recovery storage, backups, `pg_dump` output and other exports. Whoever can read any of them can read the records.
  
  A database made by an earlier build of connector-core from this repository kept records sealed (layout version 3). `migrate()` moves it to layout version 4:
  
  1. Put encryption at rest in place first, as above. From version 4 on, records are written in the clear, to the table and to the write-ahead log. Backups taken before hold sealed records; backups taken after hold them in the clear.
  2. Stop the processes of the earlier build. After the migration, their reads and writes of records fail.
  3. Run `migrate()` with the `key` the records were written with. It opens every record, rewrites it as JSON and fills its event time, in one transaction with the version: all of it or nothing. A record that key does not open stops it with an error naming the table and the record's `seq`, and the database stays at version 3 as it was; run it again with the right key. A database with no sealed record (new, or never written to) moves on with any key. On a large database, allow for one transaction that reads and rewrites every record.
