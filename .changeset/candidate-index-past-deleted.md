---
"@fluxvita/saveslot-kernel": patch
---

A write that joins an open conflict item after a privacy deletion removed one of the item's candidates gets a new candidate index. It took the next index past the candidates whose blocks it could read: with the removed candidate's blocks pending deletion or cleared, that was an index the item already used. The candidate that held the index was then no longer offered, in `pending` or to `resolve`, once the deletion had run. The index is now one past the highest the item's events gave (09-event-format §5.8: the index is the candidate number, and a candidate a deletion removed keeps its index).
