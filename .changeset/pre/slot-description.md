---
"@fluxvita/saveslot-contract-core": minor
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-cli": minor
---

A slot can carry an optional description: one sentence on what it records and what it does not, written at the slot level of the schema document (`description`, the same rules as a table's description, at most 500 characters, no boundary markers). `catalog` gives it per slot at the `list` level and in the document at the `schema` level; MCP shows it after the slot's time zone, inside the untrusted boundary, and leaves it out of the server's instructions; `saveslot slot list` shows it too. Adding, changing or removing it is a slot-level `change_description`, automatic under the default policy (class `description`). `saveslot_catalog` and `saveslot_schema_draft` say so in their descriptions.

The event format: a `schema.compiled` whose definition has the slot's description, or whose changes have a slot-level `change_description`, is written at `v` = 2 (its definition at `compiler` 2 when it has the description); every other `schema.compiled` stays at `v` = 1 with the bytes it always had. A storage in which a slot's description was written cannot be opened by an earlier version (it stops on `schema.compiled` at `v` = 2). A 0.3.x kernel reports this as an invalid event, `header.v: unknown format version`, and an import it refuses is not reported as `newer_version`: this means a newer version is needed, not that the log is damaged. Going back to an earlier version means restoring a backup taken before the description was written, as with a change of a slot's policy (`slot.policy_set` at `v` = 2).
