---
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-service": minor
---

A `deletion` item can be read: `pending` by its ID and `GET /v1/deletions/{id}` give its detail (open with `cancel` in its grace period; past its expiry and not carried out, open with no decision and `overdue`; resolved once cancelled, with who and when, or carried out, with the tombstone's seq, time and reason; its version moving with what closed it; its states as the receipt gives them), and the `pending` list gives deletion items with the other items, longest pending first, `overdue` among them. A deletion item is visible only to a caller that sees every table of its slot. `DeletionDetail` gains `overdue`. In the contract, `DeleteResult.states` is always given, and `DeleteResult.omitted` may name `derived_values`.

A resent confirmation of a deletion and a deletion item count `totals.derived` as the derived writes of the confirmation, one for each derived partition (a resent confirmation also `derived_total`, with `derived` empty and `derived_values` in `omitted` when there are any): the values a derived write changed are not in the log, so the first receipt's count of derived values changed cannot be rebuilt. The two counts are not directly comparable.
