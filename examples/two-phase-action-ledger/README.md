# Two-Phase External Action Ledger (Ambiguous Timeouts & Spend Gates)

A runnable, zero-external-dependency reference showing how to use SaveSlot to separate **unknown external outcomes** (`unknown_timeout`) from **confirmed failures** (`failed`) when AI agents invoke paid or mutating APIs (verified with `0.6.0`).

`verify.mjs` runs only SaveSlot — no external payment or webhook service is called. All provider responses come from the fictional `acme-pay` / `/mock/disbursements` payloads in `fixtures/scenario.json`.

## Explicit Capability Boundary (Read This First)

SaveSlot is a **structured state ledger**, not an execution coordinator or payment gateway.

| Responsibility | Enforced by SaveSlot | Handled by Your Caller / Provider |
|---|---|---|
| Persist `action_id` as `dispatched` before network call | Yes (`action_intents` state table; a concurrent second write on the same new `action_id` is refused with `Refused: read_first`, a stale-`ver` write is recorded `not in effect`, and re-writing an already-read `dispatched` row returns `Saved` with `no change`) | Generate stable `action_id`, pass it as provider `Idempotency-Key`, and **send only when the receipt says `Saved` and the row was created or changed by this write**; `Saved` with `no change`, a refusal, or `not in effect` means the action was already dispatched: re-read current state and do not send |
| Separate `unknown_timeout` from `failed` in live totals | Yes (`enum` + `intent_summary` derived table) | Distinguish connection timeout vs explicit provider rejection (e.g. HTTP 400) |
| Prevent a stale concurrent worker from silently overwriting `unknown_timeout` with `failed` | Yes: a write carrying a stale `ver` is recorded as a candidate (`candidate, not in effect`), opens one `conflict` item per affected field, and leaves the effective value unchanged | Respect conflict receipts and do not fire blind retries |
| Flag downstream decisions whose underlying action state changed | Yes (`premises` on `spend_decisions`, evaluated at explicit `valid_at`) | Pass matching `valid_from` and `valid_at` dates, and re-evaluate held workflows when `premise changed` appears |
| Query external API receipt to confirm whether charge succeeded | No (SaveSlot never calls third-party APIs) | Poll provider receipt endpoint or escalate to human (`reconciled_manual`) |

## What This Example Proves (Two Concurrent MCP Connections)

`verify.mjs` spins up an isolated SaveSlot instance with **two separate MCP worker tokens (`worker-a` and `worker-b`)** and verifies:

1. **Concurrent pre-dispatch claim race**: Both workers try to persist `pay_inv_9001_2026_10` (`120.00 USD`, `acme-pay`) as `dispatched` with an explicit `valid_from` date at the same time. Exactly one worker gets `Saved` and owns dispatch; the other gets `Refused: read_first`, re-reads `dispatched` state, and does **not** send an external request. (A separate `45.00 USD` HTTP 400 rejection is also logged as `failed` for contrast.)
2. **Timeout != Failure**: When `POST /mock/disbursements` times out after send, the owning worker transitions `pay_inv_9001_2026_10` to `unknown_timeout`, never `failed`.
3. **Stale concurrent write becomes a candidate, not an overwrite**: The second worker, still holding the earlier `ver` from `dispatched`, tries to write `status: "failed"` and a new `last_error`. SaveSlot records both values as candidates (`candidate, not in effect`), opens one `conflict` item per field (`status` and `last_error`), and keeps the effective `unknown_timeout` state intact until resolved via `pending_resolve(keep_effective)`.
4. **Spend-gate exposure visibility + `premises` date alignment**: `intent_summary` reports `120.00 USD` in `unknown_timeout` separately from `45.00 USD` in `failed`, and a downstream `spend_decisions` row (`hold_for_reconciliation`) records `premises` on `pay_inv_9001_2026_10` with an explicit `valid_at` matching `action_intents.valid_from`.
   - *Important state-table rule*: When `valid_at` is omitted on a premise, SaveSlot evaluates it at `decision_date`, while new state writes default `valid_from` to the current write date. If `decision_date` is earlier than the write date, subsequent state changes will not mark `premise changed`. Always pass explicit `valid_from` and matching `valid_at` dates in fixtures and workflows.
5. **Reconciliation and full audit**: After querying the fictional receipt endpoint (`disb_synth_9001_confirmed`), the owning worker transitions `unknown_timeout` -> `confirmed`, SaveSlot surfaces `premise changed` on the downstream decision, `history_show` returns the complete `dispatched -> unknown_timeout -> confirmed` chain with attached `tool_result` evidence, and clean SQL export confirms both final rows.

## Run Locally in Under 3 Minutes

Requires Node.js 24.22.1 or later on the 24 line, or 26.12.1 or later (`>=24.22.1 <25 || >=26.12.1`). By default, `verify.mjs` runs against `npx -y @fluxvita/saveslot@0.6.0`:

```bash
node verify.mjs
```

To test another SaveSlot release or local build without editing any file:

```bash
# Override published npm version
SAVESLOT_VERSION=0.6.0 node verify.mjs

# Or run against a local CLI entry script
SAVESLOT_BIN=/path/to/saveslot/dist/bin.js node verify.mjs
```

`verify.mjs` uses a disposable `/tmp/ss-act-*` home, exits with a non-zero code on any assertion or tool failure, and stops and removes the temporary daemon and directory automatically on normal exit, failure, `SIGINT`, or `SIGTERM`. Your real SaveSlot data and any preset `SAVESLOT_TOKEN` in your shell are never touched.

## Current limitations

- **Single-table derived rules**: Derived tables currently support one base table only and do not accept `JOIN`.

## Files

- `schema.json`: Verified `slot_create` definition (`action_intents`, `spend_decisions`, `intent_summary`)
- `fixtures/scenario.json`: Fictional `acme-pay` timeout, confirmed failure, explicit `valid_from`/`valid_at` dates, and mock receipt fixtures
- `starter-prompt.md`: Reusable 4-step two-phase protocol prompt for agent frameworks or MCP hosts
- `verify.mjs`: Zero-dependency two-worker MCP stdio E2E verifier
