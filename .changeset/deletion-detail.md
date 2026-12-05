---
"@fluxvita/saveslot-kernel": minor
---

A resent confirmation of a deletion counts `totals.derived` and `derived_total` as the derived writes of the confirmation, one for each derived partition, with `derived` empty and `derived_values` in `omitted` when there are any: the values a derived write changed are not in the log, so the first receipt's count of derived values changed cannot be rebuilt. The two counts are not directly comparable.
