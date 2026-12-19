---
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot": patch
---

When the server's `instructions` do not fit with the slot list's room, the Live boards paragraph is now given as its short line before any entry of the routing table is cut, and the short line is left out only once the whole routing table is gone. Before, the routing table was cut to nothing first: a connection with the Artifact tools and linked tables could keep the whole boards paragraph and no routing entry. Such connections now keep more of the routing table, which helps every choice of a tool; the boards paragraph only helps requests about boards.
