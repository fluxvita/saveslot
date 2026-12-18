---
"@fluxvita/saveslot-service": patch
---

The Artifact operations now record the reads an Artifact's queries make under the task the call gave. Before, they were recorded without a task, so a write under that task that left out `sv` and relied on the last read was refused with `task_mismatch`, and two Artifact writes under different tasks could share a request key.
