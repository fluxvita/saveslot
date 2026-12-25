---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

Where a conflict item has several candidates, what each one would change no longer includes a stretch that only another candidate would change. It could happen when the candidate's own write was partly in effect, on another field. Only what `pending` and a write's receipt showed was wrong; what taking a candidate writes was not affected.
