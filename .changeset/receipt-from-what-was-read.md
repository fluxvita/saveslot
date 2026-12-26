---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

A write to an entity already changed many times is faster: it reads the entity's history once, no longer a second time for its receipt. The receipt does not change, and neither does a resend's.
