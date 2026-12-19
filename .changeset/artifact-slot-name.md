---
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

An Artifact's summary now carries `slot_name`, the name its slot has now, filled when it is read and not stored, so it follows a rename. `artifact_list`, `artifact_get` and `saveslot artifact list` write the slot by name beside its ID. An Artifact whose slot was removed has no `slot_name` and is shown by the slot's ID, as before.
