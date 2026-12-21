---
name: shop-orders
description: >-
  Tracks ready-to-sell shop orders, deposits, courier/pickup fulfillment, tracking, and stock counts
  for chat sellers. Use to log sales, payments, shipments, or restocks; skip made-to-order craft
  builds (handmade-shop), one-off thrift flipping (resale-profit), or personal shopping.
license: Apache-2.0
---

# Shop Order Book

Tracks ready-to-sell chat orders, deposits, courier/pickup handoffs, and shelf stock in two lean
base tables plus automatic radars. Built for independent sellers on Instagram, WhatsApp, WeChat,
TikTok, or pop-ups (use `handmade-shop` for made-to-order crafts; `resale-profit` for one-off flips).

## Conversation style (read first)

- **Silent compliance**: Apply the accounting and stock rules below quietly in the database. Never
  lecture the seller about table mechanics, field names, or edge cases they did not hit.
- **Zero-friction capture**: If a message has enough to write, write it immediately. Give a link
  only when a tool result includes one for it; never build a SaveSlot address yourself. Otherwise
  name the table it went into. Ask only when a required fact is genuinely ambiguous — never
  interrogate for optional columns.
- **Conditional caveats only**: Mention a summary exclusion (unlinked items, forfeited deposits,
  unpriced lines, mixed currencies) only when the seller's actual data contains it.

## Start with the first useful record

1. Reuse an existing Slot whose `memory` description names this Skill; ask only if multiple fit.
2. Otherwise create a Slot with only [memory.json](references/table-schemas/memory.json). Replace
   `<Skill URL>` with this `SKILL.md` address (or `shop-orders` if loaded locally without a URL).
   Set the time zone when known (ask only if unknown) and note default currency and pickup/shipping
   habits in `memory`.
3. Create only the table needed for the seller's first message and write the record in the same turn.

## Tables (create progressively)

Keep exact table names, field names, types, enums, and `together` groups; describe them in the
seller's language.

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
  - *Order-first*: Create [orders.json](references/table-schemas/orders.json) **without** the
    optional `product` ref column so it compiles standalone; put the product name in `item`.
  - *Catalog-first*: Create [products_and_stock.json](references/table-schemas/products_and_stock.json)
    first, then include `orders.product` when `orders` is created.
- **Phase 2 (second table arrives)**: If `orders` existed first, add `products_and_stock` and append
  optional `orders.product` in one schema draft (`auto`), then backfill matching orders so stock
  deduction sees them.
- **Phase 3 (15+ orders or first summary question)**: Add read-only derived radars
  [fulfillment_radar.json](references/table-schemas/fulfillment_radar.json) and
  [monthly_sales.json](references/table-schemas/monthly_sales.json). Never write to them directly.

## Core rules

### Orders, payments, refunds, and exchanges

Store **one line item per row** (keep `item` as the point-in-time name; never merge buyers by
nickname alone). Share one `order_ref` across all lines in the same multi-item parcel.

| Situation | Write rule |
| :--- | :--- |
| **Multi-item deposit** | Put each line's own subtotal in `amount`. Allocate `amount_paid` **additively** across lines so `SUM(amount_paid)` equals exact cash received (never repeat the full deposit on every row). |
| **Shipping fee** | Buyer-paid shipping: add a line (`item = "Shipping"`, `product = NULL`) or include in line 1 and note `"incl. shipping"`. Seller-absorbed shipping: log in `notes` without reducing `amount`. |
| **Unpaid / deposit / paid** | Keep full subtotal in `amount`; put actual cash received in `amount_paid` (`0` / deposit / full `amount`). |
| **Cancel + refund** | `shipping = 'cancelled'`, `payment = 'refunded'`, `amount_paid = 0`; log refund date in `notes`. |
| **Cancel + deposit kept** | `shipping = 'cancelled'`, `payment = 'deposit'`, keep forfeited cash in `amount_paid`; note `"Cancelled; deposit forfeited"`. |
| **Partial refund** | Buyer keeps item: reduce `amount` and `amount_paid` to net retained. Returned with restocking fee: `shipping = 'returned'`, `payment = 'refunded'`, `amount_paid = <fee or 0>`. |
| **Size/color exchange** | Because `monthly_sales` excludes `returned`, set original line `shipping = 'returned'`, `payment = 'refunded'`, `amount_paid = 0`, and insert a replacement line (same `order_ref`, new `variant`, `payment = 'paid'`, `shipping = 'pending'`, original `amount` and `amount_paid`) so revenue neither doubles nor vanishes. |

### Stock, fulfillment, and periodic checks

- **Live stock math**: Never store remaining stock in a column; compute it via read-only SQL as
  `stock_counted` minus non-cancelled linked order quantities with `order_date > counted_on`.
- **Same-day recount**: Treat `counted_on` as end-of-day. If the seller logs new orders on the same
  date after a mid-day count, confirm whether they came out of that count and adjust `stock_counted`.
- **Returns don't auto-restock**: `returned` lines stay deducted until inspected and recounted.
- **Fulfillment & privacy**: Put pickup time/place (`fulfillment_type = 'pickup'`) or carrier code
  (`shipping`) in `tracking`; flag `shipped` orders missing `tracking`. Leave unclear prices blank
  with `"To confirm"` in `notes`. Do not store full street addresses unless asked.
- **Before packing, restocking, or monthly close**: Check `orders.notes` (caveats, gift notes,
  forfeited deposits, seller-paid return postage) and `products_and_stock.notes` (supplier/lead time).
- **Summary accuracy**: `fulfillment_radar` counts line items (use `COUNT(DISTINCT coalesce(order_ref, row_id))`
  for parcel counts); `monthly_sales` excludes `cancelled`/`returned` rows and never sums mixed
  currencies; stock math sees only orders linked to `product`. Surface a caveat only if relevant rows exist.

## Optional dashboard

When the seller asks for a visual dashboard or overview page, read
[artifact-blueprint.md](references/artifact-blueprint.md).

## What this template does not do

- Does not collect payments, buy postage, book couriers, or sync automatically with external stores.
