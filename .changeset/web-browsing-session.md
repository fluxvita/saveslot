---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot": minor
---

A web session may browse and take the steps that need a person: `catalog`, `query`, `history`, `sources`, `pending`, `reads.list`, `connections.list`, `resolve`, `deletion_preview` and `delete` on `/web`. It is refused, as an operation outside its set and before any idempotency record is looked up, a decision in an item's `user_session_only` (which its `decisions` do not list) and a whole slot's deletion. In server mode an item's details read by a web session carry `confirm_url` when `user_session_only` is not empty, the viewer recorded as its issuer. A web session's reads leave no read record and are no basis for any fallback: a write or a resolution without `ver`, `sv` or `item_ver`, and `since: "my_last_read"`, answer `read_first`; a write it makes does not count as having read the items it meets; and it is given no `schema_updated`. The read audit, a timeline's readers and history's `as_of` by read or task read the read records as before. Reads over `/v1`, MCP and the confirmation page are recorded whatever a request carries.
