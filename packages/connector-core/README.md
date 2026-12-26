# @fluxvita/saveslot-connector-core

[中文](README.zh-CN.md)

Keeps what connectors report, per account, in a database of its own, and syncs the parts a slot subscribes to into that slot.

A **connector** collects one kind of record from an external system (a phone's health store, a mailbox, a fitness service) and reports it on the user's behalf. Written with the connector SDK ([`@fluxvita/saveslot-connector-ts`](../connector-ts/README.md), or its Android, iOS and Flutter translations), it reaches connector-core exactly as it would reach the service: by a base URL and a credential. connector-core keeps what it reports as a **mirror of the source**, and writes nothing to the service until a **slot subscribes**: then the tables and fields the slot chose go into a table of that slot, by source key, and follow every change of the source.

```mermaid
flowchart LR
  C1[Connector<br/>connector-ts] -->|credential| G
  C2[Connector on a phone<br/>Android / iOS SDK] -->|credential| G
  subgraph H[Host server]
    G[connector-core]
    D[(its own database<br/>PostgreSQL or PGlite)]
    G --- D
  end
  G -->|a connection per subscription<br/>writes by source key| S[(saveslot<br/>slots)]
```

connector-core is a **library, not a service**. A host server creates it, mounts it where connectors reach it, calls it from its own routes for the signed-in user, and calls its catch-up on a timer. It reaches the service over HTTP only, like any other caller, and imports nothing from the kernel. A hosted deployment and a self-hosted one use it the same way.

## Contents

- [Concepts](#concepts)
- [Install](#install)
- [Set it up in a host](#set-it-up-in-a-host)
- [Connect a connector](#connect-a-connector)
- [Disconnect, or forget a source](#disconnect-or-forget-a-source)
- [What a connector reports](#what-a-connector-reports)
- [Adding to a layout](#adding-to-a-layout)
- [Show a source's records](#show-a-sources-records)
- [Names in people's languages](#names-in-peoples-languages)
- [Subscribe a slot](#subscribe-a-slot)
- [How changes reach a slot](#how-changes-reach-a-slot)
- [Serving linked tables](#serving-linked-tables)
- [API](#api)
- [Errors](#errors)
- [Security](#security)
- [Current limits](#current-limits)

## Concepts

| Term | What it is |
|---|---|
| **Account** | Whoever the host says is signed in, by the host's own identifier. connector-core never authenticates people: the host does. |
| **Source** | A kind of source, named by the host: `health-connect`, `gmail`. |
| **Source account** | One per account and source. Every device or authorization of that account for that source reports into it, so records are kept once. |
| **Connection** | One device installation or one vendor authorization reporting into a source account, with its own credential. Connecting the same installation again replaces its credential. |
| **Layout** | What a connector declares with `addSlot` / `addTable`: how its records are laid out in connector-core. It is not a slot of the service. |
| **Record** | One record of the source, kept by its source key, in the clear as JSON, with its event time when its table has one. |
| **Subscription** | A slot of the service taking chosen fields of one source table into a table of its own, with a service connection issued for it. |

## Install

```sh
npm install @fluxvita/saveslot-connector-core
```

It is released on a version line of its own, from 0.1.0, apart from the SaveSlot packages (the service and the command line). Before 1.0 a minor version may change its interface; a patch version does not. Node.js 24.22.1 or later on the 24 line, or 26.12.1 or later.

The database is the host's: a [`pg`](https://node-postgres.com) pool or a [PGlite](https://pglite.dev) instance, passed in through the adapters below. It depends on no other package of SaveSlot: the units, scales and date-time text of the values it serves as linked tables are written by the same source files as the kernel's (`shared/contract-values/` in the repository, built into this package).

## Set it up in a host

```ts
import { PGlite } from "@electric-sql/pglite";
import { createConnectorCore, pgliteDatabase } from "@fluxvita/saveslot-connector-core";

const core = createConnectorCore({
  database: pgliteDatabase(new PGlite("./connector-core")), // or pgPoolDatabase(pool)
  schema: "connector_core",                                   // its tables go in this schema
  key: secretKey,                                             // 32 bytes, from your secret store
  saveslot: { baseUrl: "https://saveslot.example.com/" },     // where subscriptions write
  onSynced: (e) => notifyClients(e.account, e.slot),          // optional
  onSyncError: (subscription, err) => log(err),               // optional
});
await core.migrate();

// Where connectors reach it: any path ending with the service's own path.
app.all("/connector/v1/*", (c) => core.handle(c.req.raw));

// On a timer, from one process at a time: subscriptions a failed sync left behind.
setInterval(() => void core.catchUp(), 60_000);
```

| Option | Required | |
|---|---|---|
| `database` | Yes | A `CoreDatabase`: `pgPoolDatabase(pool)` for PostgreSQL, `pgliteDatabase(db)` for PGlite, or your own (`query` and `transaction`). |
| `key` | Yes | 32 bytes. Seals subscription tokens (AES-256-GCM); records are not sealed (see [Security](#security)). Keep it outside the database; losing it loses what is sealed with it. |
| `saveslot` | Yes | `{ baseUrl, fetch? }`: the service the subscriptions write to; `fetch` for a transport of your own (a unix socket in local development). |
| `schema` | No | The PostgreSQL schema of its tables, `connector_core` by default: lower-case letters, digits and underscores. |
| `now` | No | The clock, for tests. |
| `onSynced` | No | After a subscription took changes into its slot: `{ account, subscription, slot, records, skipped }` (`skipped`: records the slot refused, set aside). |
| `onSyncError` | No | After a sync failed. It is tried again on the next change or catch-up. |
| `linked` | No | What serving linked tables takes from the host: the `key` shared with SaveSlot, `readPolicy`, `connectable`, `holdAfterRevoke`, `catalogCacheMs` ([Serving linked tables](#serving-linked-tables)). |

`migrate()` creates the tables when they are not there and can run at every start, also from several processes at once: they take their turn. A database made by a newer version is refused. It also brings tables an earlier version made up to this one, in one transaction with the version it moves to: done whole or not at all, and run again from where the tables were when it failed. Moving from sealed records to records in the clear (layout version 4) opens every record with `key`, so pass the key the records were sealed with; a record it does not open stops the migration, with an error that says so, and leaves everything as it was. Where there is no record to open (a new database, or one never written to), any key does. That step reads and rewrites every record in one transaction, 500 records a statement: on a large database, give it the time and the room that takes (the table is about twice its size until it is vacuumed, and it writes more than the table's size to the write-ahead log). **Before it runs on a database that has records, encryption at rest must already be in place** for everything the records reach (see [Security](#security)): from that step on they are written in the clear, to the table and to the write-ahead log. Stop the processes of an earlier build before it: while it runs they wait for it, and after it they fail (their writes and reads of records are refused by the new column type, and their `migrate()` refuses the newer version), so nothing sealed is written, but a connector reporting to them meanwhile gets errors. Layout version 5 adds a table of the linked tables the person removed (see [After the person removed a linked table](#after-the-person-removed-a-linked-table)). Layout version 6 gives each layout a version of its own, 1 for a layout made before, for [adding to a layout](#adding-to-a-layout); it rewrites no record. After it, the `migrate()` of an earlier build refuses the newer version. Layout version 7 adds what a sync needs to revoke the right row at the right version (when a record was made, and the service connections the account's subscriptions wrote with, kept after a subscription is gone); it rewrites no record. After it, the `migrate()` of an earlier build refuses the newer version, so going back to an earlier build means putting back a backup taken before it. Stop every process of an earlier build before this step too: unlike layout version 4, nothing in it makes them fail afterwards, so one left running keeps writing records without recording when they were made, syncs deletions without updating what this version tracks, and records no connection for the subscriptions it makes; the records and deletions it handles go back to the earlier behaviour, where a corrected row can be taken away or a remade record's row left behind. Layout version 8 keeps each table's counts as its records are written (the records kept, those the source deleted, and those with an event time), so listing a person's sources, a subscription's `behind` and the linked tables' catalog no longer count records on every call; and it indexes a table's changes by table rather than by source account, which a sync reads. It counts the records there are once and builds that index, while writes wait: on a large database give it the time (about 9 seconds for 4 million records on a local PostgreSQL 18). After it, the `migrate()` of an earlier build refuses the newer version, so going back to an earlier build means putting back a backup taken before it. Stop every process of an earlier build before this step too: one left running writes records without changing the counts, and the counts of the tables it wrote to stay wrong.

## Connect a connector

The host calls this for its signed-in user, and hands the credential to the connector:

```ts
const { connection, token } = await core.connect({
  account,                  // who is signed in, by the host's identifier
  source: "health-connect", // one source account per account and source
  installation,             // a device installation or a vendor authorization
  label: "Pixel 9a",        // shown to the person
});
```

The connector builds its SDK with connector-core's address and that credential, and works as usual:

```ts
const sdk = ConnectorClient.builder()
  .setManifest(manifest)
  .setBaseUrl("https://host.example.com/connector/") // where the host mounted handle
  .setCredential(token)
  .setProvider(new HealthProvider())
  .build();
await sdk.init();
await sdk.write(records);
await sdk.revoke(deletedRecords);
```

The credential stops working when the host calls `disconnect`, or connects the same installation again. Either way every call answers **`401 unauthenticated`**, whatever the reason, and the SDK does not retry it: the host signs the person in again and connects again for a new credential. A phone that syncs in the background stops and tells the person the next time the app is open.

## Disconnect, or forget a source

Ending a connection and removing what a source reported are two calls; the host chooses by its own data policy, per source:

```ts
// Stops one connection: its credential answers 401. The source account, its records and its
// subscriptions stay: connecting again goes on from them.
await core.disconnect(account, connection.id);

// Removes the source account and everything kept for it, in one transaction.
// 1. Its subscriptions' service connections, kept by the host first: they are given only once.
const kept = (await core.subscriptions(account))
  .filter((s) => s.sourceAccount === connection.sourceAccount && s.connection !== null)
  .map((s) => s.connection as string);
await saveForRevocation(kept);
// 2. Forget.
const { connections } = await core.forgetSourceAccount(account, connection.sourceAccount);
// 3. Revoke them all, those kept first and those returned.
for (const id of new Set([...kept, ...connections])) await revokeServiceConnection(id); // the host's own call to the service
```

`forgetSourceAccount` removes the source account's connections (every installation's credential answers 401 from then on), its layouts, records and idempotency keys, and the subscriptions that take from it, with the records they set aside. It gives the service connections of those subscriptions, which the host must revoke, as with `unsubscribe`. A write into the source account under way finishes first and is removed with the rest.

- **Revoke in this order.** The connections are returned once: a call made again is `404`, and the source account's subscriptions are gone, so a host that crashed, or whose revocation failed, after the call would have nothing left to name them by, and they would stay valid on the service. Read them from `subscriptions` first and keep them, then forget, then revoke both lists together, as in the example. A subscription made by an earlier build has no connection recorded (`connection: null`): it is removed with its token, and there is nothing for the host to revoke for it.
- The data already synced into a slot is not affected: it is the slot's own data now, which the person manages in the slot. Do not tell people the slot's copy was deleted when a source was forgotten.
- **When syncing stops.** The call waits for this process's syncs of those subscriptions, so none of its batches lands after it returns. A sync under way in another process holds no lock while it calls the service: a batch it has already read can still land until the host has revoked the returned connections. Once they are revoked, nothing more is synced.
- It cannot be undone: what connector-core kept for the source is gone.
- Only the account's own source accounts: another account's is `404 not_found` (`reason: source_account`), and nothing is removed.
- Called again for a source account already removed, it is `404 not_found` (`reason: source_account`).
- Calls on the same source account at the same time: a `subscribe` fails with the database's foreign key error, after the target table was made (revoke the service connection issued for it); a `connect` fails the same way; a connector's write authenticated just before gets `404 unknown_table`. None of them leaves anything behind.
- Connecting the same source again makes a new source account, with nothing in it.

## What a connector reports

connector-core answers the operations the connector SDK calls, in the service's shapes:

| Operation | What connector-core does |
|---|---|
| `GET /v1/slots/{slot}` | The layout the connector declared, or `404 not_found` before it declared one. |
| `GET /v1/slots/{slot}/tables?tables=…` | The declared tables, their fields and source keys. |
| `GET /v1/slots/{slot}/schema` | The layout as a schema document, its version as `base_version`, to add to (see [Adding to a layout](#adding-to-a-layout)). |
| `POST /v1/drafts` | Creates the layout: every table needs a source key (`externalKey`); records are kept by the ID the source gives them. Its `timezone` must be `UTC` or a zone name such as `Asia/Shanghai` that the runtime knows, as the service requires (`422 validation_failed`, `timezone_unknown`). On a layout made (`base_version` its version), adds tables and optional fields, and nothing else: see [Adding to a layout](#adding-to-a-layout). |
| `POST /v1/writes` | Writes by source key: `update` keeps the record (fields not sent keep their value), `revoke` marks it deleted at the source and drops its data. |

- A record sent again as it is kept writes nothing (`unchanged`); a changed one is `updated`; a revoked one written again comes back, as a new record.
- Values are checked as the service checks them: each against its field's type (`type_mismatch`, `malformed`, `out_of_range`, `enum_value`, `unit_missing`), and a new record must give every required field, which no write can clear (`required_missing`). One that does not fit refuses the whole write, `422 validation_failed` with every one in `details[]`, as the service would. Left to the service: a quantity's unit and range (judged in the field's unit), a field's `min` / `max`. A JSON number is judged by its text, not through a double.
- Each change moves a sequence number on, in the same transaction as the record: subscriptions go on from it. Writes to one source account are taken one at a time, held until they commit, so its records commit in sequence order and a sync never passes over one still committing.
- A record deleted at the source keeps only its source key, for the subscriptions to revoke its row by; its data is dropped.
- An idempotency key makes a write sent again within 24 hours replay its first receipt; the same key with another request is `400 invalid_argument` (`idempotency_key_reuse`), which the SDK reports as `key_reused`.
- At most 500 ops in a write; the host decides the body limit (2 MiB is enough for a hundred records with readings).

## Adding to a layout

A connector that starts reading one more kind of record, or one more value of a kind, declares a new table, or a new optional field of a table: the accounts it connected before keep syncing once their layout has it. The connector SDK does this in `init` ([`connector-ts`](../connector-ts/README.md#init)); in the service's terms:

1. It reads the layout as a schema document, `GET /v1/slots/{slot}/schema`: `{ level: "schema", slot, sv, document }`, the document with `base_version` its version.
2. It sends back a draft on that version, `POST /v1/drafts` with the document's `base_version`, listing the tables it adds or changes, each whole. A table it does not list stays as it is.

What such a draft takes, and what it does not:

| Change | |
|---|---|
| A new table | Taken (`add_table`). Checked as when a layout is made: a source key of its own fields. |
| A new optional field of a table the layout has | Taken (`add_optional_field`): the table listed as the layout has it, every field of it unchanged, with the new field. Records kept before read it as absent; nothing kept is rewritten. |
| A new required field | `501 not_in_this_version` |
| A field or table left out, dropped (`drop_fields`, `drop_tables` other than empty) or renamed | `501 not_in_this_version` |
| A field's type, unit, bounds, required or not, description or labels; a table's source key, time, description or labels; the slot's name or time zone | `501 not_in_this_version` |

- The whole draft is taken or none of it: one refused change leaves the layout as it was.
- Each draft taken moves the layout's version (`sv`) on by one, and answers `outcome: "applied"` with the new `sv` and its `changes`; connector-core never waits for anyone's confirmation. A draft that adds nothing is `400 invalid_argument` (`no_change`).
- A draft on another version than the layout's is `409 draft_outdated` (`current_sv`): read the layout again and draft on that. Two connections adding at once (two devices updated together) take their turn: one is taken, the other is outdated, and finds on reading again that there is nothing left to add. Drafts take the source account's lock writes take, so a write sees the layout before a draft or after it, never in between.
- Subscriptions do not change: they name the fields they take, so a new field reaches a slot only through a subscription that takes it (a new one: a subscription's fields are not changed).
- Each version's changes and a digest of the layout's tables as they are at it are kept in the table `layout_changes`, for the host to look at; a linked table made on an earlier version is read by them as it was (see [Serving linked tables](#serving-linked-tables)).

## Show a source's records

A host can show the person what a source reported, read-only: one table of a source account at a time, in pages.

```ts
const page = await core.records(account, sources[0].id, {
  slot: "health_connect",
  table: "weight",
  limit: 50,        // 50 when left out, at most 200
  cursor: undefined, // the `next` of the page before
  time: undefined,  // a range of event time: { from?, to? }, below
});
// { records: [{ key: { record_id: "w1" }, fields: { record_id: "w1", start_at: "…", kg: 61.2 },
//               deleted: false, updatedAt: "2026-12-01T08:00:00.000Z", seq: 17 }],
//   table: { name: "weight", fields: [...], labels: { en: "Weight", "zh-CN": "体重" }, ... },
//   next: "eyJzIjoi…" }   // null on the last page
```

- Only the account's own source accounts: another account's is `404 not_found` (`reason: source_account`), as if it were not there. A slot or table the layout does not have is `404 not_found` (`reason: source_table`); the slot and the table are found whatever their case.
- `fields` are the values the connector wrote, the source key's included, by name: they are kept as JSON objects are in the database, whose keys do not keep the order they were written in. `table` is the table as the connector declared it, for naming the columns (see [Names in people's languages](#names-in-peoples-languages)) and reading the fields' types. A JSON number a double does not hold exactly (`9007199254740993`, `1234567890.123456789`) is given as a string of its digits.
- Records the source deleted are included, with `deleted: true` and their source key as their only fields (their data is dropped when the source deletes them), so the page can show them as deleted.
- Records come in the order of their source key (by its bytes). The cursor is opaque and belongs to the table it was given for, of that source account; another one is `400 invalid_argument` (`reason: cursor`). Paging visits every record once, also when records change between pages: a record keeps its place, a changed one shows its new values when its page is read.
- `limit` out of 1–200 is `400 invalid_argument` (`reason: limit`).
- Nothing here changes a record: the records are the source's, only its connector changes them.

### By a range of event time

An event table (`time: { type: "event", field }`) keeps each record's **event time** beside it, from its time field when it is written, and `records` reads a range of it from an index:

```ts
const night = await core.records(account, sources[0].id, {
  slot: "health_connect",
  table: "sleep",
  time: { from: "2026-12-01T00:00:00+08:00", to: new Date("2026-12-02T00:00:00+08:00") },
});
```

- `from` is included and `to` is not; either can be left out, for a range open on that side (`time: {}` is every record with an event time). Each is an instant to the millisecond: a `Date`, or RFC 3339 text with its offset (`Z` or `±hh:mm`), digits past the millisecond only if they are zeros. Text without an offset, a date alone, a date or time that is not one (`2026-02-30`, `24:00`), more precision than a millisecond, a key of `time` other than `from` and `to`, `from` after `to`, or a table that is not an event table is `400 invalid_argument` (`reason: time`).
- The event time is an instant, worked out from the time field's value:

  | Time field | Event time |
  |---|---|
  | `zoned_datetime` with an offset (`2026-11-30T23:00:00+08:00[Asia/Shanghai]`) | That instant; the zone name does not change it. |
  | `zoned_datetime` without an offset (`2026-11-30T23:00:00[Asia/Shanghai]`, `2026-11-30T23:00:00`) | That local time in the zone it names, or in the layout's `timezone` when it names none. |
  | `date` (`2026-12-01`) | The start of that day in the layout's `timezone`, as the service counts an event's day in the slot's time zone. |

  A local time the zone skips (clocks set forward) is read with the offset before the change, so `02:30` on a day New York skips 02:00–03:00 is `03:30` local; a local time the zone has twice (clocks set back) is the earlier of the two. A record whose time field has no value, a time field of another type, and a zone the runtime does not know give no event time. A new layout's time zone is checked (above); a layout an earlier build made with a zone the runtime does not know keeps it, and its dates and local times have no event time.
- Only records with an event time are in such a page: records the source deleted (their data, event time included, is dropped) and records without one are left out. Read without `time`, the table's records are all there, as before.
- The pages come in order of event time, records of the same event time by source key. Their cursor belongs to that order: a cursor of a page read with `time` goes on only with `time`, and one read without it only without it; the other is `400 invalid_argument` (`reason: cursor`). The range may change between pages; the cursor goes on from the last record given. Unlike the key order, this order does not promise every record once when records change between pages: a record whose event time moves to before the cursor is not given, and one that moves to after it may be given twice.

`sources(account)` gives each table's counts, for a list of "table and how many":

```ts
// layouts: [{ slot: "health_connect", tables: [...], counts: { weight: { records: 102, deleted: 3 } } }]
```

`records` counts what is kept; `deleted` what the source deleted, which `records(…)` lists too.

## Names in people's languages

A connector may say what its tables and fields are called in people's languages: `labels` on a table or a field of its layout, by BCP 47 language tag (`{ en: "Weight", "zh-CN": "体重" }`; the connector SDK's `labels`, and its `commonFields` for fields many sources share). connector-core keeps them with the layout, and gives them in `sources()` (each table and field) and with a page of `records()` (`table`). A draft whose labels are not names by language tag, each 1–200 characters, is `400 invalid_argument` (`reason: malformed`, `param` naming them).

`displayName(item, language)` picks the name to show for a table or a field: the label of that language, then of a shorter form of the tag (`zh-Hant-TW`, `zh-Hant`, `zh`); then, for a tag with a script or a region, the tag without its script (`zh-Hans-CN` as `zh-CN`), the script a region writes (`zh-HK` as `zh-Hant`), the region a script alone stands for (`zh-Hans` as `zh-CN`, `zh-Hant` as `zh-TW`), and any label of the same language in the same script; then the `en` one, then the description, then the name. Tags are matched whatever their case, so a host can pass the tag the device gives (`zh-Hans-CN` on iOS and Android). A connector that gave no labels still gets a name: its description, else the field's name.

```ts
import { displayName } from "@fluxvita/saveslot-connector-core";

const columns = page.table.fields.map((f) => ({ field: f.name, title: displayName(f, "zh-CN") }));
// [{ field: "kg", title: "体重" }, { field: "start_at", title: "开始时间" }, ...]
```

A slot's schema has no labels, and the service refuses the key: the target table a subscription creates leaves them out (its descriptions are the ones `subscribe`'s own `labels` give, see below). Units are not labelled: they come from the unit vocabulary, which a host can name once for every source.

## Subscribe a slot

The host lists what an account's sources have, so the person can choose:

```ts
const sources = await core.sources(account);
// [{ id, source: "health-connect", records: 102,
//    layouts: [{ slot: "health_connect", tables: [{ name: "weight", fields: [...], external_key: ["record_id"] }],
//                counts: { weight: { records: 102, deleted: 3 } } }] }]
```

Then it issues a connection of the service **in the person's own session**, for this subscription only (that slot; `saveslot.read`, `saveslot.write`, and `saveslot.schema` to create the table), and subscribes:

```ts
const subscription = await core.subscribe({
  account,
  sourceAccount: sources[0].id,
  sourceSlot: "health_connect",
  sourceTable: "weight",
  fields: ["start_at", "kg"],   // the source key always comes along; at least one other field
  targetSlot: "fitness_log",
  targetTable: "weight",        // the source table's name when left out
  connection: { token, id },    // the service connection and its id (required): the host revokes it by that id
  labels: { table: "Weight", fields: { kg: "Weight (kg)" } }, // optional: names in the person's language
});
```

`subscribe` creates the target table in the slot, with:

- the chosen fields, as the connector declared them, without their `labels`;
- the source key, and an `origin` field naming the source account;
- `origin` and the source key as the table's source key, so two sources never collide;
- the event time when the source table's time field is chosen, no time otherwise;
- the table's and fields' descriptions from `labels` where given, the connector's own otherwise.

A table of that name already there is used when it has the same source key, refused otherwise (`409`). Then it fills the table with what the source has (the backfill).

`unsubscribe(account, id)` stops it and returns the service connection, which the host must revoke: its token is no longer kept, so nothing else can. A host that would rather revoke first reads it from `subscriptions` before. Rows already synced stay in the slot.

## How changes reach a slot

```mermaid
sequenceDiagram
  participant C as Connector
  participant G as connector-core
  participant S as saveslot
  C->>G: write / revoke
  G->>G: keep the record, sequence +1 (one transaction)
  G-->>C: receipt
  G->>S: for each subscription: changes after its position, by source key
  S-->>G: row IDs and versions
  G->>G: keep the row map, move the position on
```

- **New and changed records** are written by source key. The service's rules apply: a field the user or an agent changed since is kept; both sides changed is a conflict for the user; a row the user revoked is not written back; equal values on the table's duplicate keys flag a suspected duplicate.
- **A record deleted at the source** revokes its row at the version the last sync wrote, never the current one. A row nobody changed is taken away; a row the user changed since is not: the revoke waits for the user, and the current value stays. A sync that wrote the row after the user changed it answers with a version that already has the change in it, and so does a subscription made again into the same table, from its first write. So connector-core reads the row's history before revoking it: if anyone but a sync (this subscription, or an earlier one of the account's) changed it, the revoke is at the version just before the first such change, and waits for the user too. A row someone else made (its oldest history entry is not a sync's, for example a row the user wrote in the slot that a sync later took over by source key) is not revoked: there is no version before it to revoke at, and revoking at its first one would take away the user's row without them. That record is set aside (`code: made_by_other`) and the row stays, for the user to remove if they want; it stays in `skipped(account, id)` and is not tried again, and a source that makes the same key again is set aside the same way. A sync's own writes are told from others' by the connections the account's subscriptions recorded (`sync_connections`): were the one that made a row ever missing there, the row would read as someone else's and be kept and set aside the same way, the side that takes nothing from the user. A subscription made by an earlier build, with no connection recorded, revokes at the version the last sync wrote. When the service will not give a row's history because of the row (`not_found` or `invalid_argument` naming the row), that record is set aside with the service's reason, not revoked at the version the last sync wrote, and the rest of the batch goes on. It stays in `skipped(account, id)` and is not tried again: for `not_found` there is no row left to revoke. A source that makes the same key again makes a new record, and it is not written into the slot either: the row the sync holds still stands for the deleted record, so its history is read again, refused again, and the new record is set aside the same way. That is what a revoke that succeeded gives too: the service does not write a revoked row back. Any other refusal of the read (naming the table, the slot or the request), a service that cannot be reached, or a refused connection stops the sync as for any write, so that one wrong request does not set every deletion aside.
- **A record the slot refuses** (a value outside the target field's bounds, a key the service will not give) is set aside with the service's reason, and the others go on: a write succeeds or fails as a whole, so it would otherwise hold back every later change of the table. When the service names the op, that record is left out and the rest sent again; when it does not, the batch is sent one record at a time. `subscriptions` counts them (`skipped`) and `skipped(account, id)` lists them; a record set aside is sent again when the source changes it.
- **A sync that fails** for another reason (the service unreachable, the connection refused, the target table gone) keeps its position and records the error. It is tried again on the next change, and by `catchUp`.
- **A write the service takes without naming its row** (a batch sent again after its reply was lost is answered from its first receipt, which names no row for a record that changed nothing) is sent again on its own, under a key of its own, to learn the row a later deletion revokes. One still without a row is set aside (`code: no_row`).
- A batch sent again carries the same idempotency key, made from where the batch starts and the request's content, so a sync interrupted halfway never writes twice, and a batch whose content changed since (a record changed, the slot's schema moved on) goes under a new key rather than being refused as a reused one. Two processes syncing the same subscription do not undo each other: the position only moves on from where a run started.
- **Revoking is not deleting**: a revoked row no longer shows, but its content stays in the slot's history. Do not tell people their data was deleted when a source was disconnected.

## Serving linked tables

A slot can show a channel's table as a **linked table**: its definition is in the slot, its rows stay in connector-core and are read when the slot is read (the decision record `docs/zh-CN/process/decisions/linked-tables.md`, in Chinese). connector-core is the **provider** that answers for them, through `core.linked`: `core.linked.handle` answers SaveSlot's calls of the provider interface over HTTP, and the functions behind it can be called directly too.

```ts
const core = createConnectorCore({
  // …
  linked: {                                         // all optional
    key: serviceKey,                                // shared with saveslot; without it every call is 401
    readPolicy: ({ caller, source, table }) => ({   // what a connection may read
      withhold: termsForbidAi(source) ? [{ reason: "the source's terms keep this from AI" }] : [],
    }),
    connectable: (account) => listConnectable(account), // channels the account can still connect
    holdAfterRevoke: 24 * 3600_000,                  // after the person removed a linked table
    catalogCacheMs: 30_000,                          // how long catalog figures may be reused
  },
});

// Where saveslot reaches the provider: handle takes the call's name from the last segment of the
// path, so mount it under a prefix of its own (`/linked/resolve`, also `/linked/x/resolve`).
app.all("/linked/*", (c) => core.linked.handle(c.req.raw));
// saveslot's server configuration: the provider's address https://host.example/linked/ and the same key.
```

### Over HTTP

`handle` speaks the provider interface, version 1, as SaveSlot's specification writes it (02-architecture, the provider of linked tables): `GET capabilities`, and `POST` of `resolve`, `read`, `catalog`, `channels` and `channel_tables`, JSON both ways.

- **The key.** Every call carries `Authorization: Bearer <key>`; without it, with another, or with no `key` given to connector-core, the answer is `401` before anything else. The tenant and the caller in a request are taken as SaveSlot says them, which the key is what makes safe; the tenant is the host's account.
- A call it does not know is `404`; a call by the wrong method `405`; a body that is not of its call's shape `400` (`invalid_argument`, `param` naming the member).
- `resolve` (with the `slot` the table is being added to, when SaveSlot gives it) answers `resolved` with the resolution below, `not_found`, or `refused` with the reason. `read` answers `rows` (with `truncated` and `filtered` when there are), `structure_unavailable` with the current version, or `target_not_found` (also for a target that no longer resolves). `catalog` answers an entry per target asked, `unavailable` for one it does not have. `channels` lists the connected channels (`channel` is the source account's ID; `failing` when none of its connections is connected) and the host's `connectable` ones, but for a source the account has already connected. `channel_tables` lists each table of the channel that can be linked, with its `target` and resolution, enough to add the whole channel to a slot at once; `not_found` for a channel that is not the tenant's.
- A connection limited to some slots gets no channels and `not_found` for a channel's tables: SaveSlot refuses it before it asks.
- The provider's text (a reason, a channel's name, a description) is at most 512 code points. A read's `filtered` gives each part held back with its range, the fields held back (`fields`, when not whole rows) and its reason; `truncated` says when the rows were cut by the rows or the bytes asked for.

### Targets

A **target** points at one table of one source account (a channel), with some of its fields if it chooses: `cc1:<source account>/<layout slot>/<table>`, or `…?fields=bpm,app`. To SaveSlot it is opaque; `parseTarget` and `formatTarget` read and make it. The slot and table are found whatever their case. A target of another account's source account is not found, exactly as one that does not exist; a field named twice, or text around it, is not a target. The time field of an event table always comes along with the fields chosen.

### The caller

The functions take who asks as `{ principal, kind: "user" | "connection", slots? }`, `slots` being a connection's slot scope (`"all"` or a list; every slot when left out). Over HTTP SaveSlot says only whether a connection sees every slot (`all_slots`).

### Resolving a target

```ts
const r = await core.linked.resolve({ account, target, submitter, slot: "fitness" });
// { ok: true, table: { target, channel: { sourceAccount, source, slot, table }, description,
//   fields: [{ name, type, description, unit?, scale?, values? }], time: { type: "event", field } | { type: "none" },
//   structureVersion: "s1-…", defaultWindowHours: 50 } }
// or { ok: false, code: "link_target_not_found" | "link_refused", reason }
```

- `link_target_not_found`: not a target, no such table or field, or not this account's.
- `link_refused`, with a reason in English: a state table (only event tables and tables with no time can be linked), an event table whose time field is not a `date` or a `zoned_datetime`, a field of a type a linked table cannot have (a reference), or the hold after a removal (below).
- **Fields** are as a schema document writes them: a description always (the field's name when the connector gave none), an enum's values, a quantity's unit (the one the connector declared; a quantity field without one, or with one not in SaveSlot's unit vocabulary `units@1`, is refused: SaveSlot compiles none other), and a decimal's or a quantity's `scale` always. The scale is the one the connector declared (`scale`, or `precision.scale`); when it declared none, a quantity in a currency takes the currency's minor unit by ISO 4217 (CNY and USD 2, JPY 0), any other quantity and a decimal 6, as SaveSlot defaults them (`defaultScale` of the shared source).
- **`structureVersion`** is a digest of the time type and the fields' names, types, units, scales and values, as the target sees them: two targets choosing the same fields have the same one.
- **`defaultWindowHours`**, the window a read with no range of its own should take, comes from the table's density: the records whose event time is in the last 7 days, over the days they cover (from the earliest of them to now, a day at least), give a rate a day; the window is the whole hours that take 3,000 rows at that rate (`WINDOW_ROW_BUDGET`, half of the 5,000 a reference may take), kept from 1 hour to 30 days (720 hours). A reading a minute is 50 hours; one a night, 720; one a second, 1 hour. It is null for a table with no time or with no recent record, and SaveSlot's default applies. `defaultWindowHours(recent, earliest, now)` is the rule on its own.

### Reading rows

```ts
const rows = await core.linked.read({
  account, target, caller,
  structureVersion,                                  // the one it was added with
  time: { from: "2026-11-30T00:00:00+08:00", to: "2026-12-01T00:00:00+08:00" },
  fields: ["measured_at", "bpm"],                     // the target's when left out
  limit: 5_000,                                       // 1 to 50,000 (MAX_READ_ROWS)
  maxBytes: 8 << 20,                                  // optional
});
// { ok: true, rows: [{ measured_at: "2026-11-30T23:00:00+08:00[Asia/Shanghai]", bpm: "61" }],
//   exceeded: false, limitedBy: null, total: 1, withheld: [] }
// or { ok: false, code: "structure_changed", current } | { ok: false, code: "link_target_not_found", reason }
```

- Values are in the contract's encoding, as a read of any other table gives them: an integer or a decimal as decimal text (an exponent written out, a decimal within its scale, rounded half up), a date-time with its offset (one reported without takes it from the zone it names, or from the layout's time zone, which it then names). A value that does not fit its field is null.
- **A quantity comes in the unit its field declares.** A record reported in another unit of the same dimension of the unit vocabulary (`g` into a `kg` field) is converted, exactly, and rounded to the field's scale (`convertValue` of the shared source, as the kernel converts). A record in a unit that does not convert to the field's (another dimension, a currency or temperature for another, a unit the vocabulary does not have) comes as null: the unit is the field's, as resolved, not the record's, so that the structure version does not move with what a record says.
- Rows of an event table come by event time, from the index of event time; rows of a table with no time, by source key, and a range is ignored for one. Records the source deleted are never given.
- More rows than `limit`, or more bytes than `maxBytes` (the rows as JSON): the rows that fit come, `exceeded: true`, `limitedBy` says which bound, and `total` how many matched.
- A field the table does not have comes back null, as SaveSlot asks for the fields its definition has.
- **A table that grew is read as the link was made.** A layout only gains tables and optional fields ([Adding to a layout](#adding-to-a-layout)), so each earlier structure of a table is still there to give: the table at an earlier layout version is the table now without the fields added after it. A read with the structure version of an earlier version of the table (the whole table as it was, or the fields a target chose) gives that version's fields, and the link goes on reading after a draft added a field; `tables()` marks it `newer`, and resolving the target again (a refresh) takes the new fields. A structure version that is none of the table's versions is answered `structure_changed` with the current one.
- **A field a linked table cannot have, added to a table.** A link made before goes on reading its version, and `catalog` gives that version's figures. Resolving the whole table again is refused (`link_refused`), as for a table that had such a field from the start, and `tables()` lists it as not linkable, with `current: null` for the links made before; a target choosing fields without it still resolves.
- **Filtered for the caller.** For a connection the host's `readPolicy` is asked, with the caller, the source, the source account, the table and the fields; it answers `{ withhold: [{ fields?, from?, to?, reason }] }`: fields (whole rows when left out) in a range of event time (all of it when left out). Whole rows held back are not given; fields held back come as null. Each part that meets the read's range is listed in `withheld` (its fields, its range within the read's, its reason), never its values; a part outside the range is not mentioned, so that it does not tell whether there was anything there. On a table with no time, a part held back for a range is held back whole. A user's own session reads everything, and the policy is not asked. Without a policy, everyone reads everything.

### Channels and their tables

```ts
await core.linked.channels(account, caller);
// { connected: [{ sourceAccount, source, lastSyncAt, error: null | "disconnected", connections, tables: ["heart_rate"] }],
//   connectable: [...] }   // what the host's `connectable` gives, as it is; [] without it
await core.linked.tables(account, sourceAccount, caller, registered?);
// { channel, tables: [{ slot, name, table, description, fields, linkable: true, time, target, structureVersion, defaultWindowHours }
//                    | { …, linkable: false, time, reason }],
//   registered: [{ target, structureVersion, current, newer }] }
```

- A table is named in the channel by its own name, or `<layout slot>.<table>` when another slot of the layout has a table of that name; `tables` of a connected channel lists those that can be linked.
- `lastSyncAt` is the last time any of the channel's connections reported; `error` is `disconnected` when none of them is connected.
- `registered`: the linked tables a slot has (`{ target, structureVersion }`); those of this channel come back with the structure version their table has now (`null` when it has no such table any more) and `newer` when it is not the one they were added with.
- A connection limited to some slots sees no channel: `403 insufficient_scope` (`required_scope: all_slots`). Another account's source account is `404 not_found`.

### Catalog figures

`core.linked.catalog(account, targets, caller)` gives, for several targets at once and in their order, `{ target, ok: true, rows, earliest, latest }` (the rows a read by `caller` can give, the earliest and latest event time) or `{ target, ok: false, code: "link_target_not_found" }`. It reads them in one statement, and answers from what it read for `catalogCacheMs` (30 seconds by default; `0` turns it off): they are hints, not data. For a connection, `readPolicy` is asked as for a read: rows it holds back are left out of the count and the times (a table held back whole gives 0 rows and no times), so that the figures tell nothing a read would not; fields held back leave them as they are, those rows being read. The policy is asked every time, the cache holding only the whole table's figures.

### After the person removed a linked table

The host tells: `core.linked.revoked({ account, slot, target })`. For `holdAfterRevoke` (24 hours by default; `0` turns it off), a connection resolving the same table for that slot is refused (`link_refused`); the person themselves is not. The same table with other fields chosen is the same table. SaveSlot gives the slot the table is being added to (`slot` on `resolve`); a `resolve` that does not give one is held by a removal from any slot. A target of no table of the account's is not recorded (`recorded: false`). It is kept in the database (layout version 5), so that it holds across restarts and for every process, and it goes with its source account.

### Capabilities

`core.linked.capabilities()` lists what this build serves: `{ interfaceVersions: [1], calls: ["resolve", "read", "catalog", "channels", "channel_tables"], targetFormat: "cc1", limits: { maxReadRows } }`; `GET capabilities` answers the first two.

## API

### `createConnectorCore(options): ConnectorCore`

| Method | |
|---|---|
| `migrate()` | Creates the tables when they are not there. |
| `handle(request)` | Answers a connector (a Fetch `Request`, a `Response` back). |
| `connect({ account, source, installation, label })` | `{ connection, token }`. |
| `connections(account)` | The account's connections, newest first: `id`, `sourceAccount`, `source`, `installation`, `label`, `status`, `createdAt`, `lastReportAt`. |
| `disconnect(account, id)` | Stops a connection; `404` when it is not the account's. What it reported stays. |
| `sources(account)` | Source accounts, their record counts, layouts, tables and fields, and each table's `counts` (`records` kept, `deleted`). |
| `records(account, sourceAccount, { slot, table, cursor?, limit?, time? })` | One table's records, read-only, in pages: `{ records: [{ key, fields, deleted, updatedAt, seq }], table, next }`. Deleted records included and marked; ordered by source key; `limit` 50 by default, at most 200. With `time: { from?, to? }`, only the records of an event table whose event time is in that range, ordered by event time ([By a range of event time](#by-a-range-of-event-time)). |
| `subscribe(request)` | Creates the target table, fills it; the subscription. |
| `subscriptions(account, slot?)` | Each subscription: what it takes, where, `lastSyncAt`, `lastError`, `behind` (changes not synced yet), `skipped` (records the slot refused), and `connection` (the service connection it writes with, so the host can keep it out of the person's own agents and keys). |
| `skipped(account, id)` | The records a subscription's slot refused: `recordKey`, the service's `code` and `message`, `at`. |
| `unsubscribe(account, id)` | `{ connection }`: the service connection to revoke. |
| `catchUp()` | Syncs every subscription that is behind; clears expired idempotency keys. |
| `idle()` | Waits for the syncs under way (tests, shutdown). |
| `forgetAccount(account)` | Deletes everything kept for the account: connections, records, subscriptions. `{ connections }`: the service connections of its subscriptions, to revoke. |
| `forgetSourceAccount(account, sourceAccount)` | Deletes one source account of the account and everything kept for it: connections, layouts, records, the subscriptions that take from it. `{ connections }`: those subscriptions' service connections, to revoke. `404` when it is not the account's or is already deleted ([Disconnect, or forget a source](#disconnect-or-forget-a-source)). |
| `linked` | Serves a slot's linked tables: `handle` (the provider interface over HTTP), `resolve`, `read`, `channels`, `tables`, `catalog`, `revoked`, `capabilities` ([Serving linked tables](#serving-linked-tables)). |

### Helpers

| Function | |
|---|---|
| `displayName(item, language)` | The name to show for a table or a field (`{ name, description?, labels? }`) in a BCP 47 language: see [Names in people's languages](#names-in-peoples-languages). |

### Database adapters

| Function | |
|---|---|
| `pgPoolDatabase(pool)` | A `pg` pool. Transactions take a client from the pool. |
| `pgliteDatabase(db)` | A PGlite instance. |

## Errors

Gateway calls answer the service's error body, `{ "error": { "code", "message", … } }`, so the SDKs read them as they read the service's:

| Status | `code` | When |
|---|---|---|
| 401 | `unauthenticated` | The credential is missing, unknown, replaced or disconnected |
| 404 | `not_found` | No such operation (`reason: route`), or the layout is not made yet (`reason: slot`) |
| 404 | `unknown_table` | A write names a table the connector did not declare |
| 400 | `invalid_argument` | A malformed request or path (`param` names the part), a write not by source key, `idempotency_key_reuse`, a draft that changes nothing (`no_change`) |
| 422 | `validation_failed` | A table without a source key (`external_key_required`), a field not declared (`unknown_field`), values that do not fit their fields (`details[]`), text the database cannot keep as JSON (a NUL character or a lone surrogate) in a field of a type connector-core does not check (`malformed`) |
| 413 | `too_large` | More than 500 ops |
| 409 | `draft_outdated` | A draft on a layout not at its version (`reason: base_version`, `current_sv`) |
| 501 | `not_in_this_version` | A change of a layout made other than a new table or a new optional field (`reason: layout_change`, `param` naming it) |

The account functions throw `CoreError` (`status`, `code`, `message`) for what the host should answer: `404` for another account's or a missing connection, source account, source table or subscription; `400` for fields that are not the table's or only its source key, a subscription's connection without its `id`, and a `limit`, `cursor` or `time` of `records` that is not valid; `409` for a target table with another source key or one waiting for the user's confirmation.

## Security

- connector-core trusts the host to say who is signed in: never pass an account the request did not prove.
- A credential is stored only as its SHA-256 digest. A subscription's service token is sealed with the host's key (AES-256-GCM), bound to its row.
- Records are kept in the clear, as JSON, so that they can be read by their values and their event time without opening each one. Who can read the database, or anything copied from it, can read the records. **Encryption at rest of the records is the deployment's**, and connector-core neither does nor checks any of it:
  - the database's storage (a managed PostgreSQL's storage encryption, an encrypted volume or disk); for PGlite, the volume or disk its data directory is on;
  - everything that copies it: physical and logical replicas, write-ahead log archives and point-in-time recovery storage, backups, `pg_dump` output and other exports;
  - in place before an existing database is migrated to layout version 4: from then on records are written in the clear, to the table and the write-ahead log. Backups taken before that hold sealed records (opened with `key`); backups taken after hold them in the clear.
- A subscription writes with a service connection limited to its slot, issued in the person's own session: connector-core never holds more than the person granted.
- Third-party tokens (a mailbox's, a fitness service's) stay with the connector; they never pass through connector-core.

## Current limits

- A connector's layout only grows once made: tables and optional fields are added to it, nothing in it is changed, renamed or dropped. A connector that needs that declares a new slot.
- Revoking by source key, and transferring a source key to a hand-written row, are not offered by the service yet: a source deletion is revoked by row and version.
- A record deleted at the source and later made again does not come back in a subscribed slot: its row was revoked, and the service does not write a revoked row back. It shows again only if the person undoes that revoke in the slot. The same holds when both happen before a sync (in one write, or while the service cannot be reached): the deleted record's row is revoked, and nothing of the deleted record is kept in a row with the new one.
- A subscription's target table is not changed when the person chooses other fields later: unsubscribe and subscribe again into another table.
- Not published to npm yet.
