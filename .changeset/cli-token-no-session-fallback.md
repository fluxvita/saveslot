---
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

With `SAVESLOT_TOKEN` set (empty included), `saveslot status` and `saveslot doctor` no longer read the home's user session to ask the local service. What they asked with it (`status`'s pending count and clock; `doctor`'s clock, data scale and the hosts' reads) is not asked, and they say it was not checked and why; the rest is as before.
