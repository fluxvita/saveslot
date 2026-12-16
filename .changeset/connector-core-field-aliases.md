---
"@fluxvita/saveslot-connector-core": minor
---

A connector's field `aliases` are passed to the provider's resolution and to `channel_tables`. They are checked when the table is declared (at most 8, each NFC text of at most 64 code points, none twice in the field nor any field's name), so that one cannot break resolving the table later. A table's structure version now counts its fields' aliases: moving one marks the table newer for a `refresh`. A field without aliases, or with `[]`, keeps the structure version it always had.
