---
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": minor
---

MCP has the six Artifact tools: `artifact_blocks`, `artifact_list`, `artifact_get`, `artifact_create`, `artifact_update` and `artifact_delete`. They are listed only to a connection with `saveslot.artifact`, the three reads too. The scope is issued as any scope is: on the command line when asked for, and over OAuth when a client asks for it or for no scope, the authorization page preselecting it, labelled "Make, change and delete live boards and reports". The six tools' descriptions and input schemas take at most 1,000 tokens together. A Spec, a JSON Patch and an evaluation's parameters are given as JSON text, and a Spec's text is stored as it was sent. `artifact_get` gives the Spec whole inside one untrusted boundary, and an evaluation's queries as `record_sql` gives its rows, cut one by one at the result limit. A deletion's preview and receipt, and a schema change's receipt, name the boards they touch. With `saveslot.artifact` the server's instructions say when to make a board, in one short line where the paragraph would not fit, and not at all only where that would not fit either. `artifact_list` and `artifact_get` take no `limit`, `artifact_update` and `artifact_delete` no `idempotency_key`, and `artifact_create` and `artifact_update` no `note` over MCP. `saveslot <command> --help` shows the Artifact commands' lines.
