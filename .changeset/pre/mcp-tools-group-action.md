---
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-cli": minor
---

**Breaking for MCP clients: the tools have new names and parameters.** The eleven `saveslot_*` tools are replaced by 22 tools named `group_action`, each doing one thing: `slot_list`, `slot_describe`, `slot_definition`, `record_read`, `record_sql`, `history_show`, `history_as_of`, `history_changes`, `source_find`, `source_get`, `pending_list`, `pending_show`, `deletion_preview`, `record_write`, `record_undo`, `record_upsert`, `pending_resolve`, `slot_create`, `slot_change`, `deletion_apply`, and, where a provider of linked tables is configured, `channel_list` and `channel_tables`. A call by an old name is answered as an unknown tool. What changes for a caller:

- The catalog's `level`, the modes of history and sources, and the list and detail of pending items are tools of their own, with no `level` or `mode` parameter. A deletion is previewed with `deletion_preview`, which takes `sources` only.
- `record_read` takes a stretch of business time as `valid_from` and `valid_to` (open when `valid_to` is left out), not `valid_during`. `history_as_of` takes `as_of` as one string: `#41`, a moment, `read:rd_…` or `task:<label>`; `since` and `until` of `history_changes` take `#41` or a moment, and `since` also `my_last_read`.
- `record_write` takes the premises of its ops at the top level, each with the index of its op (`op`); `{op, clear: true}` clears an op's premises. An undo is `record_undo` (`table`, the row or entity, `undo`, `include_later`), and records from another system are written by their source key with `record_upsert` (`table`, `records: [{key, set, intent, evidence_refs}]`).
- A new slot is created with `slot_create` (its document's `base_version` null) and an existing one changed with `slot_change` (the document `slot_definition` gives).
- `detail` is not listed in this version, which takes only its default.
- Every input schema is in one strict dialect, with no `additionalProperties`, `prefixItems`, type lists or alternatives. A top-level argument a tool does not list is refused with `invalid_argument`; an error names the parameter as the tool names it.

Each description is written in fixed lines (what it does; `Use for:` / `Not for:`; `Effect:`; `Precondition:` on `slot_create`, `slot_change` and `deletion_apply`; `Returns:`), and `slot_create` is no longer marked destructive. The server's instructions give an opening, a glossary, a routing table and numbered rules R1 to R8, among them recording without being asked what bears on an existing slot (R2), within 4,096 characters with the slot list; to make room, the slot list is at most 400 characters (was 460), so fewer slot names are listed before the count of the rest. Receipts, notices and error texts name the new tools. The `## saveslot` text `saveslot connect` and `saveslot snippet` print, and the connecting message, name `slot_list` and `record_write`.
