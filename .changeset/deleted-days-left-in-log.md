---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

Once a deletion is carried out, the days its write stated are no longer left in the log, and so in exports, by another deletion of the same entity confirmed before it. It happened on tables that hold a state over time, in two cases: on a table with no required field; and, on any of them, where a write with no end given had stopped at the deleted write's first day. No words and no values were left, only days. This holds for deletions confirmed from this version on: what a deletion confirmed by an earlier version recorded stays as it is, so days already left there stay, and those of a write deleted later can stay there too.
