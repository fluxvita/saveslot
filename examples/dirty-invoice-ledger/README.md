# Dirty Invoice & Reconciliation Ledger (Dual-MCP Example)

A runnable, zero-external-dependency reference showing how to pair SaveSlot as a local-first structured ledger beside an upstream document or accounting MCP server (verified with `0.5.4`).

Original PDFs and accounting entries stay in your upstream tool. SaveSlot holds the structured ledger, multi-currency monthly totals, conflict queue, and undo history.

## What Failure Modes This Example Proves

Most demos stop at inserting clean JSON rows. This example exercises the failure modes that break real invoice pipelines:

1. **Caller-side currency normalization (example convention)**: SaveSlot has no built-in `default_currency` feature. In this example, `verify.mjs` and `starter-prompt.md` apply the caller-side rule that maps bare `"80.50"` on doc `9002` to `caller_default_currency` (`USD`) before writing explicit `amount: decimal(scale=2)` and `currency: text` fields.
2. **Idempotent re-runs**: Re-syncing the exact same batch produces `unchanged 5` and zero duplicate rows via `external_key: ["origin", "external_id"]`.
3. **Human edit protection (`unchanged` on repeat vs `conflict` on new upstream value)**:
   - A human corrects doc `9003` from `office` to `client_print` using **`record_write` (with `ver`)**.
   - When upstream re-sends the **same** value (`office`) it last delivered, SaveSlot returns **`unchanged`** and preserves `client_print` without opening a pending item.
   - Only when upstream sends a **new** value (`general_supplies`) different from what it last delivered does SaveSlot open a **`conflict`** item in `pending_list`, keeping `client_print` in effect until resolved via `pending_resolve` (`keep_effective` or `take_candidate`).
4. **Source-side correction vs human correction**:
   - On doc `9002`, `record_upsert` with `intent: "correct"` records a **source-side** OCR correction (`80.5 -> 85.25`). Source-side corrections remain source-owned and are not protected from future upstream syncs (if upstream sends `80.5` again later, SaveSlot moves it back to `80.5`).
   - Whenever a human corrects a field locally and wants it protected from future upstream overwrites, use **`record_write` (with `ver`)**, as shown on doc `9003`.
5. **Revoked rows never resurrect**: You revoke a misfiled personal coffee receipt (`9005`). Even when upstream still returns `9005` on later syncs, SaveSlot skips it (`skipped 1`, revoked) instead of re-inserting it.
6. **Undo, audit trail, and clean exit**: A mistaken edit on `9001` is reversed cleanly via `record_undo`, full provenance stays inspectable via `history_show`, and every active row exports cleanly via read-only `record_sql`.

## Run Locally in Under 3 Minutes

Requires Node.js >= 24. By default, `verify.mjs` runs against `npx -y @fluxvita/saveslot@0.5.4`:

```bash
node verify.mjs
```

To test another SaveSlot version, package spec, or local build without editing any file:

```bash
# Override version via CLI flag or env var
node verify.mjs --version 0.5.4
SAVESLOT_VERSION=0.5.4 node verify.mjs

# Or override full package spec / local CLI binary
SAVESLOT_PKG=@fluxvita/saveslot@0.5.4 node verify.mjs
SAVESLOT_BIN=/path/to/saveslot/dist/bin.js node verify.mjs
```

`verify.mjs` creates a disposable temporary home under `/tmp/ss-inv-*`, runs all 7 assertions over SaveSlot's real stdio MCP server, exits with a non-zero code on any assertion or tool failure, and stops and removes the temporary service automatically. Your real SaveSlot data is never touched.

## Current limitations

- **Single-table derived rules**: Derived tables currently support one base table only and do not accept `JOIN`.
- **Privacy deletion on `external_key` tables**: Not supported in the current release (see https://github.com/fluxvita/saveslot/issues/906). Test with synthetic invoices and use `revoke` for misfiled records.

## Design rules

These behaviors are intentional contract design, not temporary limitations:

- **SQL dialect (`rsql@1`)**: Intentionally omits `lower()` and `ILIKE`; date bucketing casts explicitly via `date_trunc('month', invoice_date::timestamp)::date`.
- **Upsert batch uniqueness**: `record_upsert` intentionally rejects duplicate `(origin, external_id)` keys within a single batch and rejects `null` key fields.
- **Evidence shape**: `file_ref` requires `name`, `mime`, `size`, and `sha256`. When an upstream MCP does not expose file SHA-256 hashes, attach top-level `tool_result` evidence with `evidence_refs` (as shown in `verify.mjs` and `starter-prompt.md`).

## Files

- `schema.json`: Verified `slot_create` definition (`invoices` + `monthly_by_vendor`)
- `fixtures/invoices.json`: 5 synthetic dirty invoices + Batch 2 source correction, same-value resync, and new-value conflict payloads
- `starter-prompt.md`: Host-agnostic Dual-MCP prompt for Claude, Codex, Cursor, or any MCP host
- `verify.mjs`: Zero-dependency MCP stdio E2E verifier
