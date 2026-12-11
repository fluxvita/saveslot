---
"@fluxvita/saveslot-contract-core": minor
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-client": minor
"@fluxvita/saveslot-cli": minor
"@fluxvita/saveslot": minor
---

A connection's slot range can be changed after it is issued, without a new authorization or token, for connections made through OAuth and for static tokens alike. A user session calls `connections.update` with `slots` (slot names or IDs, or `"all"`) instead of `name`, one of the two per call; over HTTP, `PATCH /v1/connections/{id}` with `{"slots": [...]}` or `{"slots": "all"}`; on the command line, `saveslot connections slots <name or ID>` with a comma list that replaces the range, `--add` and `--remove`, or `--all`, showing the slots added and taken away before it asks. The scopes do not change. The new range applies from the connection's next request: slots taken away are then out of its range everywhere, and a list moved to "all" may create slots again. The same range as now records nothing; a revoked or disabled connection is refused (`invalid_argument`, `connection_inactive`), and a connection cannot change its own range.

The change is recorded as a new event type, `principal.scope_changed` (`v` = 1), carrying the connection's whole new state. Its actor is the user principal, or `system` with trigger `restore`, the writing a restore uses to put back the range a connection last had; only that writing may leave the range empty. A log that has one cannot be replayed, verified or imported by an earlier version: the earlier kernel stops on the unknown event type and, since a type it does not know cannot be told from damage, reports it as an invalid event (an import is refused as unrecognized, `verify --replay` finds an invalid event), not as a file from a newer saveslot. Use this version or later to open or import such a log.

A page cursor is bound to the caller's range as stored: a later page after the range changed is refused with `handle_expired` (`scope_changed`); a cursor issued before this version carries no range and is refused with `handle_expired` (`format_changed`), whether or not the range changed. A write sent again under the same request key after its slot left the caller's range is refused as `unknown_table` instead of being replayed or written into another slot with a table of that name; a `resolve` sent again on an item now out of range is `not_found`; a `dc_` whose slot is now out of range is answered as one the service never gave, also when it was confirmed already.
