---
"@fluxvita/saveslot-kernel": patch
---

While a deletion is pending that takes the write a row began with, a row that a constant filled in by a schema change still gives a value can be written to again. Every write and revoke on it was refused with an internal error. No released version is affected: they refuse such a deletion.
