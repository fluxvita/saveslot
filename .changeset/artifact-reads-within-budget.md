---
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot": patch
---

Over MCP, `artifact_list` and the revisions of `artifact_get` are pages kept to the result budget, as 05 §2 says (`limit` is not exposed; the next page follows by `cursor`). Before, a long list was refused as `too_large` with no way to narrow it but `slot`, and the revisions were never trimmed. The budget is measured as the text is written for the caller, so the local service's `saveslot open /artifacts/…` lines are counted. When an evaluation's rows are cut, the query largest in bytes is cut first, not the one with the most rows, and the hint no longer points to paging with `record_sql`, which MCP does not page: it says to add conditions to the query, or to read the evaluation's whole result through the CLI or HTTP.
