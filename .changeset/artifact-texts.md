---
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

The Artifact texts, over MCP and on the command line, say what they mean:

- A replayed save whose Artifact has moved on since gives the revision the request saved and, apart, the current revision with its token. Before, it put the saved revision next to the current revision's token.
- A save gives its revision and token once, not on two lines. A deletion no longer prints the link of what it deleted, and one revision is written "its one revision".
- `artifact_list` ends its page as every list does, with how many it shows and the next cursor.
- `artifact_get` says which token a change carries (the current revision's), that a health check is of the current revision, whether each earlier revision has the current one's queries, the schema version an evaluation used, and when each insight was written and whether its data has changed since. A query that ran out of time shows `timeout` as SaveSlot's own code.
- A block bound to a column its query does not give lists the columns the query gives.
- On MCP, leftover boundary tags in an Artifact no longer mention a note, which MCP does not take; `artifact_update` reports `mutually_exclusive`, a malformed `base_rev` or `artifact_outdated` before checking for strings shown in part.

Following the decisions on the Artifact tools' texts:

- `artifact_list` over MCP says when each Artifact was last changed, and by whom.
- `artifact_get` (MCP) and `saveslot artifact get` (CLI) say which revision's Spec they show: the one asked for, else the current one.
- Over MCP, `artifact_get` with `params` but without `evaluate` now says that the parameters were not applied. In this version they are still accepted. The CLI already refuses `--param` without `--eval`.
- The Returns lines of `artifact_list`, `artifact_create` and `artifact_update` now name everything the result carries: when and by whom last changed for the list, the link and the warnings for both writes.
