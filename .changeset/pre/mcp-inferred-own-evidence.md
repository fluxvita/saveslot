---
"@fluxvita/saveslot-server": patch
---

`record_write`'s `op_evidence` says that an inferred value takes its own `agent_note` there, not the user's words, where `evidence_refs` said only "Inferred: its own `agent_note`." without naming where it goes. An agent that writes a value it estimated beside one the user stated now has the place to put the estimate's own evidence, so the estimate does not cite the user's sentence about something else.
