---
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-contract-core": minor
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-schema-core": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-cli": minor
---

`query` and `sql` read linked tables: the rows are fetched from the provider once a call, outside any transaction, within 5,000 rows and 8 MiB a table (20,000 rows and 16 MiB over one `sql`), marked `linked` with no `ver`, and the result's `linked` says the range asked (the default window: 720 hours, or the provider's when shorter) and what the provider filtered out, by business time or by field. An answer the provider cut is `too_large` (`linked`), never a complete result; a target gone is `invalid_argument` (`linked_target_not_found`). A read of a linked table records the rows fetched (`read_log.fetched_rows`). A linked table's `link.default_window_days` is now `default_window_hours`, in whole hours.
