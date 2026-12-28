---
"@fluxvita/saveslot-kernel": patch
---

Deleting what was said now also clears the copies of it that cancelling an earlier deletion had given an open conflict again. Until now such a copy could stay in the log after the deletion was carried out, when the deletion cancelled had only taken one of the conflict's candidates away.
