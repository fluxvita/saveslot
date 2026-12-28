---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot": patch
---

A write recorded by 0.6.0 or earlier that rests on a premise without giving its `ver` is no longer recognized when it is sent again without an `idempotency_key` right after an upgrade straight from such a version: it is taken for a new request, and written again. This concerns only a write made within the 10 minutes before it is sent again. With an `idempotency_key` nothing changes, and a store that ran 0.6.1 or later for 10 minutes before the upgrade is not affected.
