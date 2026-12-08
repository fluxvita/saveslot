---
"@fluxvita/saveslot-kernel": patch
---

A privacy deletion now lists a derived group's key block when the group was already empty before it: emptied by a revoke, a correction into another group, or an earlier deletion that rightly kept the key. The holding key block is listed by the first deletion after which the group has no rows, that takes away a contribution on a table the holder reads (at any position), and whose holder's own read set holds a contribution deleted, by it or by an earlier deletion not withdrawn; one already listed by a deletion not withdrawn is not listed again. Before, only the deletion that emptied the group could list it, so the key stayed readable and not pending. The preview's `group_keys_cleared` counts these groups too. Deletions already in a log are not changed: their positions are read from their events, not worked out again.
