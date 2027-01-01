---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

Two hashes that stayed after a deletion no longer tell what was deleted. Deleting content now also erases the hash of what a person confirmed when a pending item that showed the content was decided. And the hash kept of what a deletion would change no longer covers the groups of derived tables; it stayed when the deletion was cancelled. Short content such as a number or a date could be guessed from them. Hashes that earlier versions left are not erased by this.
