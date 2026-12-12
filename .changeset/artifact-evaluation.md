---
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-contract-core": minor
"@fluxvita/saveslot-artifact": minor
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot-daemon": patch
---

Artifacts can be read and evaluated. The service answers `artifact.catalog`, `artifact.list`, `artifact.get` (with `evaluate` and `check`), `artifact.evaluate` and `artifact.health`; they need `saveslot.read`, and no surface serves them yet. An evaluation runs each query of the Spec once, as the caller, with the visible range narrowed to the Artifact's slot, at one instant; parameters are checked and their date ranges taken in the slot's time zone (`this_week`, `this_month` and `this_year` are the whole calendar period). A query that fails fails alone; queries not reached within the evaluation's budget are `skipped`; the response is cut at 4 MiB from the later queries. The budget is provisional: 3 seconds a query, 10 seconds an evaluation in server mode and 5 in local mode. Each result carries an `etag`: the owner's from the write position (nothing run when nothing changed), a connection's from the result; checks with `if_none_match` are at least 30 seconds apart. An `insight` shows when it was written, and to the owner whether the data moved since. A connection sees only the Artifacts of slots in its range and not removed, and what it cannot see is `not_found`. The contract gains the types of Artifact operations, their error and detail codes, and the Artifact warnings.
