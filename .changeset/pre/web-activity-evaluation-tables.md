---
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot": minor
---

A web session may call `activity`, its feed and tables modes, read only, and its long poll through `/web/activity` and `/web/slots/{slot}/activity/tables`, so the viewer's open Artifact pages can refresh when the data changes instead of querying again at a fixed interval. Its waiter counts among the user's sessions, as the command line's `--follow` does. An Artifact's evaluation now gives `tables`: the IDs of the tables its queries that succeeded read, as their analysis bound them, linked tables included, each once; the viewer compares them with an `activity` entry's tables to tell whether a write concerns the Artifact, and a renamed table still matches. Connections are given `tables` too: they say which tables the Artifact's own queries read, and nothing of when writes happen.
