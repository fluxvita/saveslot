---
"@fluxvita/saveslot-skills": patch
---

The fitness log skill now has the agent look at the sources the person connected with `saveslot_channels` and add their tables to the Slot as linked tables, instead of saying it has no tool for that and sending the person to subscribe the Slot themselves. Sources the person has not connected are given with the address where they connect them (`connect_at`).
