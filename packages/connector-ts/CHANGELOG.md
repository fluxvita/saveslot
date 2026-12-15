# @fluxvita/saveslot-connector-ts

## 0.2.1

### Patch Changes

- a46dec4: `write` refuses a record holding `NaN`, `Infinity` or `-Infinity` with `invalid_argument` before anything is sent, as it refuses a BigInt. `JSON.stringify` turned such a number into `null`, so the record was sent with the field empty, and for a table with a source key the value synced before was cleared.

## 0.2.0

### Minor Changes

- b87977f: A connector's layout grows: a later version of a connector can declare new tables and new optional fields, and the accounts it connected before keep syncing.
  
  connector-core answers `GET /v1/slots/{slot}/schema` (the layout as a schema document, its version as `base_version`) and takes a draft on that version (`POST /v1/drafts` with `base_version`) that adds tables (`add_table`) and optional fields of the tables it has (`add_optional_field`), each table listed whole, a table not listed left as it is. Anything else (a required field, a field or table dropped or renamed, a type, unit, source key or time changed, the time zone) is still `501 not_in_this_version`, and the layout stays as it was. A draft taken moves the layout's version on by one; one on another version is `409 draft_outdated`, one that adds nothing `400 invalid_argument` (`no_change`). Records kept before read a new field as absent, and subscriptions do not change. Each version's changes and a digest of its tables are kept in `layout_changes`. `migrate()` moves the database to layout version 6, which gives each layout made before version 1 and rewrites no record; an earlier build's `migrate()` refuses it after. A linked table made before its table gained an optional field goes on reading it as it was, by the structure version it was added with: `read` gives that version's fields, `channel_tables` marks the link `newer`, and a refresh takes the new field; a field a linked table cannot have, added to a table, leaves the links made before reading and refuses resolving the whole table again.
  
  connector-ts `init()`, on a slot that lacks declared tables or declared optional fields, adds them in one draft on the slot's schema document, listing only the tables it adds or adds fields to; when another installation changed the slot first, it reads it again and drafts again. A required field the slot lacks, or another source key, is still `schema_mismatch`, before anything is sent. `init()` now resolves with `{ pending }`: against the service, adding a field to a table already written waits for the user's confirmation; `init` then succeeds, `write` and `revoke` reject with `schema_pending` for the tables the draft adds to, the other tables are written as usual, and calling `init()` again finds out, without sending the draft again, whether it applied. The `SaveslotApi` interface has `getSchema` (`GET /v1/slots/{slot}/schema`).

## 0.1.0

### Minor Changes

- bcd1284: A release of the connector SDK on a version line of its own, apart from the saveslot packages. `revoke(records)` tells connector-core that the source deleted records, by their source key (the service itself does not take revokes by source key yet). Tables and fields may say what they are called in people's languages (`labels`, by BCP 47 language tag), and `commonFields` gives ready-made fields many sources share with their labels (`start_at`, `end_at`, `source_app`, `device`); connector-core keeps the labels for the host, and against the service itself, which keeps none, `init` makes the slot without them.
