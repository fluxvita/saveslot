---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

An export could not be imported ("apply stopped at this event") when a required field of a table had been made optional and the table rebuilt, a later schema change filled a constant into the same table, and the writes that gave a row that field were then deleted. The same happened without the constant, where another field of that row had been undone on days whose required value was then deleted. Such exports import now, those already written included.
