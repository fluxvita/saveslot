---
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
---

`history_as_of` and `saveslot history as-of`: an empty result read with `valid_at` no longer says the entity did not exist yet; it says nothing recorded then holds that moment, and to read without `valid_at` to see all its stretches. Read as of a task, the task's other reads of the target are listed, with how to see one of them. `source_get`, `source_find` and their commands say why a removed source was removed. `history_show`'s description says it gives the records a change was based on; `history_as_of`'s says `valid_at` narrows a state table only and takes a day or a moment; `history_changes`'s `since` says `#0` starts from the beginning.
