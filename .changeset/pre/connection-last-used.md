---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-cli": minor
"@fluxvita/saveslot": minor
---

`connections.list` gives each connection's `last_used_at`: the later of the recorded instant of its last operation in the log and the instant of its last read record (reads made for an Artifact, its evaluation and trial run, included), worked out when listed; nothing is written when a request is authenticated. The self-check of `saveslot connect`, a connection's revocation of itself, requests refused, calls that read no data (such as MCP's `tools/list`) and `activity` do not count; a revoked or disabled connection keeps its last use. Only read records still kept count, so after a whole slot's deletion or an import a connection that was used can be listed without it. In local mode a read counts once the read buffer is flushed, so it can lag by up to one flush interval. `saveslot connection list` shows it as "last used". Storage format 8 adds an index of the log's head events by actor for it, built from the log when a store of format 7 is upgraded.
