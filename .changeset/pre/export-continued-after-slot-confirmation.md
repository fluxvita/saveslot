---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

An export continued from right after the confirmation of a whole slot's deletion, still pending, no longer lists that deletion as pending in a segment that holds nothing of the slot. The import used to refuse the segments together (`incomplete`).
