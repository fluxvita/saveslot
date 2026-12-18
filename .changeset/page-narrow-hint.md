---
"@fluxvita/saveslot-server": patch
---

Over MCP, the last line of a page no longer suggests narrowing by "a date range, fewer fields" where the tool takes neither (`pending_list`, `slot_list`, `history_show`). It now names what that tool can be narrowed by, the same parameters a refusal for size names; a page of `history_changes` names its span of operations (`since`, `until`). `valid_at` is suggested only for a state table, which takes it, and `expand_sources: false` only when the evidence text is shown. A refusal for a list of sources now says `kind` and the date range in words.
