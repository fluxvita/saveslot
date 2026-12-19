# @fluxvita/saveslot-client

**Internal package of SaveSlot.** It is published only because `@fluxvita/saveslot` depends on it, at the same
version. Its interface is not promised to be stable on its own and may change in any release. To use SaveSlot,
install `@fluxvita/saveslot`.

HTTP client for the SaveSlot contract.

## Under load

The client paces itself, so that an app built on it needs no layer of its own for this.

| The service answers | The client |
|---|---|
| 429 `rate_limited` with `Retry-After` | Waits that long and sends the same request again (same body, `Idempotency-Key` and `X-Task-Id`), up to `retries` times (default 3). |
| 503 `unavailable` with `Retry-After` | The same. |
| 429 without `Retry-After` | Sends it again after a short backoff: 0.5 s, then 1 s, then 2 s. |
| 503 without `Retry-After` | Throws at once: the service gives `Retry-After` whenever trying again can succeed. |
| A `Retry-After` longer than 30 s (`MAX_RETRY_WAIT_MS`) | Throws at once, without waiting: when to try again is the caller's. |
| `unknown_table` or `unknown_field` | Throws, and remembers the request: the same request (method, path, query and body) is not sent again by this client, which throws the same error at once. It forgets after a minute (`REFUSED_FOR_MS`), so a table or field made known another way (a draft confirmed elsewhere, a table created through another client, a wider slot range) is seen within it; and at once when it changes a schema itself (`schemaDraft`, `resolve`). |

When the tries are used up, the last answer is thrown as a `ContractCallError`; its `retryAfterMs` is the
answer's `Retry-After` in milliseconds. Nothing else is sent again: an error of another kind, or a connection that
broke, which may have done the request. `import` is never sent again, since its body is read once, as it is sent.

`createClient({ ..., retries: 0 })` sends each request once.
