---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-cli": minor
"@fluxvita/saveslot": minor
---

`history` with `as_of` reads a table that was dropped since, as it was at any moment before the drop: by the name it had then, in the shape it had then. Until now the name was refused with `unknown_table`, though the rows were still kept. A connection whose range lists tables reads it only when the range has that table. When another table has the name now, a row or entity ID says which is meant, and a key means the dropped one, whose name it was at that moment.

`timeline`, `changes` and an `as_of` after the drop still refuse the name; the refusal now carries `dropped: {seq}`, the operation that dropped the table, and the tool and command texts say to read it with an `as_of` earlier than that.
