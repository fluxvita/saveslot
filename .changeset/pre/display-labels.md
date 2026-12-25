---
"@fluxvita/saveslot-contract-core": minor
"@fluxvita/saveslot-schema-core": minor
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot": minor
---

Tables and fields can carry a display name, `label`: a name for people to read, one per language, such as `{"zh-CN": "跑步记录", "en": "Runs"}`, apart from `aliases`. It is written in the schema document on base, derived and linked tables and on base and derived fields (a linked table's fields have none yet), checked at compile time (at most 4 languages of the form language, script, region; at most 40 code points each; unique in a slot's tables or a table's fields as a reader of each language picks them), refused with `label_invalid` otherwise, and changed with the new change code `change_labels`, which takes effect at once under the default policy like `change_aliases`; a program that knows the change codes by a fixed list has to allow for it. It is not a name and takes no part in matching words: a request that writes one is refused as an unknown table or field. `catalog` gives it back at every level. A definition with one is compiler 5 and its `schema.compiled` is at `v` = 5, which belongs to event format version 4: an export holding one cannot be imported by 0.5.x. Slots without display names keep their bytes.
