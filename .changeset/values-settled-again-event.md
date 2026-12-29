---
"@fluxvita/saveslot-contract-core": minor
"@fluxvita/saveslot-kernel": minor
---

The log has a new event, `values.resettled` (its `v` is 5, in event format version 5), with the version intent `values_repair`: rows and derived groups whose stored values are not what their contributions give are settled again from those contributions, under the user who confirmed it. This version reads and replays the event, and writes it when `saveslot verify --repair` is confirmed. An export file that holds one is refused by 0.6 and earlier when they read its manifest. `activity` lists such an operation under the kind `write`.
