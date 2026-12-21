---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

Sources and history reads say what is so:

- `sources` `get` with an `id` not of a source ID's shape is refused with `invalid_argument` (`malformed`), as other IDs are; one of that shape that is not there or not visible is `not_found` (`source`) as before.
- `source_find` and `saveslot source find` give the count on the first line with the total when it differs ("20 of 340 sources"), and ", latest first" when another page follows; never "the latest n", which a later page is not.
- Over MCP, a page of which not even the first entry fits no longer names `limit` (it takes at least one); a `history_show`, `history_as_of` or `history_changes` left with nothing to narrow says to make the same read on the command line or over HTTP.
