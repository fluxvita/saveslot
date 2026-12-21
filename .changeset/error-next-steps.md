---
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot": patch
---

MCP refusals give one next step. A reason that has its own next step, such as `candidate_required` ("ask the user which one") or `insert_with_external_key` ("use record_upsert"), is no longer followed by the general "check the parameter named, and send the request again". `not_found` now says where to find what was not found, by what it was: `pending_list` for an item, `source_find` for a source, `slot_definition` for a draft, `channel_list`, `artifact_list` and `artifact_get` for a channel, an Artifact and a revision; a row or an entity is still located again with `record_read`. A tool called without a parameter it requires is refused with `invalid_argument` (`missing`) for every tool: `pending_show` without `id` used to list the open items instead.
