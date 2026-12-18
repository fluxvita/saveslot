---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-daemon": minor
"@fluxvita/saveslot-client": minor
"@fluxvita/saveslot-cli": minor
---

**The read audit gives each connection's latest reads in one call.** `reads.list` takes `per_connection` (1 to 50): of the reads the other filters keep, each connection's latest n, and the user session's own latest n as one more reader, all newest first. Until now this took one call per connection, so that one busy agent did not push the others out of a page. It is not paged: with `limit` or `cursor` it is `invalid_argument` (`mutually_exclusive`), outside 1 to 50 `invalid_argument` (`malformed`); the result has no `next_cursor`, and `total` is the number of reads given. Over HTTP it is `GET /v1/reads?per_connection=n`; on the command line, `saveslot reads --per-connection n`.
