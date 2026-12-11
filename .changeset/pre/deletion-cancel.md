---
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-service": minor
---

A privacy deletion can be cancelled within its grace period: `resolve` with `decision: "cancel"` on the deletion's ID (over HTTP `POST /v1/pending/{id}/resolution`), which needs `saveslot.delete`; `item_ver` is not needed. The rows it touched read again as without it, its sources are present again, the items it superseded are put back undecided, the awaiting items it opened are superseded, and the candidates it took out of open items come back; derived tables are refreshed. The receipt's `cancelled` gives each row's new `ver` (none for a row that does not exist after it), the writes going back to how they stood, the items put back and the derived values changed; the same request again gives it replayed, rebuilt from the log, the writes turned back and the derived values left out (`omitted`). Past the grace period it is `item_closed` (`expired`). A cancellation is refused as a whole, recording nothing, when an affected row was written or decided on after the deletion, and in the other cases 07-scope-v1 §7 lists. A credential without `saveslot.delete` resolving a deletion item now gets `insufficient_scope`.
