---
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-contract-core": minor
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-schema-core": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-service": minor
---

A schema draft can declare a linked table (`kind: "linked"`, with `link: {provider, target}`): a table whose definition is in the log and whose rows a provider of linked tables keeps. The draft gives its name, description, aliases and link; the provider resolves the target to its fields and time when the draft is submitted, outside the write transaction, and the table is compiled from that resolution. A draft writing its time, fields or a write-side key is refused (`validation_failed`, `linked_structure`), as is a `ref` to it (`key_not_applicable`). A linked table can be added (`add_table`), dropped (`drop_table`, always to be confirmed), re-pointed (`change_link_target`: fields kept by name keep their IDs, applied by itself only when every field stays with its type and unit) and have its description and aliases changed; the document `catalog` gives, submitted again, is no change. Adding or re-pointing one needs a credential whose range is every slot (`insufficient_scope`, `all_slots`). With no provider configured it is `unavailable` (`linked_not_configured`); a provider not reached or too old is `linked_unreachable` / `linked_unsupported`; a target it does not have is `link_target_not_found`, a refusal of its own `link_refused` with its reason as outside text; what it gives back that cannot be compiled is `internal`. A definition with a linked table is `compiler` 3 and its `schema.compiled` event `v` 3, which an older version stops at. Reading a linked table's rows, and the server's provider, come later.
