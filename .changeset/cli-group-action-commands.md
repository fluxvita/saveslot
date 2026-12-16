---
"@fluxvita/saveslot-cli": minor
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-client": minor
"@fluxvita/saveslot": minor
---

The CLI's commands are named "group action" and correspond one to one with the MCP tools: `saveslot record read` and `record sql` (were `query` and `sql`), `history show` and `history as-of <table> [<row or entity>] <point>` (were `history <table> <row>` with `--as-of`), `source find [<words>]` and `source get` (were `sources …`), `slot describe` (was `slot show`), `slot templates` (was `schema templates`), `slot definition [-o <file>]`, `slot change <file>`, `deletion preview`, `deletion apply` and `deletion cancel` (were `delete …`), `channel list` and `channel tables`, and `connection list`, `revoke`, `rename` and `slots` (were `connections …`).

**The old spellings still work in 0.5.x**: each runs as its new command and says the new spelling on standard error. The next minor version removes them, so scripts that use them break then: `query`, `sql`, `sources`, `history <table> <row>`, `slot show`, `schema templates`, `schema get`, `schema draft` (as `slot change` when the document carries a slot ID, `slot create` otherwise), `connections …` and `delete …`.

- `saveslot record write`, `record undo` and `record upsert` take the MCP tool's JSON arguments (`--args '<json>'`, or `--args -` from standard input), turned into the contract's `write` by the same code as the tool's, and send it over HTTP; the receipt is written in the CLI's words with its next steps as commands, and `--json` gives the contract's receipt. They run only with a connection instance's token in `SAVESLOT_TOKEN`; without it they exit 6 and say to run `saveslot connect shell`.
- `saveslot connect shell --name <name> [--scope …] [--slots …]` issues a connection instance for an Agent that has a shell, prints its token once, and says to set it as that Agent's `SAVESLOT_TOKEN` in the environment the host gives the Agent, not in the user's own login shell.
- The commands only the user session runs (`connect`, `connect shell`, `connection …`, `slot remove`, `policy set`, `reads`, `verify`, `export`, `import`) refuse while `SAVESLOT_TOKEN` is set (exit 6) and say to unset it.
- `saveslot <group> --help` (and `saveslot <group> <action> --help`) gives, after the group's usage lines, what each of its commands that is an MCP tool's does, in the fixed lines of that tool's description (`Use for:`, `Not for:`, `Effect:`, `Precondition:`, `Returns:`), the tools named as commands.
- `saveslot help agent` prints the glossary, the routing table and the numbered rules, from the same source as the server's `instructions`, with the commands written in the CLI's form.
- `--yes` is taken by `setup`, `connect`, `slot remove`, `connection slots`, `connection revoke`, `policy set`, `pending resolve`, `deletion apply`, `deletion cancel`, `export` and `import` only; any other command given it is a usage error.
- `saveslot deletion status` is a usage error in this version.

The client has `write`, `channels` and `channelTables`. The contract package has the write tools' argument conversion and refusals (`writeToolCall`), which the server's MCP tools use too.
