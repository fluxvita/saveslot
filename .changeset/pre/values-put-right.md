---
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-client": minor
"@fluxvita/saveslot-cli": minor
"@fluxvita/saveslot-daemon": minor
"@fluxvita/saveslot": minor
---

`saveslot verify` now lists values that read as something other than what the log gives, and `saveslot verify --repair` shows each one as it is and as it should be, and puts them all right once you confirm. Two kinds are left by earlier versions: totals of a derived table imported before 0.6.2 from a log with a deletion carried out, and rows whose unit or decimal places changed while a deletion was pending that was then cancelled, on 0.6.0 or earlier (5 kg read as 5 g). If either may have happened to you, run `saveslot verify` after the upgrade, and put the values right before you change the structure of the table: such a change fails while one of its rows is wrong. A row a pending deletion touches has to wait until that deletion is cancelled or carried out. A wrong row that makes the rule of a derived table fail is put right too, and the table is worked out after; until then it is named as not checked. Reads as of a moment before the repair still give what was read then. A connection that read one of the wrong values sees `possibly_affected` on that row afterwards.
