---
"@fluxvita/saveslot-kernel": patch
---

`sources` takes `task`, as the other reads do: a call that passed it was refused with `task: malformed`, though the parameter is listed for the tool. The read is recorded under that task.
