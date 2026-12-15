---
"@fluxvita/saveslot-server": minor
---

A `/v1` request body whose bytes are not well-formed UTF-8 is now refused with `invalid_argument` (`malformed`, an empty `param`, the message "the body is not UTF-8"), as the `X-Task-Id` and `Idempotency-Key` headers already are. Before, such bytes were silently replaced with U+FFFD and the request went on, so a write or a Spec could be kept with text other than what was sent. A client that sends its JSON as UTF-8, as JSON requires, sees no change. The bodies of `/mcp` and of the OAuth endpoints are not changed by this.
