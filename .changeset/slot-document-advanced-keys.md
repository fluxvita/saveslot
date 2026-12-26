---
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot": patch
---

The built-in guide `slot-document` (read with `skill_read`, or `saveslot skill read slot-document`) now teaches the schema document's advanced keys, one line each: `external_key`, a state table's `granularity: "instant"`, a field's `min` / `max` and `scale` / `rounding`, `duplicate_keys`, `together`, and where a linked table's shape is given. Before, an agent had no way to learn them from the tools. The guide stays at most 5,000 bytes.
