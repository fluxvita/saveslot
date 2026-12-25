---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

Deleting what was said now also removes a date it gave from the record of an undo. Where a revoke was undone on an entity that an earlier revoke had already taken a period from, and a value had been written into that period, the undo recorded a period ending where that value ended, without saying which write the date came from. After that write was deleted and the deletion carried out, the date could stay in the log and in exports, without the words or the value. A deletion made from this version on also covers what earlier versions wrote. What a deletion already carried out left behind is not removed, and one confirmed before the upgrade and not yet carried out still removes only what it listed then.
