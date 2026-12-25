---
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

`history_as_of` and `saveslot history as-of` take a `read:` or `task:` point with spaces around it, as they already took `#n`; before, the spaces made it read as a moment. `history_as_of` at a point before the first operation says `As of #0` with no moment, instead of an empty quoted one.
