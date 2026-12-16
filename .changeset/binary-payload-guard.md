---
"@fluxvita/saveslot-schema-core": minor
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-server": minor
---

A write whose `text` field value or evidence segment is a file encoded as base64 is refused with `validation_failed` (`binary_payload`): a `data:…;base64,` URI followed by at least 4,096 base64 characters, or one unbroken base64 run of at least 16,384 characters holding upper case, lower case and digits. Such writes were accepted before. Evidence on `resolve` is refused alike, whether or not the decision writes anything. The text sent over MCP says to write in the field what is read from the file, to quote in evidence only the part of what was said that the record rests on, and to give the file itself as a `file_ref` only with its real `sha256` and size. Tokens, keys, hashes and stretches shorter than these lengths, code and hexadecimal are not refused.
