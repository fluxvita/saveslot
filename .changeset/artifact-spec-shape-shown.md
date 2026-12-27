---
"@fluxvita/saveslot": minor
---

Over MCP, `artifact_blocks` shows the top level of a Spec: `queries` and `params` as objects keyed by name, with what a query and a parameter take, and `blocks` as an array. Before, it gave only the version and the blocks, and agents writing their first Artifact often sent `queries` as an array. When a Spec has one of these in another shape, the refusal now says which shape it takes, not only `malformed`.
