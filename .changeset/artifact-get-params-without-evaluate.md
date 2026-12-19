---
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot": minor
---

`artifact.get` refuses parameters (`params` other than an empty object) given without `evaluate` with `invalid_argument` (`malformed`, `param: "params"`), before anything is read, instead of ignoring them. Callers that sent `params` without `evaluate` (MCP `artifact_get`, HTTP `GET /v1/artifacts/{id}?params=…`) are now refused: drop the parameters, or add `evaluate`. Over MCP, the note that the parameters were not applied is gone with it. The CLI already refused `--param` without `--eval`.
