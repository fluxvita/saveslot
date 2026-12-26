---
"@fluxvita/saveslot-kernel": patch
---

A deletion's preview and receipt give `gaps_opened` on a state table: each stretch of an entity that had a value before the deletion and has none after, with its cause: `revocation_extended` only where a revoke covers it because this deletion extended the revoke there, `required_field_removed` otherwise (also where a revoke covered it already and the deletion takes away the write filling that hole). An entity deleted as a whole gives none; its outcome says it. It was never given, so the texts of `deletion_preview`, `deletion_apply` and `saveslot deletion preview` did not say which stretches will have no value. It is worked out in the preview and the receipt, and not stored in the deletion's event.
