---
"@fluxvita/saveslot-server": patch
---

The `saveslot_write` description and its `ops` parameter no longer say that a request is all or nothing. They say what the specification defines: an error refuses the whole request, while an op that becomes a conflict candidate or has to wait for confirmation is held back alone and the other ops take effect. No change in behavior.
