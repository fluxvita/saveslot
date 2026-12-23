---
"@fluxvita/saveslot": minor
---

The web viewer adds read-only data browsing, pending item review, and source-based privacy deletion pages:

- **Table records and row details**: read-only record tables with declared-field filters (`where`), column sorting (`order`), cursor pagination, all 13 `Marks` and 5 `InputMarks` badges linked to `/pending/{item_id}`, single-record pages (`/slots/{slot_id}/tables/{table_id}/rows/{id}`) with `history.timeline` and `history.as_of` snapshots, a source detail drawer (`/web/sources/{id}`), and manual-refresh activity banners backed by `/web/activity` long polling.
- **Pending items and human steps**: `/pending` lists items using value-free summaries (`summary: true`) without inline resolve actions; `/pending/{item_id}` renders full details for `awaiting_confirmation`, `conflict`, `flagged`, `schema_change`, and `deletion` items, submits viewer-eligible decisions with `item_ver` binding (handling `confirmation_mismatch`, `item_closed`, `insufficient_scope`, and non-switching schema migrations), and directs `user_session_only` decisions to the confirmation page (server mode) or the CLI command (local mode).
- **Privacy deletion by source**: the source detail drawer opens an unpaged privacy deletion preview showing affected rows, Artifacts, and downstream effects (including writes taking effect, rows removing other writers' data, and cleared summary groups) with an informational grace-period countdown, explicit re-confirmation after `preview_outdated`, clear handling of `preview_refused` and unsupported deletion shapes, and cancellation during the grace period.
