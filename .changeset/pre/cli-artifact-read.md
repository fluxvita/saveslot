---
"@fluxvita/saveslot-cli": minor
"@fluxvita/saveslot-client": minor
---

The client has the Artifact operations (`artifacts.catalog`, `list`, `get`, `evaluate`, `health`, `create`, `update`, `restore`, `delete`), an Artifact's parameters going in `get`'s query string as `p.<name>`. The command line reads Artifacts: `saveslot artifact blocks [<block type>]`, `artifact list [--slot s]`, `artifact get <ar_…> [--rev n] [--eval [--param name=value]…]` (its revisions with their tokens, its Spec source, and with `--eval` each query's rows written as `saveslot record sql` writes them) and `artifact health <ar_…>`. What a caller stored (a title, a revision's note, the Spec source, a link, a problem's path, a query's values) is written inside the untrusted boundary, escaped; a revision token, an ID, a health state, a block type and a code stand outside only when they have their shape.
