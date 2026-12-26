---
"@fluxvita/saveslot-ui": patch
"@fluxvita/saveslot-artifact": patch
"@fluxvita/saveslot": patch
---

A table cell of an Artifact is drawn in the color of its tone again: with `tone_column`, `good`, `warn` and `bad` only made the text bold. The block catalog and the JSON Schema of the table block now name the three values.

The time at the head of an Artifact page reads "Queried …" instead of "Data as of …". It is when the queries ran; the data may have been written long before.
