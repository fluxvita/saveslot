---
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-server": patch
---

A request body that nests objects and arrays deeper than 64 levels is refused before it is parsed: over HTTP with `invalid_argument` (`malformed`, an empty `param`), saying the limit; over MCP with a JSON-RPC error (-32600). Before, such a body could be taken for one that is not JSON, or be answered as an internal error. The contract package exports the limit (`MAX_JSON_DEPTH`) and the check (`nestsDeeperThan`).
