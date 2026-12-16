---
"@fluxvita/saveslot-contract-core": minor
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-daemon": minor
"@fluxvita/saveslot-client": minor
"@fluxvita/saveslot-cli": minor
---

**Agents find saveslot's official skills over MCP.** An agent in a host with no skill installed can now find the official skills, the guides for keeping one kind of record, with the MCP tool `skill_read`. Without an `id` it lists them, each with when to use it, and ends with a line saying to draft a slot as usual when none fits. With an `id` it reads that skill's guide, or a file the guide names (`file`). The tool is listed to a connection with `saveslot.schema`, where `slot_create` is, and `slot_create`'s description points to it. The skills are the ones this version depends on (`@fluxvita/saveslot-skills`, `^0.2.0`), so they name this version's tools; their text is saveslot's own and is given outside the untrusted boundary when it matches what was released.

The read operation `skills` gives the same over HTTP (`GET /v1/skills`, `GET /v1/skills/{id}` with `file`) to any credential with `saveslot.read`. It reads no data of the tenant and records nothing in the read_log; an unknown skill or file is `not_found` (`skill`, `skill_file`). The command line reads them with `saveslot skill read [<id>] [--file <path>]`. A server-mode deployment can hide skills by id with `SAVESLOT_HIDDEN_SKILLS`.

To make room in the default tool list (still at most 6,570 tokens), repeated parameter texts are shorter: `task` ("Task label for all its calls; never user words or data."), `cursor`, the history tools' `row`, and the result-limit line of the tools that page by cursor ("Pages past 36,000 bytes: …"); `limit` no longer states its default (the contract's still applies, and over MCP the result budget may show fewer).
