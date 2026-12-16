---
"@fluxvita/saveslot-connector-core": minor
---

A connector's field `aliases` are passed to the provider's resolution and to `channel_tables`. They are checked when the table is declared or the field added to it (at most 8, each NFC text of at most 64 code points, none twice in the field nor any field's name; a new field's name not another field's alias), so that one cannot break resolving the table later; stored aliases that break the rules, from a layout declared before they were checked, are left out of what the provider gives. A table's structure version now counts its fields' aliases; a field without aliases, or with `[]`, keeps the structure version it always had, and a link registered at a table's structure version from before aliases counted reads on. A draft still cannot change an existing table's aliases (`not_in_this_version`), so a connector's aliases are those its table was declared with.
