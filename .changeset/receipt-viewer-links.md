---
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-cli": minor
"@fluxvita/saveslot": minor
---

Write receipts and schema draft receipts carry an optional `link` to the viewer's page of what they touched: `slot_create` and `slot_change` link to the slot; `record_write`, `record_undo` and `record_upsert` link to the record when they touched one row or entity, otherwise to the table, otherwise to the slot. MCP and the CLI write it on one line after the first, outside the untrusted boundary, and in local mode, which gives no `link` but the page's address as `path`, write `saveslot open <path>`. A link is built from the configuration and IDs only, never from a name or stored text. A new setting, `SAVESLOT_VIEWER_URL`, checked at start against the shape the surfaces take, gives the base of the viewer's page addresses for a front end of the deployment's own; without it, links use `SAVESLOT_WEB_ORIGIN` when the viewer is on, and there are none when it is off. It is one of the settings every process shares.
