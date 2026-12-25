---
"@fluxvita/saveslot-kernel": patch
---

A deletion on a row changed many times no longer goes through every change again for each stretch of time: previewing, confirming or cancelling one, and the first write to the row while it is pending, take a small part of the time they did.
