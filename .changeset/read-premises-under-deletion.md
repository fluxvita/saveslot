---
"@fluxvita/saveslot-contract-core": minor
"@fluxvita/saveslot-kernel": minor
---

This version reads what a later version will record when a deletion touches the premises of other writes; it writes none of it, and still refuses such a deletion. It replays a deletion that lists the date range of a premise, its cancellation and its being carried out, and a `premise.changed` that says which earlier operation a mark goes back to. These events belong to event format version 5: 0.6 refuses an export that holds one.
