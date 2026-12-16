---
"@fluxvita/saveslot-schema-core": patch
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-server": patch
---

A write whose `text` field value or evidence segment is a file encoded as base64 is refused with `validation_failed` (`binary_payload`): a `data:…;base64,` URI followed by at least 4,096 base64 characters, or one unbroken base64 run of at least 16,384 characters holding upper case, lower case and digits. Such writes were accepted before. The text sent over MCP says to give the file as a `file_ref` evidence segment, and, for evidence, to quote only the part of what was said that the record rests on. Tokens, keys, hashes, code, hexadecimal and a short stretch inside a long text are not refused.
