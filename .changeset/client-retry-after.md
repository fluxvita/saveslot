---
"@fluxvita/saveslot-client": minor
---

The client paces itself under load. A request answered 429 `rate_limited`, or 503 `unavailable` with `Retry-After`, is sent again once its `Retry-After` has passed, up to three times by default (the `retries` option; 0 sends each request once); a 429 without `Retry-After` after a short backoff. A `Retry-After` longer than 30 seconds is not waited out, and the answer is thrown at once. A request refused with `unknown_table` or `unknown_field` is not sent again unchanged by the same client, which throws the same refusal at once, for a minute at most and until it changes a schema itself (`schemaDraft`, `resolve`). `ContractCallError` carries the answer's `Retry-After` as `retryAfterMs`.
