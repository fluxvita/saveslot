---
"@fluxvita/saveslot-skills": patch
---

The fitness log skill now has the agent look at the sources the person connected with `saveslot_channels` and add their tables to the Slot as linked tables, instead of saying it has no tool for that and sending the person to subscribe the Slot themselves. Sources the person has not connected are given with the address where they connect them (`connect_at`).

Until `saveslot_channels` gives each table's `link` in its output, the skill tells the agent how to write it (`provider` is always `channels`, `target` as listed); this wording is temporary and goes once the tool gives the `link`. After adding linked tables, the agent reads them before telling the person which sources it can read, instead of saying they are all in.
