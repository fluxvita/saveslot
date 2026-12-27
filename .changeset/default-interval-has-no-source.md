---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-schema-core": patch
---

A write on a state table given neither a start nor an end no longer records all its evidence as where its interval came from. The interval is then the default, from now to the next change, and nobody's words. When `evidence_by_field` gives each field its own evidence, deleting the evidence of one field now takes that field alone; it took every value of the write. What earlier versions wrote stays as recorded, and a deletion of it takes what it took before.
