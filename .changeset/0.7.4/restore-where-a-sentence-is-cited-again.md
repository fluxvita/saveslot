---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

`saveslot server restore` no longer refuses a good backup in which a write cites a deleted sentence again, and a later deletion meets that write's row. The two deletions were taken for unrelated, and no other order of them was tried. Where the restore stops at the most orders it tries, its message now says that this does not mean the backup is damaged.
