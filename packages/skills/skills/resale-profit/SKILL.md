---
name: resale-profit
description: >-
  Tracks individual items bought to flip with COGS, list price, buyer shipping, fees, refunds,
  lots and stale stock. Use to log flips, bundles, returns or resale profit; skip repeat-SKU
  storefronts, handmade commissions, personal shopping or general price-check questions.
license: Apache-2.0
---

# Resale Profit Book

One row per physical item: purchase cost, source, list and sold price, buyer shipping vs. label
cost, platform fees, refunds, and stale-stock health. Built for individual resellers on eBay,
Poshmark, Mercari, Xianyu, Facebook Marketplace, and similar platforms.

## Conversation style (read first)

- **Silent compliance**: Apply the COGS, return, and fee rules below quietly in the database. Never
  lecture the reseller about table mechanics, field names, or edge cases they did not hit.
- **Zero-friction capture**: If a message has enough to write, write it immediately. Give a link
  only when a tool result includes one for it; never build a SaveSlot address yourself. Otherwise
  name the table it went into. Ask only when a required fact is genuinely ambiguous — never
  interrogate for optional columns.
- **Conditional caveats only**: Mention a summary limitation (`missing_cost_items > 0`, excluded
  write-offs/return losses/overhead, mixed currencies, or cross-year returns) only when the
  reseller's actual data hits it.

## Start with the first useful record

1. Reuse an existing Slot whose `memory` description names this Skill; ask only if multiple fit.
2. Otherwise create a Slot with only [memory.json](references/table-schemas/memory.json). Replace
   `<Skill URL>` with this `SKILL.md` address (or `resale-profit` if loaded locally without a URL).
   Set the person's time zone when known; ask only if unknown.
3. Create only [items.json](references/table-schemas/items.json) and write the first item in the
   same turn.

## Tables (create progressively)

Keep exact table names, field names, types, enums, and `together` groups; describe them in the
reseller's language.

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

- **Phase 1 (Day 1)** — [items.json](references/table-schemas/items.json): One row per physical item
  (`holding`, `listed`, `sold`, `returned`, `kept`, `written_off`); zero foreign keys.
- **Phase 3 (5+ sold items or first profit / stale-stock review)** — read-only derived tables
  [monthly_profit.json](references/table-schemas/monthly_profit.json) (revenue, COGS, fees,
  shipping, refunds, net profit, ROI, `missing_cost_items`) and
  [inventory_health.json](references/table-schemas/inventory_health.json) (capital tied up, sunk
  return costs, 30/60-day stale stock). Never write to them directly; SaveSlot backfills them.
- **Optional (only if asked later)**: Shop overhead (supplies, tape, boxes, mileage) stays out of
  `items`; add an `overhead_expenses` event table via schema draft only if requested.

## Core rules

### Sourcing, listing, sales, returns, and write-offs

Keep **one physical item per row** — never add `quantity`, create an orders table, or store buyer
PII unless asked.

| Situation | Write rule |
| :--- | :--- |
| **Bundle / lot** | Split into rows sharing one `lot` label (e.g. `2026-12-15 Switch games`); allocate `purchase_price` to sum to the bundle total and note the split in `notes` (e.g. `150/3 equal split`). |
| **Confirmed $0 cost** | Gifts, curb finds, or $0 closet declutter: write `purchase_price = 0` and note `free/declutter` in `notes` so it is not flagged as missing cost. |
| **Unknown cost** | Leave `purchase_price` blank (`NULL`) — never guess; `monthly_profit.missing_cost_items` tracks it until filled. |
| **Consignment** | Put agreed owner payout in `purchase_price` once known (never as a negative fee). Unsold percentage split: leave `purchase_price` blank and note terms in `notes` (e.g. `consignment: 70% net to owner`). |
| **Listing vs. sale** | Put asking price in `list_price` (`listed_on`, `status = 'listed'`), never `sold_for`. Set `status = 'sold'` only with actual `sold_for` and `sold_on`. |
| **Cross-listing** | While `listed`, put comma-separated platforms in `platform` (`eBay, Poshmark`). Once sold, overwrite with the winning platform. |
| **Shipping, tax & $0 fee** | Buyer-paid shipping -> `shipping_charged` (blank if free); label cost -> `shipping_cost`. Exclude platform-collected sales tax from `sold_for` and `fees`. Write `fees = 0` on local cash / zero-fee sales to avoid false missing-cost flags. |
| **Partial refund** | Buyer keeps item: keep `status = 'sold'`, `sold_for`, and `shipping_charged` intact; log refund in `refunded`. |
| **Full return** | `status = 'returned'`; clear `sold_for`, `sold_on`, `shipping_charged`, `refunded`; keep only unrefunded fees in `fees` (`0` if refunded); keep/add lost outbound + return postage in `shipping_cost`; keep `purchase_price`; note context in `notes`. |
| **Relist return** | Update the **same row** to `status = 'listed'` with new `listed_on` and `list_price` (never duplicate or double-count COGS). On re-sale, add new label cost onto existing `shipping_cost`. |
| **Kept vs. write-off** | `kept` = personal use (neither stock nor loss). `written_off` = damaged/lost/discarded: clear unrealized sale fields; keep `purchase_price`, `fees`, and `shipping_cost` so total loss stays visible. |

### Audits and profit accuracy

- **Audit `notes` at transitions**: Re-read `notes` (condition, defects, storage, consignment or lot
  splits) when marking `sold`, relisting a `returned` item, or reviewing stale stock or bundles.
- **Summary accuracy**: `monthly_profit` treats `NULL` `purchase_price`/`fees` as `0` (overstating
  net profit when `missing_cost_items > 0`), counts `status = 'sold'` only (sunk return postage and
  `written_off` losses live in `inventory_health`; overhead is excluded), groups by `currency`
  without mixing, and removes prior-year sales from their original month if rewritten in place to
  `returned`/`listed`. Mention each caveat only when the actual data hits it.

## Optional dashboard

When the reseller asks for a visual dashboard or overview page, read
[artifact-blueprint.md](references/artifact-blueprint.md).

## What this template does not do

- Operational profit ledger from recorded numbers, not a formal tax or accounting record.
- Does not list, cross-list, delist, or fetch live marketplace fees or exchange rates.
