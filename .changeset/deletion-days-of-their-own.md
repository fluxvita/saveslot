---
"@fluxvita/saveslot": patch
---

Previewing, confirming and cancelling a deletion no longer take tens of seconds on a row changed many times with each change on a date of its own, such as one entry a day over a few years. On a row changed 1,000 times that way, with three deletions pending, confirming the third went from 36 to about 3 seconds in one measurement. What a deletion takes away and gives back is unchanged. A row whose history has an undo, a restore to before a conflict or a schema change's filled-in value is still as slow as before from there on.
