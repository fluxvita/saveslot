---
"@fluxvita/saveslot-cli": minor
"@fluxvita/saveslot": minor
---

`saveslot delete cancel <pi_…>` cancels a deletion within its grace period: it asks `y/N` (or nothing with `--yes`; without a terminal and without `--yes`, nothing is done, exit 8) and gives the receipt: each row's new `ver`, or that it does not exist after the cancellation, the writes pending again as before the deletion, the items put back undecided and the derived values recomputed. The same cancellation again gives its receipt again. A deletion's receipt now says how to cancel it, and an item or a refusal blocked by a deletion still pending names `saveslot delete cancel` for each deletion. `saveslot delete status` is not in this version.
