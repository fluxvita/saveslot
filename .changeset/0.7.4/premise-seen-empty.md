---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot": patch
---

A premise on an empty field is current again once the field is empty again, where the value there in between had been written by a write that had itself only replaced a value or written other days: such a premise stayed marked as changed (#2136). And one that is changed stays marked while the revoke that emptied the field is being deleted: such a write after the revoke hid it, and the mark went away (#2150). 0.7.2 and earlier have neither mistake.
