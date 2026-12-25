---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot": patch
---

An Artifact evaluation or health check under way while its slot is frozen by a whole slot's deletion and that deletion is cancelled no longer stores or answers what it worked out on the frozen slot (`broken`, or `source_removed`): it is run again on the slot live again, and answers as a call made after the cancellation would. The deletion's own marking of the health stored (`source_removed`) is left out when the cancellation came first.
