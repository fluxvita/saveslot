---
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-contract-core": minor
"@fluxvita/saveslot-daemon": minor
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-service": minor
---

A server can be given a provider of linked tables: `SAVESLOT_LINKED_PROVIDER_URL` and `SAVESLOT_LINKED_PROVIDER_KEY_FILE`, set together or not at all; one provider, named `channels`. The server calls it over the internal HTTP interface: the key on every request, a 5-second wait, its capabilities asked once and kept 10 minutes, every answer read by its shape. A key the provider refuses stops the server's start (exit code 5) and is `internal` afterwards. Schema drafts with linked tables use it. `channels.list` and `channels.tables` (`GET /v1/channels`, `GET /v1/channels/{channel}/tables`; `saveslot.read`, a range of every slot) give the account's channels and a channel's tables, each with the linked tables that already point to it, marked `newer` when the source's structure moved on. MCP has them as `saveslot_channels`, listed where a provider is configured. No provider configured is `unavailable` (`linked_not_configured`); not reached or too old, `linked_unreachable` / `linked_unsupported`; a channel the provider does not have, `not_found` (`channel`).
