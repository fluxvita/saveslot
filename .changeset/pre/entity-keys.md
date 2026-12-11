---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-store-pglite": minor
"@fluxvita/saveslot-store-postgres": minor
---

Writing by `entity_key` no longer reads every entity of the table. Locating the entity that holds a key, and the `existing_keys` and `similar_keys` a receipt lists, now read a new kernel table of storage format 6, `entity_keys`: one row per entity of a state table that declares `entity_key`, with its key as the store holds it and where it was last written, indexed for a lookup by key and for the latest written keys. The answers are the same as before, in content and order: a key field a pending deletion lists still has no value, an entity none of whose key fields can be read is still left out of the keys listed, and an entity with no cell still comes last.

`apply` keeps the table with `row_origins`; a switch recomputes where each entity was last written (and a rebuilt table's keys in the new version's shape); a removed slot's rows go with its tables. The key values are content: the table is listed among the plaintext residue and the tables the residue clean-up rewrites. Opening a store of format 5 builds the table and fills it in the upgrade to format 6, from `row_origins` and the stored key blocks, retired tables included; replay from an empty store gives the same rows.
