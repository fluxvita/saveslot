---
"@fluxvita/saveslot-kernel": minor
---

A privacy deletion on a base table a derived table reads is no longer refused (`derived`). Its confirmation appends a derived write for every partition an affected row falls in before or after, its result changed or not, and lists the derived blocks the deleted content reaches: the `key` holding the mapping of a group it empties, and each `checksum` (and `key` no longer holding its mapping) whose read set holds a contribution it deletes. A group it empties that has rows again in the grace period keeps its partition, registered again. The preview gives the derived values it changes (`totals.derived`) and the text-keyed groups it empties (`group_keys_cleared`); worked out by a trial of the confirmation rolled back, so such a preview waits behind the tenant's writes; the receipt lists the derived values changed. A derived result changed since the preview makes the confirmation `preview_outdated`.
