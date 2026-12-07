---
"@fluxvita/saveslot-contract": minor
---

`@fluxvita/saveslot-contract/linked-provider` gives the internal HTTP interface between saveslot and a provider of linked tables, interface version 1: a JSON Schema for each call's request and answer (`capabilities`, `resolve`, `read`, `catalog`, `channels`, `channel_tables`), a check of a value against them, and `checkLinkedProvider`, which runs the interface's conformance cases against a provider at any base URL, using only `fetch`, and reports what does not hold. A provider that keeps to the interface, for tests, is `@fluxvita/saveslot-contract/linked-provider/fake` (not in the published package). saveslot does not call a provider yet.
