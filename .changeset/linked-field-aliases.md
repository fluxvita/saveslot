---
"@fluxvita/saveslot-contract-core": minor
"@fluxvita/saveslot-schema-core": minor
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-server": minor
---

**A linked table's fields can carry aliases, given by its provider.** A provider's resolution, and `channels.tables`, may give a field `aliases` under a schema field's rules: at most 8, each NFC text of at most 64 code points, none twice in the field nor any field's name. They are compiled into the slot's definition, shown wherever a base field's aliases are (`catalog`, `slot_describe`, `channel_tables`), and take no part in name resolution. A draft cannot set or change them. A provider answer whose aliases break the rules is the provider's defect (`internal`, `linked_problem: "aliases"`); `aliases: []` is the same as none.

A definition with such a field is `schema.compiled` at `v` = 4 with `compiler` 4, in event format version 3, which this release introduces; others are written as before. An export holding one says `event_format` 3, which 0.4 does not import. A `refresh` that changes only some fields' aliases or descriptions records `change_aliases` / `change_description` on those fields, in the `description` class, and compiles no rule again. Existing linked tables get their aliases with one `refresh` each.
