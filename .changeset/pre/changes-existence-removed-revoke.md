---
"@fluxvita/saveslot-kernel": patch
---

`history` `changes` on a state table no longer gives an existence (`*`) side that only a revoke removed by a pending deletion made: once the deletion took the revoke's interval, the revoke gives nothing, so that side is left out and the entry is marked `partially_deleted`, as for a field. It was given as `false`, unmarked.
