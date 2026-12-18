---
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

When the local service fails to start, the record of why (`run/last-failure.json`, which `saveslot status` and `saveslot doctor` read) is now written before the service stops and releases the home. Before, a service that stopped right after a failed start could release the home first, so the record could be missing.
