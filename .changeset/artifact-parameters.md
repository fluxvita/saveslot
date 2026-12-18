---
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

The Artifact operations now check their parameters as every other operation does, whatever surface sends them (MCP, HTTP, the command line):

- A parameter an operation requires and was not given (`slot`, `spec`, `artifact`, `base_rev`, `to_rev`) is refused as `invalid_argument` (`missing`), not as `malformed` or `not_found`. An update with neither `spec` nor `patch` is `missing` (`spec`); with both, it is still `mutually_exclusive`.
- `slot` is matched by its name without ASCII case, as in every other operation, and an empty `slot` is `malformed` rather than `not_found`.
- `idempotency_key` takes up to 256 characters, counted by code points, and refuses control characters and text that is not well-formed, as the kernel does. Before, it took up to 128 UTF-16 units and refused neither: a key with a control character (a line break, for one) that was accepted before is now refused as `invalid_argument` (`malformed`).
- The request content is hashed in its canonical form (JCS), so the same request with the members of a patch written in another order is the same request. This changes the hash of nearly every request. A request recorded before the upgrade and sent again within its window (24 hours with an `idempotency_key`, the request-key window without one) is still found and replayed: neither refused as `idempotency_key_reuse` nor carried out a second time.
- An unknown `block_type` gives the kinds of block there are (`allowed_values`), and the MCP text points to `artifact_blocks` without `block_type`. MCP and the command line write those kinds as saveslot's own codes, outside the boundary.
