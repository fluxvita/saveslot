---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-server": minor
---

Privacy deletion by source can be previewed and confirmed over HTTP. `POST /v1/deletions/preview` gives the preview of deleting some source data (`kind: "privacy"`, `sources`) and a `dc_` handle good for 10 minutes, or the same preview again by that handle; any credential that reads may preview, only in the slots it sees. `POST /v1/deletions` confirms what the handle binds (it needs `saveslot.delete`) and answers 202 with the receipt; the same handle again gives the receipt, replayed. A source that is not there or not visible, pending deletion or removed is `not_found` with each one's state. Cancelling within the grace period, erasure on expiry, the MCP tools and the CLI command come later; paging a preview's rows is not provided yet.
