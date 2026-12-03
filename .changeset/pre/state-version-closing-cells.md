---
"@fluxvita/saveslot-kernel": patch
---

When an op of a write request only closes some of a state entity's version-table cells and opens none, the request no longer counts the entity among those it wrote when it orders `similar_keys`; such an op does not change the entity's `ver` either.
