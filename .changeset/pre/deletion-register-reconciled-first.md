---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot": patch
---

A confirmation of a deletion that failed to commit while the process went on running no longer leaves its entry in the deletion register until the tenant is next opened: the next confirmation, or the next run of due deletions, corrects the register from the log first. Before, a restore made in between could bring back a deletion the user had been told failed beside the one confirmed after it. A deletion that did commit with its answer lost is taken as pending, and one whose process stopped right after the commit is carried out when due without waiting for the tenant to be opened again. Cancelling a deletion is unchanged. When the register holds what the log cannot have reached, a new confirmation is refused with `internal`.
