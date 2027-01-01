---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

Deleting content now also erases two hashes that were worked out from it and stayed before: the one of what a person confirmed when a pending item that showed the content was decided, and the one of what an earlier deletion, since cancelled, would have changed. Short content such as a number or a date could be guessed from them. Hashes left by deletions that earlier versions carried out are not erased by this.
