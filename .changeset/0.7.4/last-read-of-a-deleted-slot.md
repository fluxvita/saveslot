---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

Deleting a whole slot also clears what callers last read of rows whose first write, or every write, had been deleted before: the row's ID, the version read, who read it and in which task. No value was in it. Entries left by slots deleted before, with an earlier version, are not cleared by this.
