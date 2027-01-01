---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

Two hashes that stayed after a deletion no longer tell what was deleted. Deleting content now also erases the hash of what a person confirmed when a pending item that showed the content was decided. And the hash kept of what a deletion would change no longer covers the groups of derived tables; it stayed when the deletion was cancelled. Short content such as a number or a date could be guessed from them. Of the hashes earlier versions left, those of what a person confirmed are cleared by `saveslot verify --repair`; that of a deletion since cancelled stays for now. A backup in which an earlier version's deletion left such a hash, or the key of a group of a derived table, is no longer refused (`positions_not_cleared`) after an older backup was restored; `saveslot server restore` says how many of each are left. Nor is a backup refused that was taken before the content of a later deletion was written, when that deletion emptied a group of a derived table the backup has rows of.
