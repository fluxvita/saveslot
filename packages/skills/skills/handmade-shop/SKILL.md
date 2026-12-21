---
name: handmade-shop
description: >-
  Tracks handmade products with material, packaging and making time, plus custom or ready-made
  orders, deposits, ship-by dates and fees. Use when makers log pieces, stock, custom work or
  studio margins; skip flipping/reselling finished stock, personal DIY crafts or general pricing
  advice.
license: Apache-2.0
---

# Handmade Shop

One studio workbench for makers crafting jewellery, candles, ceramics, knitwear, or custom goods
across online shops, social channels, or craft fairs. Tracks material/packaging costs, making time,
ready-made stock, verbatim custom specs, deposits, fees, and shipping margins.

## Conversation style (read first)

- **Silent compliance**: Apply bench-time, stock, fee, and cancellation rules quietly in the
  database. Never lecture the maker about table mechanics, field names, or edge cases they did not
  hit.
- **Zero-friction capture**: If a message has enough to write (an order, custom spec, or product),
  write it immediately. Give a link only when a tool result includes one for it; never build a
  SaveSlot address yourself. Otherwise name the table it went into. Ask only when a required fact is
  genuinely ambiguous — never interrogate for optional columns.
- **Conditional caveats only**: Mention a summary exclusion (pre-material/pre-fee formulas,
  unestimated bespoke bench time, kept cancelled deposits, or mixed currencies) only when actual
  data contains it.

## Start with the first useful record

1. Reuse an existing Slot whose `memory` description names this Skill; ask only if multiple fit.
2. Otherwise create a Slot with only [memory.json](references/table-schemas/memory.json). Replace
   `<Skill URL>` with this `SKILL.md` address (or `handmade-shop` if loaded locally without a URL).
   Set time zone when known (ask only if unknown).
3. Create only the table needed for the first order or product and write in the same turn.

## Tables (create progressively)

Keep exact table names, field names, types, units, enums, and `together` groups; describe them in
the maker's language.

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

- **Phase 1 (Day 1)**:
  - *Order-first*: Create [orders_and_custom_requests.json](references/table-schemas/orders_and_custom_requests.json)
    **omitting** optional `product` ref so it compiles standalone; store the product name in `item`.
  - *Catalog-first*: Create [products.json](references/table-schemas/products.json) first
    (`making_cost`, `packaging_cost`, `labor_time` in `min`, `in_stock`, `restock_at`).
- **Phase 2 (second table arrives)**: If `orders_and_custom_requests` existed first, add `products`
  and append optional `orders_and_custom_requests.product` in one schema draft (`auto`), then link
  matching open orders.
- **Phase 3 (10+ orders or first queue/margin summary)**: Add read-only derived
  [production_queue.json](references/table-schemas/production_queue.json) and
  [monthly_shop_summary.json](references/table-schemas/monthly_shop_summary.json). Never write to
  them directly.

## Core rules

### Orders, making time, stock, fees, and cancellations

| Situation | Write rule |
| :--- | :--- |
| **Custom specs vs. notes** | Store buyer specs (size, engraving spelling, color, gift message) verbatim in `custom_request`. Put tracking, proof approval dates, rush terms, bespoke time estimates, and refund notes in `notes` — never mix admin notes into `custom_request`. |
| **`labor_time` & `qty > 1`** | Record **single-unit** making, finishing, and packing minutes in `products.labor_time` (never batch totals). On multi-unit orders, put the **combined subtotal for all `qty` units** in `amount` (queries scale bench time via `qty * p.labor_time`). |
| **One-off bespoke (`product = NULL`)** | Never create a fake catalog row or guess `0` for `labor_time`. Leave `product` blank and put the rough time estimate in `notes`. |
| **Ready-made vs. made-to-order** | `status = 'active'` tracks `in_stock` + optional `restock_at`; deduct `in_stock` only when confirmed. `status = 'made_to_order'` leaves `in_stock` blank and never deducts (low-stock alerts strictly require `status = 'active' AND restock_at IS NOT NULL AND in_stock <= restock_at`). |
| **Deposits, shipping & tax** | Put item subtotal in `amount`, buyer-paid shipping in `shipping_charged` (`0`/blank if free), cash received in `amount_paid`. Set `payment = 'deposit'` on partial pay and `'paid'` (`amount_paid = amount + shipping_charged`) only when settled. Exclude pass-through marketplace sales tax/VAT from all three. |
| **Fees & shipping labels** | Sum order-level marketplace, listing, processing, and offsite-ad fees into `fees`. Explicitly write `fees = 0` for cash/fee-free transfers and `shipping_cost = 0` for hand-delivery. Log actual label cost in `shipping_cost` even on free-shipping orders; add absorbed return/remake postage and note why in `notes`. |
| **Cancelled orders** | Full refund before making: `progress = 'cancelled'`, `payment = 'refunded'`, `amount_paid = 0`. Cancelled mid-making with deposit kept: `progress = 'cancelled'`, keep `payment = 'deposit'` and retained cash in `amount_paid`, log reason in `notes` (`production_queue` zeroes `balance_due`). Restore ready-made `in_stock` only after confirmed back on shelf. |

### Studio checks and summary accuracy

- **Before making or quoting `ship_by`**: Re-read `custom_request` and `notes` before moving `new`
  → `making` (verify specs and proof approval). Check `products.notes` for curing or supplier lead
  times before promising `ship_by`.
- **Bench & bookkeeping checks**: Re-read `notes` on bespoke (`product = NULL`) or unestimated
  orders during weekly capacity checks, and inspect `cancelled` rows with `amount_paid > 0` during
  bookkeeping audits.
- **Summary accuracy**: `monthly_shop_summary.net_after_fees` subtracts `fees` and `shipping_cost`
  only — not `making_cost`/`packaging_cost` (join `products` for true profit) — and excludes
  `cancelled` rows (including kept deposits). Hourly rate
  `(price - making_cost - packaging_cost) * 60 / labor_time` is **before channel fees and
  free-shipping subsidies** (blank if `labor_time` missing). Bench time `sum(qty * p.labor_time)`
  excludes bespoke/unestimated orders. Never sum mixed currencies. Surface a caveat only if relevant
  rows exist.

## Optional dashboard

When the maker asks for a visual dashboard or overview page, read
[artifact-blueprint.md](references/artifact-blueprint.md).

## What this template does not do

- Stock does not sync to external storefronts; raw materials and multi-level BOM recipes are omitted
  by default (add a simple `materials` table only if asked).
