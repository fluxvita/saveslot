---
"@fluxvita/saveslot-cli": minor
"@fluxvita/saveslot-client": minor
"@fluxvita/saveslot": minor
---

The CLI's commands are named "group action" and correspond one to one with the MCP tools: `saveslot record read` and `record sql` (were `query` and `sql`), `history show` and `history as-of <table> [<row or entity>] <point>` (were `history <table> <row>` with `--as-of`), `source find [<words>]` and `source get` (were `sources …`), `slot describe` (was `slot show`), `slot templates` (was `schema templates`), `slot definition [-o <file>]`, `slot change <file>`, `deletion preview`, `deletion apply` and `deletion cancel` (were `delete …`), `channel list` and `channel tables`, and `connection list`, `revoke`, `rename` and `slots` (were `connections …`).

**The old spellings still work in 0.5.x**: each runs as its new command and says the new spelling on standard error. The next minor version removes them, so scripts that use them break then: `query`, `sql`, `sources`, `history <table> <row>`, `slot show`, `schema templates`, `schema get`, `schema draft` (as `slot change` when the document carries a slot ID, `slot create` otherwise), `connections …` and `delete …`.

- `saveslot record write`, `record undo` and `record upsert` take the MCP tool's JSON arguments (`--args '<json>'`, or `--args -` from standard input) and give them to that tool, so the arguments, their checks and the receipt are the tool's. They run only with a connection instance's token in `SAVESLOT_TOKEN`; without it they exit 6 and say to run `saveslot connect shell`. `--json` gives the tool's text and whether it was a refusal.
- `saveslot connect shell --name <name> [--scope …] [--slots …]` issues a connection instance for an Agent that has a shell, prints its token once, and says to set it as that Agent's `SAVESLOT_TOKEN` in the environment the host gives the Agent, not in the user's own login shell.
- The commands only the user session runs (`connect`, `connect shell`, `connection …`, `slot remove`, `policy set`, `reads`, `verify`, `export`, `import`) refuse while `SAVESLOT_TOKEN` is set (exit 6) and say to unset it.
- `saveslot help agent` prints the glossary, the routing table and the numbered rules, from the same source as the server's `instructions`, with the commands written in the CLI's form.
- `--yes` is taken by `setup`, `connect`, `slot remove`, `connection slots`, `connection revoke`, `policy set`, `pending resolve`, `deletion apply`, `deletion cancel`, `export` and `import` only; any other command given it is a usage error.
- `saveslot deletion status` is a usage error in this version.

The client has `toolCall` (one MCP tool on the service's `/mcp`), `channels` and `channelTables`.
