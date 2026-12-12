---
"@fluxvita/saveslot-kernel": patch
---

When a privacy deletion takes away the write that created a row or entity, the write still present that it keeps existing through counts as its first creation also when that write's item took effect through a decision on it (a candidate taken with `take_candidate`, or a write awaiting confirmation confirmed). Such a row or entity was left with no first creation: while the deletion was pending, every write to it was refused with `not_found`; after the deletion was carried out, the next write to it was taken as creating it (`created_entity: true`), and undoing that write was refused as undoing the first creation.
