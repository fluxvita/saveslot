---
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot": patch
---

An Artifact operation now takes the `task` it is given, whatever surface sends it (MCP, HTTP with `X-Task-Id`, the command line). Before, the service dropped it: the reads an Artifact made were recorded with no task, so a later write under that task that relied on them for the version last read was refused with `task_mismatch`; two creates of the same Spec under different tasks counted as one request; and a malformed `task` was not refused. It is now checked as every operation's is (`invalid_argument`, `malformed`).
