---
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot": patch
---

Over HTTP, the nine Artifact operations (`artifact.catalog`, `list`, `get`, `evaluate`, `health`, `create`, `update`, `restore`, `delete`) now refuse a parameter they do not take with `invalid_argument` (`malformed`), naming it in `param`, as every other operation and the same operations over MCP already do. Before, they ignored it, so a misspelled optional parameter (a `slot` filter or a `limit`, say) gave a result that did not do what was asked. A caller that sent an extra key to one of them now gets that error instead of a result; drop the key. 04-contract states the rule for every operation.
