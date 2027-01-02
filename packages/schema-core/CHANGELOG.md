# @fluxvita/saveslot-schema-core

## 0.7.3

### Patch Changes

- @fluxvita/saveslot-contract-core@0.7.3

## 0.7.2

### Patch Changes

- Updated dependencies [4893375]
  - @fluxvita/saveslot-contract-core@0.7.2

## 0.7.1

### Patch Changes

- Updated dependencies [99c49f9]
- Updated dependencies [99c49f9]
  - @fluxvita/saveslot-contract-core@0.7.1

## 0.7.0

### Patch Changes

- Updated dependencies [c69036f]
- Updated dependencies [3073c91]
- Updated dependencies [0e028f4]
- Updated dependencies [5c7b1d3]
- Updated dependencies [4dab32a]
- Updated dependencies [900c673]
- Updated dependencies [74aace1]
  - @fluxvita/saveslot-contract-core@0.7.0

## 0.7.0-rc.1

### Patch Changes

- @fluxvita/saveslot-contract-core@0.7.0-rc.1

## 0.7.0-rc.0

### Patch Changes

- Updated dependencies [c69036f]
- Updated dependencies [3073c91]
- Updated dependencies [0e028f4]
- Updated dependencies [5c7b1d3]
- Updated dependencies [4dab32a]
- Updated dependencies [900c673]
- Updated dependencies [74aace1]
  - @fluxvita/saveslot-contract-core@0.7.0-rc.0

## 0.6.2

### Patch Changes

- f8310b3: A write on a state table given neither a start nor an end no longer records all its evidence as where its interval came from. The interval is then the default, from now to the next change, and nobody's words. When `evidence_by_field` gives each field its own evidence, deleting the evidence of one field now takes that field alone; it took every value of the write. What earlier versions wrote stays as recorded, and a deletion of it takes what it took before.
- @fluxvita/saveslot-contract-core@0.6.2

## 0.6.1

### Patch Changes

- Updated dependencies [dccbcf8]
  - @fluxvita/saveslot-contract-core@0.6.1

## 0.6.0

### Minor Changes

