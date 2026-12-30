---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

An export could not be imported ("apply stopped at this event") when a required field of a table had been made optional and the table rebuilt, another field of a row had been undone on some days, and the writes that gave the row the required field on those days were then deleted. Such exports import now, those already written included.
