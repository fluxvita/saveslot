---
"@fluxvita/saveslot-kernel": patch
---

When a deletion takes away one of several competing values of an open conflict, the conflict again says which writes going back to the previous value would withdraw. They were missing until the conflict was next refreshed.
