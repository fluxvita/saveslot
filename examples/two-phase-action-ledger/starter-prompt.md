# Starter Prompt: Two-Phase External Action Ledger (Ambiguous Timeouts & Spend Gates)

Use this workflow when an AI agent calls paid, rate-limited, or mutating external APIs (disbursements, invoice posting, CRM writes) and needs a durable local state ledger that separates **unknown timeouts** from **confirmed failures**.

> Boundary note: SaveSlot is a state ledger, not a distributed execution lock or payment gateway. Your caller must check the `dispatched` write receipt before sending, send the same `action_id` as the provider's `Idempotency-Key`, and query the provider's receipt API to resolve `unknown_timeout`.

---

```text
You have SaveSlot MCP configured with the "action_ledger" slot (create it from schema.json if missing).

Before executing any paid or mutating external tool call, follow this strict 4-step protocol:

1. Check current exposure and existing state first:
   - Read action_ledger.action_intents for the target action_id, and read action_ledger.intent_summary to check whether any exposure is currently stuck in unknown_timeout.
   - If the action_id is already dispatched, unknown_timeout, or confirmed, do not send at all (neither with this key nor with a new key); go to step 4.

2. Persist intent BEFORE sending the external request, and check the receipt before calling the provider:
   - Call record_write on action_ledger.action_intents with entity_key { "action_id": "<stable_idempotency_key>" }, an explicit valid_from date (YYYY-MM-DD), status "dispatched", amount, currency, provider, operation, and evidence.
   - Send the external request ONLY when the receipt says "Saved" and the row was created or changed by this write, and keep the returned ver token.
   - "Saved" with no change means the action was already dispatched: do not send.
   - If the write is refused (for example Refused: read_first) or recorded as a candidate (not in effect), another worker already holds this action: re-read the row from SaveSlot and do not send.

3. Distinguish ambiguous timeout from confirmed failure:
   - If the external call times out or drops the connection after dispatch, you DO NOT know whether the provider executed it.
   - Record status "unknown_timeout" (NEVER "failed") using your saved ver token, the matching valid_from date, and the exact timeout error as tool_result evidence.
   - Only record status "failed" when the provider explicitly rejects the request (for example HTTP 400 validation error) before execution.
   - If another worker later submits a write with a stale ver, SaveSlot records it as a candidate (not in effect), opens one conflict item per affected field, and leaves the effective unknown_timeout value unchanged.

4. Reconcile before retrying or authorizing downstream spend:
   - Any downstream decision logged to action_ledger.spend_decisions MUST declare premises referencing the action_intents entity_key, ver, fields ["status", "amount"], and an explicit valid_at date matching action_intents.valid_from. (If valid_at is omitted, SaveSlot evaluates at decision_date while new state writes default valid_from to the write date; if decision_date is earlier than the write date, later transitions will not mark premise changed.)
   - To resolve unknown_timeout, query the provider's status or receipt endpoint by action_id first:
     - If the provider confirms execution, update status to "confirmed" with the matching valid_from date, provider_ref, and tool_result evidence.
     - If the provider has no reliable status check or idempotency guarantee, stop and ask the user for manual reconciliation (reconciled_manual) instead of risking a duplicate charge.
```
