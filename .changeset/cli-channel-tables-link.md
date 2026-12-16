---
"@fluxvita/saveslot-cli": patch
---

`saveslot channel tables` writes each table's `link` ready made, `link {"provider": "channels", "target": "…"}`, as MCP `channel_tables` does, in place of the target alone, so what it shows is copied into a draft's linked table as it is. The provider's name is the deployment's, outside the untrusted boundary; the target stays inside it. A table the service gives no `link` for still shows its target.
