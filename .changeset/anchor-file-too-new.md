---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

In local mode, an anchor file (`control/anchor.json`) of a format newer than this version reads is now refused as written by a newer saveslot, not as damaged: `saveslot start` reports `anchor_too_new` with exit code 5 and says to upgrade, nothing is changed, and `saveslot doctor` says the same and not to repair or delete the file, which holds the deletion register. A file that does not parse, or whose format is missing or not a positive whole number, is still reported as damaged.
