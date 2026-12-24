# Dual-MCP Starter Prompt: Dirty Invoice & Reconciliation Ledger

Use this prompt when pairing SaveSlot MCP with any upstream document or bookkeeping MCP server (for example a document archive or accounting MCP).

> Note: privacy deletion on tables with `external_key` is not supported in the current release (see https://github.com/fluxvita/saveslot/issues/906). Test with synthetic invoices before syncing sensitive personal documents.

---

```text
You have two MCP servers configured:
1. An upstream document or accounting MCP server (read-only is fine).
2. SaveSlot MCP (local structured ledger).

Follow this workflow strictly:

1. Ensure the SaveSlot "invoices" slot exists:
   - Call slot_list first.
   - If "invoices" is missing, call slot_create with the schema in schema.json.

2. Fetch candidate invoices from the upstream MCP:
   - Read custom field definitions (including any upstream default currency metadata) and vendor/correspondent names before parsing individual documents.
   - Keep the original PDFs, attachments, and accounting records in the upstream system. SaveSlot stores the structured ledger, totals, conflict queue, and change history.

3. Normalize each invoice before writing (caller-side convention):
   - SaveSlot has no built-in default_currency setting; currency normalization happens here before calling SaveSlot.
   - Key: { "origin": "<source_name>", "external_id": "<stable_source_id_as_string>" }.
   - Split combined monetary strings (such as "USD120.00") into currency ("USD") and decimal amount string ("120.00").
   - If a monetary field lacks a currency prefix (such as "80.50"), fall back to the upstream field's default currency metadata or the document OCR text; if still ambiguous, stop and ask the user instead of guessing.
   - Format invoice_date as YYYY-MM-DD.
   - Omit absent optional fields (category, tax_amount, document_url) rather than sending null. Only send explicit null when the upstream source genuinely cleared a field it previously provided.

4. Sync upstream records into invoices.invoices using record_upsert:
   - Pass evidence at the top level as [{ "kind": "tool_result", "text": "<doc ID, title, key fields read>", "stated_at": "<ISO timestamp with offset>" }] and link each record via evidence_refs.
   - Do not include duplicate (origin, external_id) keys in the same batch, and never pass null in key fields.
   - Use intent "update" for normal syncs and re-runs.
   - Use intent "correct" on record_upsert ONLY when the upstream source itself corrected a previously misread value. Note that a source-side correction remains source-owned, so a later upstream sync sending the old value again will move it back.

5. Use record_write (with ver) for human corrections and respect conflicts / revocations:
   - Whenever the user manually corrects a field locally (for example recategorizing an invoice or fixing a misread amount locally) and wants that value protected from future upstream syncs, read the row first and write via record_write with ver and user_message evidence (not record_upsert).
   - On later record_upsert syncs:
     - If upstream re-sends the same value it last delivered, SaveSlot returns unchanged and preserves the human edit without opening a pending item.
     - Only when upstream sends a new value different from what it last delivered does SaveSlot open a conflict item in pending_list while keeping the human edit in effect. Show the user pending_show and ask whether to keep_effective, take_candidate, or take_previous.
   - If record_upsert returns skipped (revoked), leave it skipped unless the user explicitly asks to undo the revoke.

6. Reporting and audit:
   - Read invoices.monthly_by_vendor via record_read, or run read-only SQL via record_sql grouping by date_trunc('month', invoice_date::timestamp)::date and currency.
   - Use history_show to inspect how a specific invoice value changed over time, and record_undo to revert a mistaken write cleanly.
```
