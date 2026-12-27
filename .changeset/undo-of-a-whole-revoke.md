---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

Where the slot policy asks the user to confirm an undo of what another app wrote (`undo_revoke_others: user_confirms`), undoing another app's revoke of a whole entity in a table of values over time failed with an internal error and recorded nothing. It now waits for the user's confirmation, as the undo of a revoke of some days did. What such an undo shows it would fill is now, for each field, only the days on which the field gets a value back: a field that never had a value is no longer listed, nor are days that another write has filled since. When other writes have left such an undo nothing to give back, it is now closed; before, it stayed open and confirming it failed with an internal error.
