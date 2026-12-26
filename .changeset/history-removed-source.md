---
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
---

A record's history (`history_show`, `saveslot history show`) now marks a source whose deletion has been carried out: "source s_R3 (removed by a deletion)", after a correction's mark when it has one, among the value sources and the operation sources alike. Before, such a source was listed by its ID alone, as if it were still there. Its words are not shown, with `expand_sources` too, and the reason is left to `source_get`.
