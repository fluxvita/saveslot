---
"@fluxvita/saveslot-kernel": patch
---

Reads by record time on a state table no longer give the stretch of no value a revoke with an interval left in a field, once a pending deletion has taken that revoke away: the field is left out and the row marked `partially_deleted`, as for any other value from removed content. Only where the revoke took a value away: a field with no value there before the revoke, or one written after it, is given as before. Privacy deletion is not offered in this version, so no read gives it yet.
