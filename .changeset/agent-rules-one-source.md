---
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-server": minor
---

The rules an agent is given (the glossary, the routing table and the numbered rules R1 to R8 of the server's `instructions`) have one source, in the contract package (`AGENT_RULES`). Each rule is one entry with its text addressed to the model and its text in the user's own first-person voice side by side; each reference to a tool in either is marked by its name with what the tool does in the user's words beside it. `renderAgentRules` writes the model's voice with the tools' names (`instructions`) or as commands (`saveslot help agent`: `saveslot` and the name with its first `_` a space and every other `_` a `-`), and the user's voice with those words (the host text, which names no tool). The contract package also gives `TOOL_NAMES` and `commandOf`.

R8 of the server's `instructions` now says to hand the user the command, on a server to run where they are logged in, and no longer mentions a client signed in as them. With a provider of linked tables configured, the routing table keeps one entry fewer to leave the slot list its 400 characters.
