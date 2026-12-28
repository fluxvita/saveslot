---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

Deleting what was said now also removes its value from writes that took it back a second time. When a value was changed and the change undone, and then changed and undone again (or put back by confirming an undo, or by returning to the earlier value in a conflict), the later write kept a copy of the value. After the source of the value was deleted and the deletion carried out, the current value was right, but the timeline of the row's history and exports still had the deleted one. A deletion made from this version on also covers what earlier versions wrote. What a deletion already carried out left behind is not removed, and one confirmed before the upgrade and not yet carried out still removes only what it listed then.
