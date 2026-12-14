# @fluxvita/saveslot-schema-core

## 0.4.3

### Patch Changes

- @fluxvita/saveslot-contract-core@0.4.3

## 0.4.2

### Patch Changes

- @fluxvita/saveslot-contract-core@0.4.2

## 0.4.1

### Patch Changes

- @fluxvita/saveslot-contract-core@0.4.1

## 0.4.0

### Minor Changes

- 8a1c8d7: A schema draft can declare a linked table (`kind: "linked"`, with `link: {provider, target}`): a table whose definition is in the log and whose rows a provider of linked tables keeps. The draft gives its name, description, aliases and link; the provider resolves the target to its fields and time when the draft is submitted, outside the write transaction, and the table is compiled from that resolution. A draft writing its time, fields or a write-side key is refused (`validation_failed`, `linked_structure`), as is a `ref` to it (`key_not_applicable`). A linked table can be added (`add_table`), dropped (`drop_table`, always to be confirmed), re-pointed (`change_link_target`: fields kept by name keep their IDs, applied by itself only when every field stays with its type and unit) and have its description and aliases changed; the document `catalog` gives, submitted again, is no change, and the provider is not asked. Writing `"refresh": true` in its `link` resolves the same target again, under the re-pointing rules (no change when the provider gives back what it has). Renaming one by its ID, or changing between another kind of table and a linked one, is `not_in_this_version`. Adding or re-pointing one needs a credential whose range is every slot (`insufficient_scope`, `all_slots`), reported before anything else wrong with the draft, a malformed `link` included. With no provider configured it is `unavailable` (`linked_not_configured`); a provider not reached or too old is `linked_unreachable` / `linked_unsupported`; a target it does not have is `link_target_not_found`, a refusal of its own `link_refused` with its reason as outside text; what it gives back that cannot be compiled is `internal`. A definition with a linked table is `compiler` 3 and its `schema.compiled` event `v` 3. Upgrade every process that opens the log, and any copy that is restored or imported, to this version before the first linked table is added: an older version stops the whole tenant at that event, not only its slot.
- 8a1c8d7: `query` and `sql` read linked tables: the rows are fetched from the provider once a call, outside any transaction, within 5,000 rows and 8 MiB a table (20,000 rows and 16 MiB over one `sql`), marked `linked` with no `ver`, and the result's `linked` says the range asked (the default window: 720 hours, or the provider's when shorter) and what the provider filtered out, by business time or by field. An answer the provider cut is `too_large` (`linked`), never a complete result; a target gone is `invalid_argument` (`linked_target_not_found`). On a table whose time is a date, the default window is whole days of the slot's zone, today the last. A read of a linked table records the range read and the rows fetched (`read_log.fetched_rows`). A derived table may read a linked table: computed when read, never stored.
- a936f3b: A schema document may leave `timezone` out: the time zone is then unknown and `schema_draft` refuses it with `validation_failed` / `timezone_unknown`, so a caller that knows the person's zone can fill it in and submit again (before, a missing key was `invalid_argument`). A slot may also start with no tables and have them added later; a slot with derived tables still needs a base table. The `saveslot_schema_draft` parameter text says so.

### Patch Changes

- fbb7a5f: New internal package `@fluxvita/saveslot-schema-core`: reading schema documents and checking the values a write carries, moved out of the kernel so that a caller without the kernel and its storage can check by the same rules. The kernel imports them from there; nothing it accepts or refuses changes.
- 11ad8f2: The unit vocabulary `units@1` (`unitOf`, `unitCodes`, `defaultScale`, `unitCandidates`, `CURRENCY_MINOR_UNITS`) is in `@fluxvita/saveslot-contract-core`, so that the linked provider's conformance kit checks a quantity's unit against the same list as the kernel. `@fluxvita/saveslot-schema-core` still exports the same names.
- Updated dependencies [bbb04a6]
- Updated dependencies [74a9df2]
- Updated dependencies [8a1c8d7]
- Updated dependencies [8a1c8d7]
- Updated dependencies [8a1c8d7]
- Updated dependencies [1df5435]
- Updated dependencies [b8c6865]
- Updated dependencies [b8e949b]
- Updated dependencies [8dacc53]
- Updated dependencies [8dacc53]
- Updated dependencies [11ad8f2]
- Updated dependencies [cddfe1d]
  - @fluxvita/saveslot-contract-core@0.4.0

