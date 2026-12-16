---
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-server": patch
---

Over MCP, a refused key of an evidence segment (in `evidence` or `op_evidence`) now says which keys that kind of segment takes there ("A user_message segment takes: kind, text, stated_at."), and a `stated_at` not of its form gives the form with an example ("stated_at is a moment with its seconds and offset, as 2026-12-16T09:00:00+08:00."), so that an agent can correct the call. The contract package gives the keys as `SEGMENT_KEYS`.
