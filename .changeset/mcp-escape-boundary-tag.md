---
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
---

The MCP renderer and the CLI now escape a `<` that a model could read as the start of a boundary tag: one followed, after compatibility normalization (NFKC), ignoring case, ASCII spaces and invisible characters such as zero-width joiners, by `untrusted-data` or `/untrusted-data` (with or without a dash and number), or followed by the start of that name where the string ends. MCP writes it as `\u{003C}` in text and `\u003c` in JSON. The CLI writes it as `<U+003C>`, and its `--json` output now also writes it as `\u003c`. Full-width `＜` (U+FF1C) and small `﹤` (U+FE64) are now always escaped by MCP, as the CLI already did. Other text with `<` is shown unchanged.
