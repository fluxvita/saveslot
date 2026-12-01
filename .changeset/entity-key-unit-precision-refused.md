---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-cli": minor
"@fluxvita/saveslot": minor
---

A schema draft that changes the unit or the precision of a key field of `entity_key` on a table that has been written to is refused with `not_in_this_version` (`table_written`): the converted key values might collide. On a table never written it is applied as before.
