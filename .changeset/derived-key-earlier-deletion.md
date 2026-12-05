---
"@fluxvita/saveslot-kernel": patch
---

A deletion that empties a derived table's group lists the `key` block holding the group's mapping when the holding write's read set holds a contribution an earlier deletion not withdrawn took away, also when that write came after the earlier deletion. Before, the earlier deletion's reach was taken from the holder's own `checksum`, which an earlier deletion never listed for a write made after it, so the key was left out.

A deletion confirmed before this change keeps its list of positions: when it is carried out, such a key block is not cleared, and the group's mapping stays (a later write to the group uses it again instead of registering it). Its value is not deleted content: the holder was written after the earlier deletion, so that deletion's content was not in what it registered, and what this deletion takes away from the holder's read set was listed as before. Only the spec's listing that errs on the side of more (by table, not by group) is not met there.
