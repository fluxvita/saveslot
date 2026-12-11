---
"@fluxvita/saveslot-kernel": patch
---

Cancelling a privacy deletion restates an item it brings back whose last block another pending deletion lists: such a block is cleared when that deletion is carried out, so without the restatement a replay from an empty storage stopped at the cancellation once the other deletions were carried out.
