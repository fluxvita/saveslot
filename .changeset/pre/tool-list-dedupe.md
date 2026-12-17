---
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot": patch
---

The tool list the server gives an agent is shorter: with the default scopes, 6,821 tokens instead of 6,933. A parameter that several write tools share is now described in full once, on `record_write` or `slot_create`, and the other tools point to it when that tool is listed; this covers `idempotency_key`, `sv` and `evidence`. Two parameter descriptions say the same in fewer words. The server's `instructions` no longer explain `task` in their glossary, since every tool's `task` parameter does; the room this frees brings back the last entry of the routing table for the default scopes. The skill and `saveslot help agent` are unchanged.
