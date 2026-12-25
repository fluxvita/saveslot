---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

A tenant restored twice no longer has a deletion carried out before its grace period ends: a deletion the first restore found nothing of in the log is pending again when a later restore brings its content back, and it can still be cancelled until it is due.
