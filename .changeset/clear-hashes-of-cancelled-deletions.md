---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot": patch
---

A deletion that was cancelled in 0.7.2 or earlier left a hash in the log that also covered the groups of derived tables. When the same content was deleted later, the hash stayed, and something short, such as a number or a date, could be guessed from it. `saveslot verify` now lists these, and `saveslot verify --repair` clears them with the rest of what earlier versions left. A few are not cleared, because nothing could be deleted from one of the rows any more afterwards: `saveslot verify` lists them apart, with the reason; once a deletion on that row was carried out, `saveslot verify --repair` clears them too. Not cleared either is the hash of a deletion that 0.7.2 or earlier confirmed after 2027-01-01T07:26:54Z: nothing in the log tells it for certain from one of a later version. `saveslot verify` lists such hashes on their own. It cannot be told whether they cover deleted content; from one that does, something short can be found by trying, and it still goes into exports and backups. They stay because clearing a wrong one cannot be undone.
