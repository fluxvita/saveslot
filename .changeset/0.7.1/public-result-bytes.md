---
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-server": patch
---

Visits to a public link with a large page no longer slow down everybody else's requests. The result was written as JSON again for every visit; it is now written once and kept so, and the 64 MiB a process keeps are what they take in memory.
