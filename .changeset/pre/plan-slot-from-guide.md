---
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
---

R3 of the agent rules says to plan a new slot from a fitting official guide (`skill_read`), even when only showing the user a plan, rather than draft tables of its own and ask the user to pick. The server's `instructions`, the line that stands in for an empty slot list, `slot_list` with no slots, the host text and the CLI's skill all carry it. With every scope, a provider of linked tables and three slots, the hosted `instructions` now keep the routing table's first six entries instead of seven.
