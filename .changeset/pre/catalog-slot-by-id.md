---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

`slot_list` and `slot_definition` (and `saveslot slot list`, `saveslot slot definition`, `GET /v1/slots/{slot}` and `GET /v1/slots/{slot}/schema`) now take a slot's ID (`sl_…`) as well as its name, as `source_find` and `pending_list` already do. A string of the shape of a slot ID is looked up as an ID, never as a name.
