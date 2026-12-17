---
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-cli": patch
---

**The MCP tools' descriptions in one source for the server and the CLI's `--help`.** The descriptions are now in `@fluxvita/saveslot-contract` (`TOOL_DESCRIPTIONS`, `composeDescription`, `commandHelp`), each reference to a tool marked as the agent rules' are, written as the tool's name on MCP and as its command in `--help`. The server's tool list is unchanged, byte for byte. The CLI's per-command `--help` no longer keeps a copy of its own, and now says what the tools say where its copy had fallen behind: the page size of long results, flagged records among pending items, `slot create`'s precondition, the write commands' effect, `channel list`, and `artifact update`'s note on restoring. Where a command takes an argument differently from its tool (`artifact blocks`, `artifact get`, `artifact delete`), `--help` keeps the command line's own words.
