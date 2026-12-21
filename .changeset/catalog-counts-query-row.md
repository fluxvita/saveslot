---
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot": minor
---

`catalog` at the list level takes `counts`: with `true`, each slot gets `counts: {rows, pending}`, the rows of its base tables as the table level's profile counts them and the pending items the caller can see as `pending`'s default list counts them; `GET /v1/slots` and `GET /v1/slots/{slot}` take it too. Each table of the list, and of the table level, carries its `table_id`. `query` takes `row` (event and timeless tables) or `entity` (state tables) to read that one row or entity, with `where` and the other conditions; one that does not exist, is in another table or is revoked gives empty rows, and giving both is `invalid_argument` (`mutually_exclusive`). A derived or linked table refuses them. The MCP tools do not take these parameters.
