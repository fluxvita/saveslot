---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

The read audit (`reads.list`) no longer leaves out reads under its `slot` and `table` filters. A SQL statement or a catalog over several slots is in the list of each slot it read; before, it was in none. A table a statement read without getting a row is found by its name. A table renamed or dropped since is found by every name it had, and a dropped one is listed by its last name with its ID in `dropped_table`, no longer by an internal ID alone. Reads recorded before this version are found too. A list of pending items or of sources over several slots does not record which slots it covered, and is still listed only without the `slot` filter.
