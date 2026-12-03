---
"@fluxvita/saveslot-server": patch
---

Over MCP, every enum parameter in `tools/list` now states `"type": "string"`, nested ones included (the `where` operator, the `order` direction, an evidence segment's `kind`, a write op's `intent`), so that hosts and directories that read a parameter's type no longer see these parameters as untyped.
