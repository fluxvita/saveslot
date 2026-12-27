---
"@fluxvita/saveslot-kernel": patch
---

A write's rows are applied and its first receipt is built from the events the write has just appended, instead of reading them back from the log in the same transaction. A single-row insert takes 20 statements instead of 24. What a write records and returns is unchanged.
