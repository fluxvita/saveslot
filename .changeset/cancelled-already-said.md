---
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

`saveslot deletion cancel` on a whole slot's deletion that is already cancelled, where the log does not have the cancellation because an older backup was restored, says so: nothing was done, and when it was cancelled is not known.
