---
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-kernel": patch
---

Over HTTP, a decimal or an integer given as a JSON number in a write's values is stored as written, as 04-contract §1 has always said; since 0.1.0 the body was parsed through a double. A decimal of more than 15 significant digits whose double has fewer, such as `10000000000000001` (stored as `10000000000000000`) or `1.0000000000000001` (stored as `1`), was stored changed with no warning; one whose double kept more digits, and an integer past 2^53 − 1, were refused as `malformed`. The number's text is now kept in the values of `set`, `entity_key` and `external_key` (a quantity's `value` among them) and of a premise's `entity_key`; every other number in the body is read as before. A write without evidence records such a number in its `api_call` source's request as its text, a string. MCP is unchanged: there the host parses the arguments, and a value of more than 15 significant digits is still to be written as a string.
