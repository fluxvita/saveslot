---
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-cli": minor
"@fluxvita/saveslot": minor
---

An `internal` error now says when the call certainly changed nothing: `reason: "not_applied"`. It is given to a read, a `write` or a `schema_draft` that committed no write to its tenant's storage before the error, none of them with its COMMIT's outcome unknown. Over MCP such an error says the call changed nothing, instead of asking the agent to read the state back before sending it again. Without the reason, whether the call took effect is still not known: a COMMIT that went unanswered, a write committed before the error, or an operation that also writes outside the tenant's storage.
