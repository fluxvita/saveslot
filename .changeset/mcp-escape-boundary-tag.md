---
"@fluxvita/saveslot-server": patch
---

The MCP renderer now escapes a `<` that would begin a boundary tag (`<untrusted-data-` or `</untrusted-data-`, whatever the number) and a `<` that ends a string, as `\u{003C}` in the text and `\u003c` in JSON as written (tables and `level: "schema"`). A stored value can no longer hold text shaped like a boundary tag; the CLI already escaped the same `<`.
