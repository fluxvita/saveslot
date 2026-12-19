---
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

The command line now gives the next step MCP gives for refusals it left without one: an unknown field points to `saveslot slot describe`; a schema document refused points to how one is written (`saveslot skill read slot-document`), or, when the slot's name is taken, to another name or `saveslot slot change` on that slot (its document: `saveslot slot definition`); a slot not found points to `saveslot slot list`, a skill not found to `saveslot skill read` without an id, and a skill's file not found to that skill's guide (`saveslot skill read <id>`).