## 0.4.0-rc.1

### Patch Changes

- @fluxvita/saveslot-contract-core@0.4.0-rc.1

## 0.4.0-rc.0

### Minor Changes

- 8a1c8d7: A schema draft can declare a linked table (`kind: "linked"`, with `link: {provider, target}`): a table whose definition is in the log and whose rows a provider of linked tables keeps. The draft gives its name, description, aliases and link; the provider resolves the target to its fields and time when the draft is submitted, outside the write transaction, and the table is compiled from that resolution. A draft writing its time, fields or a write-side key is refused (`validation_failed`, `linked_structure`), as is a `ref` to it (`key_not_applicable`). A linked table can be added (`add_table`), dropped (`drop_table`, always to be confirmed), re-pointed (`change_link_target`: fields kept by name keep their IDs, applied by itself only when every field stays with its type and unit) and have its description and aliases changed; the document `catalog` gives, submitted again, is no change, and the provider is not asked. Writing `"refresh": true` in its `link` resolves the same target again, under the re-pointing rules (no change when the provider gives back what it has). Renaming one by its ID, or changing between another kind of table and a linked one, is `not_in_this_version`. Adding or re-pointing one needs a credential whose range is every slot (`insufficient_scope`, `all_slots`), reported before anything else wrong with the draft, a malformed `link` included. With no provider configured it is `unavailable` (`linked_not_configured`); a provider not reached or too old is `linked_unreachable` / `linked_unsupported`; a target it does not have is `link_target_not_found`, a refusal of its own `link_refused` with its reason as outside text; what it gives back that cannot be compiled is `internal`. A definition with a linked table is `compiler` 3 and its `schema.compiled` event `v` 3. Upgrade every process that opens the log, and any copy that is restored or imported, to this version before the first linked table is added: an older version stops the whole tenant at that event, not only its slot.
- 8a1c8d7: `query` and `sql` read linked tables: the rows are fetched from the provider once a call, outside any transaction, within 5,000 rows and 8 MiB a table (20,000 rows and 16 MiB over one `sql`), marked `linked` with no `ver`, and the result's `linked` says the range asked (the default window: 720 hours, or the provider's when shorter) and what the provider filtered out, by business time or by field. An answer the provider cut is `too_large` (`linked`), never a complete result; a target gone is `invalid_argument` (`linked_target_not_found`). On a table whose time is a date, the default window is whole days of the slot's zone, today the last. A read of a linked table records the range read and the rows fetched (`read_log.fetched_rows`). A derived table may read a linked table: computed when read, never stored.
- a936f3b: A schema document may leave `timezone` out: the time zone is then unknown and `schema_draft` refuses it with `validation_failed` / `timezone_unknown`, so a caller that knows the person's zone can fill it in and submit again (before, a missing key was `invalid_argument`). A slot may also start with no tables and have them added later; a slot with derived tables still needs a base table. The `saveslot_schema_draft` parameter text says so.

### Patch Changes

- fbb7a5f: New internal package `@fluxvita/saveslot-schema-core`: reading schema documents and checking the values a write carries, moved out of the kernel so that a caller without the kernel and its storage can check by the same rules. The kernel imports them from there; nothing it accepts or refuses changes.
- 11ad8f2: The unit vocabulary `units@1` (`unitOf`, `unitCodes`, `defaultScale`, `unitCandidates`, `CURRENCY_MINOR_UNITS`) is in `@fluxvita/saveslot-contract-core`, so that the linked provider's conformance kit checks a quantity's unit against the same list as the kernel. `@fluxvita/saveslot-schema-core` still exports the same names.
- Updated dependencies [bbb04a6]
- Updated dependencies [74a9df2]
- Updated dependencies [8a1c8d7]
- Updated dependencies [8a1c8d7]
- Updated dependencies [8a1c8d7]
- Updated dependencies [1df5435]
- Updated dependencies [b8c6865]
- Updated dependencies [b8e949b]
- Updated dependencies [8dacc53]
- Updated dependencies [8dacc53]
- Updated dependencies [11ad8f2]
- Updated dependencies [cddfe1d]
  - @fluxvita/saveslot-contract-core@0.4.0-rc.0
