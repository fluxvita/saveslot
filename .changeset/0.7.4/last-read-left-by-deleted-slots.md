---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

Opening a store with this version clears what earlier versions left of slots deleted whole: the record of what callers last read of rows whose first write, or every write, had been deleted before the slot. It held the row's ID, the version read, who read it and in which task, and no value. Nothing has to be run for it. Backups made before can still have these entries; a store restored from one is cleared when it is opened. Export files never have them.
