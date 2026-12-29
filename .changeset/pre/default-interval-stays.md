---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-server": patch
---

A write given neither a start nor an end is recorded as running from now to the next change. Deleting a piece of its evidence no longer clears that record: it is the default, and nothing anyone said. A start or an end the caller gave is cleared as before. What earlier deletions cleared stays cleared.