- 4a6bd37: Tables and fields can carry a display name, `label`: a name for people to read, one per language, such as `{"zh-CN": "跑步记录", "en": "Runs"}`, apart from `aliases`. It is written in the schema document on base, derived and linked tables and on base and derived fields (a linked table's fields have none yet), checked at compile time (at most 4 languages of the form language, script, region; at most 40 code points each; unique in a slot's tables or a table's fields as a reader of each language picks them), refused with `label_invalid` otherwise, and changed with the new change code `change_labels`, which takes effect at once under the default policy like `change_aliases`; a program that knows the change codes by a fixed list has to allow for it. It is not a name and takes no part in matching words: a request that writes one is refused as an unknown table or field. `catalog` gives it back at every level. A definition with one is compiler 5 and its `schema.compiled` is at `v` = 5, which belongs to event format version 4: an export holding one cannot be imported by 0.5.x. Slots without display names keep their bytes.

### Patch Changes

- Updated dependencies [4a6bd37]
- Updated dependencies [1398447]
- Updated dependencies [9c83dae]
- Updated dependencies [1390a00]
- Updated dependencies [2471c46]
- Updated dependencies [d528f56]
  - @fluxvita/saveslot-contract-core@0.6.0

## 0.6.0-rc.0

### Minor Changes

- 4a6bd37: Tables and fields can carry a display name, `label`: a name for people to read, one per language, such as `{"zh-CN": "跑步记录", "en": "Runs"}`, apart from `aliases`. It is written in the schema document on base, derived and linked tables and on base and derived fields (a linked table's fields have none yet), checked at compile time (at most 4 languages of the form language, script, region; at most 40 code points each; unique in a slot's tables or a table's fields as a reader of each language picks them), refused with `label_invalid` otherwise, and changed with the new change code `change_labels`, which takes effect at once under the default policy like `change_aliases`; a program that knows the change codes by a fixed list has to allow for it. It is not a name and takes no part in matching words: a request that writes one is refused as an unknown table or field. `catalog` gives it back at every level. A definition with one is compiler 5 and its `schema.compiled` is at `v` = 5, which belongs to event format version 4: an export holding one cannot be imported by 0.5.x. Slots without display names keep their bytes.

### Patch Changes

- Updated dependencies [4a6bd37]
- Updated dependencies [1398447]
- Updated dependencies [9c83dae]
- Updated dependencies [1390a00]
- Updated dependencies [2471c46]
- Updated dependencies [d528f56]
  - @fluxvita/saveslot-contract-core@0.6.0-rc.0

## 0.5.4

### Patch Changes

- @fluxvita/saveslot-contract-core@0.5.4

## 0.5.3

### Patch Changes

- @fluxvita/saveslot-contract-core@0.5.3

## 0.5.2

### Patch Changes

- @fluxvita/saveslot-contract-core@0.5.2

## 0.5.1

### Patch Changes

- @fluxvita/saveslot-contract-core@0.5.1

## 0.5.0

### Minor Changes

- a0e6b57: A write whose `text` field value or evidence segment is a file encoded as base64 is refused with `validation_failed` (`binary_payload`): a `data:…;base64,` URI followed by at least 4,096 base64 characters, or one unbroken base64 run of at least 16,384 characters holding upper case, lower case and digits. Such writes were accepted before. Evidence on `resolve` is refused alike, whether or not the decision writes anything. The text sent over MCP says to write in the field what is read from the file, to quote in evidence only the part of what was said that the record rests on, and to give the file itself as a `file_ref` only with its real `sha256` and size. Tokens, keys, hashes and stretches shorter than these lengths, code and hexadecimal are not refused.
- 4e24988: **A linked table's fields can carry aliases, given by its provider.** A provider's resolution, and `channels.tables`, may give a field `aliases` under a schema field's rules: at most 8, each NFC text of at most 64 code points, none twice in the field nor any field's name. They are compiled into the slot's definition, shown wherever a base field's aliases are (`catalog`, `slot_describe`, `channel_tables`), and take no part in name resolution. A draft cannot set or change them. A provider answer whose aliases break the rules is the provider's defect (`internal`, `linked_problem: "aliases"`); `aliases: []` is the same as none.
  
  A definition with such a field is `schema.compiled` at `v` = 4 with `compiler` 4, in event format version 3, which this release introduces; others are written as before. An export holding one says `event_format` 3, which 0.4 does not import. A `refresh` that changes only some fields' aliases or descriptions records `change_aliases` / `change_description` on those fields, in the `description` class, and compiles no rule again. Existing linked tables get their aliases with one `refresh` each.
- 240f579: Two warnings say how a local time without an offset was read when its zone's clock skips it or shows it twice: `local_time_shifted` (taken later by the length of the gap) and `local_time_ambiguous` (the earlier taken), each with `from`, the text as written, and `to`, the value taken. They are given for a `zoned_datetime` value written with a zone name only or with neither zone nor offset, for a write's time points (`valid_from`, `valid_to`, a premise's `valid_at` and `valid_during`), and for a query's time points and comparison values; on a table with day granularity a skipped time is said only when the shift moves it to another day. The rule itself is unchanged, and a time written with an offset gives neither. Over MCP and in the CLI each is a line of its own.
- 9116fe3: A write over MCP no longer cuts a long text value the model saw only in part. MCP shows the first 2,000 characters of a longer value; a `record_write` that gives such a `text` field a value of its own (an update or a correction, also by source key or by entity key) is now refused with the new error `partially_shown` (HTTP 409), which says how long the value is, how much was shown, and how to go on: read it whole through the CLI or HTTP, or, once the user agrees that the rest goes, write again with `acknowledge: ["discard_unseen"]` and the current `ver`. `record_write`'s ops and `record_upsert`'s records take that `acknowledge` (an op by source key carries no `ver`, and takes it without one); `overwrite` stays unexposed. HTTP and the CLI show values whole and are not refused; the CLI's `record write --args` and `record upsert --args` take the same `acknowledge`, as they take the tools' arguments. An undo, resolving an item and an insert are not refused either. The operations' call context takes the surface's limit as `shown_chars`.

### Patch Changes

- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [9116fe3]
- Updated dependencies [4e24988]
- Updated dependencies [44ac473]
- Updated dependencies [4e24988]
  - @fluxvita/saveslot-contract-core@0.5.0

## 0.5.0-rc.2

### Patch Changes

- @fluxvita/saveslot-contract-core@0.5.0-rc.2

## 0.5.0-rc.1

### Patch Changes

- @fluxvita/saveslot-contract-core@0.5.0-rc.1

## 0.5.0-rc.0

### Minor Changes

- a0e6b57: A write whose `text` field value or evidence segment is a file encoded as base64 is refused with `validation_failed` (`binary_payload`): a `data:…;base64,` URI followed by at least 4,096 base64 characters, or one unbroken base64 run of at least 16,384 characters holding upper case, lower case and digits. Such writes were accepted before. Evidence on `resolve` is refused alike, whether or not the decision writes anything. The text sent over MCP says to write in the field what is read from the file, to quote in evidence only the part of what was said that the record rests on, and to give the file itself as a `file_ref` only with its real `sha256` and size. Tokens, keys, hashes and stretches shorter than these lengths, code and hexadecimal are not refused.
- 4e24988: **A linked table's fields can carry aliases, given by its provider.** A provider's resolution, and `channels.tables`, may give a field `aliases` under a schema field's rules: at most 8, each NFC text of at most 64 code points, none twice in the field nor any field's name. They are compiled into the slot's definition, shown wherever a base field's aliases are (`catalog`, `slot_describe`, `channel_tables`), and take no part in name resolution. A draft cannot set or change them. A provider answer whose aliases break the rules is the provider's defect (`internal`, `linked_problem: "aliases"`); `aliases: []` is the same as none.
  
  A definition with such a field is `schema.compiled` at `v` = 4 with `compiler` 4, in event format version 3, which this release introduces; others are written as before. An export holding one says `event_format` 3, which 0.4 does not import. A `refresh` that changes only some fields' aliases or descriptions records `change_aliases` / `change_description` on those fields, in the `description` class, and compiles no rule again. Existing linked tables get their aliases with one `refresh` each.
- 240f579: Two warnings say how a local time without an offset was read when its zone's clock skips it or shows it twice: `local_time_shifted` (taken later by the length of the gap) and `local_time_ambiguous` (the earlier taken), each with `from`, the text as written, and `to`, the value taken. They are given for a `zoned_datetime` value written with a zone name only or with neither zone nor offset, for a write's time points (`valid_from`, `valid_to`, a premise's `valid_at` and `valid_during`), and for a query's time points and comparison values; on a table with day granularity a skipped time is said only when the shift moves it to another day. The rule itself is unchanged, and a time written with an offset gives neither. Over MCP and in the CLI each is a line of its own.
- eb50964: A new read operation, `lookup` (MCP `record_lookup`, `POST /v1/lookup`, `saveslot record lookup <about>`): a few of the user's words in `about` and a period in `period` (`this month`, `last 14 days`, `2026-11`, …) give, in one call, the table they name, the count and the sum, average, minimum and maximum of its numeric fields, optionally grouped by day, week, month or year, and the latest rows. Words are folded as `keymatch@1` folds them (NFKC and simple case folding; the new `foldCase` in `schema-core`) and matched only against table names, aliases, field names and `enum` values (a field or slot name alone never answers), with no model: the same data and parameters give the same result. Tables tied on score come back as `ambiguous`, nothing matched as `no_match` with the closest tables or the slots in range; neither is an error. A matched value gives a condition only when its word matched values of one field and not the table's name or an alias, at most one condition per word. The result says which table, fields and conditions were used and gives the SQL it ran; handed to `sql`, each statement gives the same rows. Each statement runs and is recorded as `sql` runs and records it. A linked table is read as `sql` reads one: `period` becomes its `FOR VALID_TIME FROM … TO …`, without one its default window, said in `linked`. Two new warnings: `period_not_applied` and `group_by_unavailable`.
  
  The server's `instructions` now point a number, a total or the latest few at `record_lookup`, which takes "(start here)" from `slot_list`'s title; `record_read`'s title is now "Read this user's records row by row".
- 9116fe3: A write over MCP no longer cuts a long text value the model saw only in part. MCP shows the first 2,000 characters of a longer value; a `record_write` that gives such a `text` field a value of its own (an update or a correction, also by source key or by entity key) is now refused with the new error `partially_shown` (HTTP 409), which says how long the value is, how much was shown, and how to go on: read it whole through the CLI or HTTP, or, once the user agrees that the rest goes, write again with `acknowledge: ["discard_unseen"]` and the current `ver`. `record_write`'s ops and `record_upsert`'s records take that `acknowledge` (an op by source key carries no `ver`, and takes it without one); `overwrite` stays unexposed. HTTP and the CLI show values whole and are not refused; the CLI's `record write --args` and `record upsert --args` take the same `acknowledge`, as they take the tools' arguments. An undo, resolving an item and an insert are not refused either. The operations' call context takes the surface's limit as `shown_chars`.

### Patch Changes

- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [9116fe3]
- Updated dependencies [4e24988]
- Updated dependencies [44ac473]
- Updated dependencies [4e24988]
  - @fluxvita/saveslot-contract-core@0.5.0-rc.0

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
