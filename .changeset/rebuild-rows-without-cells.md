---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

An export could not be imported ("apply stopped at this event") when a required field of a table had been made optional and the table rebuilt, a later schema change filled a constant into the same table, and the writes that gave a row that field were then deleted. Such exports import now, those already written included.
