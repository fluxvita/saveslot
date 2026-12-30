---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

`saveslot server restore` no longer refuses (`deletion_again_not_implemented`, `executed_deletion_on_row`) a good backup that lacks one or both of two deletions, each of a sentence of the same request, where an older backup without that request had been restored since. The refusal changed nothing, and an earlier backup, or one that has both deletions, could be restored.
