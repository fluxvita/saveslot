---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

In local mode, the new preview that a privacy deletion's `preview_outdated` carries has `local_deferred`, as the first preview does: when SaveSlot is not running as the grace period ends, the erasure is carried out at the next start.
