---
"@fluxvita/saveslot-server": patch
---

The server's `instructions` now build the slot list first and give the paragraphs before it what the list leaves. Before, those paragraphs always left the list its full cap, even when a user had a few slots, so the longest credentials lost the routing table: the hosted default (every scope, a provider of linked tables) kept none of its 8 entries. With three slots it now keeps 7, and the Live boards paragraph is cut to its short line only when the room is needed. The slot list itself is unchanged, and the routing table a user sees can shrink as they add slots, down to what it is today once the list is near its cap.
