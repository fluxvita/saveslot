---
"@fluxvita/saveslot-kernel": patch
---

A write reads the log's tail, its restores and imports, and the slot's versions once, and passes them along, instead of reading them again when the operation is appended, its rows applied and its premises looked at (other readers, such as reading a row or the receipt back, still read the restores themselves); a request key looked up for a resend and found for no operation is not looked up again when normalizing gives the same key. A single-row insert takes 24 statements instead of 29. What a write records and returns is unchanged.
