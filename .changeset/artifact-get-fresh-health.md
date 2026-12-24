---
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot": patch
---

An `artifact.get` with `check` or `evaluate` gives in its summary (`artifact.health`) the health it has just worked out, not the one stored before the call. The two could contradict each other in one answer, such as `broken` in the summary beside `health: "ok"`, until the next call.
