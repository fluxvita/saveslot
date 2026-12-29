---
"@fluxvita/saveslot-kernel": patch
---

`history` with `changes` is no longer slow on a row or entity of a state table with many writes: a page of one with 1,000 writes took about 14 seconds, and takes about 0.1. What it gives is the same.
