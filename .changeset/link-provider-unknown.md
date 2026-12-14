---
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-cli": minor
"@fluxvita/saveslot": minor
---

A schema draft whose linked table names a provider the deployment does not configure, while it configures another, is refused with `validation_failed` and the new detail code `link_provider_unknown` at `tables/<i>/link/provider`, carrying `providers`, the names configured (`channels` in this version). Before, it was answered `unavailable` `linked_not_configured`, which read as a service not ready and gave no `path`. A deployment with no provider at all still answers `unavailable` `linked_not_configured`, and so does a registered linked table whose provider is no longer configured, read or refreshed. The MCP text of the new detail names the configured names and says to copy each table's `link` as `channel_tables` gives it; `linked_not_configured` now says the provider needed is not configured (none at all, or a registered table's gone), and that it is for whoever runs the saveslot to set it up. `LinkedProviders`, which a deployment gives the kernel, carries the names configured (built with `linkedProviders`).
