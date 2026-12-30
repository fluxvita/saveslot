---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

`saveslot server restore` no longer refuses (`deletion_again_not_implemented`, `executed_deletion_on_row`) two kinds of good backup, both after a backup of another point in time had been restored:

- one that lacks one or both of two deletions whose sentences were given in one request, or wrote and corrected one row, where one of the two deletions also covers an earlier sentence, the older backup restored since has that sentence but not the later ones, and both deletions were carried out;
- one that lacks deletions, withdrawals or executions on more than a few rows, where a deletion made between the two restores lists many entries.

The refusal changed nothing. A backup taken before all of the sentences, or one that has the deletions, could be restored.
