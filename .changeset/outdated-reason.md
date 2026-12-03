---
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-server": minor
---

Server mode: a process older than a tenant's storage format, during a rolling update, now answers `unavailable` with the reason `outdated` (no longer `stopping`, which again means only that the service is stopping), `retry_after` 1, and closes the connection (`Connection: close`, on `/v1` and on `/mcp` when a tool call of the request answered so), so that a retry behind a load balancer forwarding by connection may reach a newer process. A client retries after `retry_after`; still `outdated` after a while, an older version is still deployed or the service was rolled back, which is for the operator. The MCP wording says the server is older than the data's storage format and is being replaced. `outdated` is added to the contract's `unavailable` reasons.
