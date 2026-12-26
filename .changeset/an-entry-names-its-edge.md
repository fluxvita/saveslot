---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

Deleting what was said now also removes a date it gave from two more places in the record of a pending item. One is the current value shown for an undo that waits for a confirmation, where what the undo covers ends at a write of another field and the value itself goes on. The other is what the item would overwrite, where one request changed the same field twice and the second change cut the first. After the write that gave the date was deleted and the deletion carried out, the date could stay in the log and in exports, without the words or the value. A deletion made from this version on also covers what earlier versions wrote. What a deletion already carried out left behind is not removed, and one confirmed before the upgrade and not yet carried out still removes only what it listed then.
