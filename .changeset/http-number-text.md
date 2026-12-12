---
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-kernel": patch
---

Over HTTP, a decimal or an integer given as a JSON number in a write's values is stored as written, as 04-contract §1 has always said; since 0.1.0 the body was parsed through a double. A decimal of more than 15 significant digits whose double has fewer, such as `10000000000000001` (stored as `10000000000000000`) or `1.0000000000000001` (stored as `1`), was stored changed with no warning; one whose double kept more digits, and an integer past 2^53 − 1, were refused as `malformed`. The number's text is now kept in the values of `set`, `entity_key` and `external_key` (a quantity's `value` among them) and of a premise's `entity_key`; every other number in the body is read as before. A write without evidence records such a number in its `api_call` source's request as its text, a string. A write's request key is computed from the numbers' text as written, so one value written two ways (`1.0` and `1`, `1e2` and `100`) gives two request keys: a request sent to 0.4.0 and sent again after the upgrade, with a number not in its shortest form, is taken as a new request. MCP is unchanged: there the host parses the arguments, and a value of more than 15 significant digits is still to be written as a string.
