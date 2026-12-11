---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-server": minor
---

Privacy deletion by source can be previewed and confirmed over HTTP. `POST /v1/deletions/preview` gives the preview of deleting some source data (`kind: "privacy"`, `sources`) and a `dc_` handle good for 10 minutes, or the same preview again by that handle; any credential that reads may preview, only in the slots it sees. `POST /v1/deletions` confirms what the handle binds (it needs `saveslot.delete`) and answers 202 with the receipt; the same handle again gives the receipt, replayed. The handle binds no caller: an agent may preview and the user confirm; a caller that does not see what it binds is answered as for a handle never given. `delete` takes a task and an idempotency key. The preview and the receipt list what the deletion does not delete, and the receipt the metadata it keeps. The consent page labels the delete scope "Delete records", without saying it takes effect later. A source that is not there or not visible, pending deletion or removed is `not_found` with each one's state. Cancelling within the grace period, erasure on expiry, the MCP tools and the CLI command come later; paging a preview's rows is not provided yet.
