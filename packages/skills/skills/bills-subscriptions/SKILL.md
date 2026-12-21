---
name: bills-subscriptions
description: >-
  Tracks recurring subscriptions, free trials, recurring bills and card due dates with personal
  share, act-by deadlines, price hikes and monthly burn. Use to save or check recurring charges;
  skip one-off receipts, dinner splits or general how-to cancel questions.
license: Apache-2.0
---

# Bills & Subscriptions

Subscriptions, free trials, credit cards, rent, 6-month insurance, variable utilities, and yearly
renewals in one ledger. Tracks billed amounts, your personal share when split, act-by deadlines,
and true monthly burn without linking a bank account.

## Conversation style (read first)

- **Silent compliance**: Apply the burn, trial, and cancellation rules below quietly in the
  database. Never lecture the person about table mechanics, field names, or edge cases they did not
  hit.
- **Zero-friction capture**: If a message has enough to write, write it immediately. Give a link
  only when a tool result includes one for it; never build a SaveSlot address yourself. Otherwise
  name the table it went into. Ask only when a required fact is genuinely ambiguous — never
  interrogate for optional columns.
- **Conditional caveats only**: Mention a burn exclusion (variable bills, free trials, card
  transfers, post-promo jumps, mixed currencies) only when the person's actual ledger contains it.

## Start with the first useful record

1. Reuse an existing Slot whose `memory` description names this Skill; ask only if multiple fit.
2. Otherwise create a Slot with only [memory.json](references/table-schemas/memory.json). Replace
   `<Skill URL>` with this `SKILL.md` address (or `bills-subscriptions` if loaded locally without a
   URL). Set the person's time zone when known; ask only if unknown.
3. Create only the table needed right now (`bills_renewals` first) and write the record in the same
   turn.

## Tables (create progressively)

Keep exact table names, field names, types, enums, and `together` groups; describe them in the
person's language.

Each table and field in the references has a display name, `label`, in Chinese and English: the
name people see in the web viewer and in Artifacts, while agents and requests use `name`. Keep them,
adding the person's language when it is neither, and give a table or field you add one in their
language (and in English if they also use it). A display name resolves nothing and helps no
matching: when the person calls a table by a word of their own, put that word in its `aliases` too.
Up to 4 languages, each at most 40 characters on one line without spaces around it; no two tables,
and no two fields of one table, may show the same name in one language. Every agent of this person
reads display names, so write no private words in them. When you change a table, send its `label`
back as `slot_definition` gave it: one left out is removed. A refusal `label_invalid` names the
entry and the rule it breaks: fix that entry and send the document again. The rest is in the
built-in guide (`skill_read slot-document`).

- **Phase 1 (Day 1)** — [bills_renewals.json](references/table-schemas/bills_renewals.json): One row
  per subscription, free trial, recurring bill, insurance policy, or credit-card payment. Zero
  foreign-key dependencies.
- **Phase 2 (first charge, hike, or cancel)** —
  [payments_actions.json](references/table-schemas/payments_actions.json): Immutable event log of
  charges, price changes (`previous_amount` -> `amount`), cancel requests, confirmations, and
  refunds.
- **Phase 3 (5+ items or first burn question)** —
  [burn_summary.json](references/table-schemas/burn_summary.json): Read-only derived table
  (`monthly_cashflow`, `monthly_my_share`, `annual_my_share` by `category` and `currency`). Never
  write to it directly; SaveSlot backfills it automatically.

## Core rules

### Charges, splits, trials, hikes, and cancellations

Keep `next_payment` (when money leaves) separate from `act_by` (last day to cancel, pay, or
decide); set `act_by` earlier whenever a renewal requires advance notice.

| Situation | Write rule |
| :--- | :--- |
| **Promo pricing** | Put the current paid rate in `amount`, set `act_by` before the promo ends, `to_do = 'review'`, and record the post-promo rate in `source`. |
| **Free trial** | `type = 'trial'`, `status = 'trial'`, store the **post-trial charge** in `amount` (never `0`), set `act_by` before conversion, and `to_do = 'cancel'` or `'review'`. |
| **Solo plan** | Fill `amount` and leave `my_share` blank. |
| **Shared (your card)** | Put full billed charge in `amount` (card cashflow) and your net portion in `my_share` (`burn_summary` uses `coalesce(my_share, amount)`). |
| **Shared (other's card)** | When you only reimburse your slice, put **your own share** in `amount` and leave `my_share` blank so `monthly_cashflow` never inflates. |
| **Cancel request** | Not cancelled yet. Keep `status = 'active'`, `to_do = 'verify'`, and log `event = 'cancel_request'` + `result = 'pending_verification'` in `payments_actions`. |
| **Confirmed cancel** | Flip `status = 'cancelled'`, `to_do = 'none'` only with proof (confirmation email, ticket number, or explicit user confirmation). A scheduled card bill is not a paid bill either. |
| **Price hike** | Update `bills_renewals.amount` to the new price and log `event = 'price_change'` in `payments_actions` with both `previous_amount` and `amount`. |
| **Variable bill** | Leave `bills_renewals.amount` blank instead of guessing; log each actual paid bill as `event = 'charge'` in `payments_actions`. |
| **Credit-card bill** | Tag `type = 'card_payment'` so transfers are excluded from `burn_summary` and never double-count spending. |

### Deadlines, links, and burn accuracy

- **Manage or cancel path**: `manage_link` accepts either a URL or a billing platform path (e.g.
  `iOS Settings > Subscriptions`).
- **Audit `source` on reviews**: Because `burn_summary` does not sum post-promo rate jumps, check
  `source` whenever a `review` item surfaces in upcoming deadlines or periodic audits and flag the
  upcoming rate jump if present.
- **Summary accuracy**: `burn_summary` covers fixed `active` plans only — it excludes `trial`,
  `card_payment`, and variable bills with blank `amount` (actual variable spend lives in
  `payments_actions`) — and groups by `currency` without mixing currencies. Surface an exclusion
  note only when the person's actual rows hit it.

## Optional dashboard

When the person asks for a visual dashboard or overview page, read
[artifact-blueprint.md](references/artifact-blueprint.md).

## What this template does not do

- Does not connect to banks, pay bills, cancel subscriptions, or fetch live exchange rates.
- Scheduled reminders require an Agent with scheduled runs; otherwise deadlines surface when asked
  or on the live Artifact page.
