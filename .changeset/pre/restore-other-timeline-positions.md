---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

`saveslot server restore` no longer refuses a good backup (`positions_not_cleared`) after an earlier restore had confirmed one of its deletions again: it checks that deleted content is gone at the places the restored database lists, not those of the other restore, and corrects the deletion register from it. Content of a deletion carried out that is still in the backup is refused as before, now also where only the restored database lists its place; the message says how to go on.
