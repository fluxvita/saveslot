---
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-server": patch
---

The rules an agent is given (the glossary, the routing table and the numbered rules R1 to R8 of the server's `instructions`) have one source, in the contract package (`AGENT_RULES`), where each reference to a tool is marked by its name with what the tool does in the user's words beside it. `renderAgentRules` writes them in three voices: by the tools' names (`instructions`), as commands (`saveslot help agent`: `saveslot` and the name with its first `_` a space and every other `_` a `-`), or as those words (the host text, which names no tool). The contract package also gives `TOOL_NAMES` and `commandOf`. The server's `instructions` are unchanged.
