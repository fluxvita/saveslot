---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

Deleting a whole slot also clears what callers last read of rows whose first write, or every write, had been deleted before: the row's ID, the version read, who read it and in which task. No value was in it. This is for slots deleted from this version on.
