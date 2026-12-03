---
"@fluxvita/saveslot-kernel": patch
---

An awaiting item's detail no longer fails after a schema switch dropped the `ref` field of one of its referrers: the referrers are listed in the item's version, without one whose table or `ref` field that version no longer has.
