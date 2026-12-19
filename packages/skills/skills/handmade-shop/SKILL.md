---
name: handmade-shop
description: >-
  Records handmade products with their making cost and stock, and orders with custom requests,
  progress and payment. Use when the user mentions a new order or custom request, making or
  finishing a piece, materials or stock, or asks what to make or ship next.
license: Apache-2.0
---

# Handmade Shop

Two tables for makers: products with making cost and stock, and orders with custom requests and
progress. See what to make and ship next.

Who it is for: Makers selling jewellery, candles, clothing and other handmade goods on Etsy or on
their own.

## Start with the first useful record

1. Look for an existing Slot made from this template before you create one: its `memory` table's
   description names this Skill. A Slot made earlier may already hold the tables below; use them when
   they fit, and ask which Slot only if more than one could be meant.
2. If no Slot fits, create one with only the `memory` table from
   [memory.json](references/table-schemas/memory.json). Replace `<Skill URL>` in its description with
   the address you read this Skill from (its `SKILL.md`) so SaveSlot can recognize the template. Give
   it the person's time zone when you know it; ask where they are only when you do not.
3. When the person already said something to record, make the table it needs from the references
   below and record it in this turn. Give a link only when a tool result includes one for it; never
   build a SaveSlot address yourself. Otherwise name the table it went into. If they said nothing
   yet, ask what they want to record first.

## Tables

Make a table when the person first needs it, not all at once. Take each one as written: its name,
field names, types, units and time. Leave out fields the person does not need, and add a table or
field only when they ask for one. Describe tables and fields in the person's language.

- [Products](references/table-schemas/products.json): One row per product you make.
- [Orders and custom requests](references/table-schemas/orders_and_custom_requests.json): One row
  per order or custom request.

## How to keep it

### Keep custom requests

Keep each custom request in the buyer’s words. Confirm unclear details before making.

### Track making progress

Move progress through To make → Making → Ready to ship → Shipped, and sort work by ship-by date.

### Stock for ready-made only

Reduce stock only when a ready-made item is ordered and confirmed. Made-to-order work does not use
stock.

### Add tables when needed

Margin = price − making cost. Add a Materials or Suppliers table only when the seller asks.

## Guiding the person

Speak the person's language, plainly, and keep each message short. These are the steps they take; do
the obvious parts without asking.

1. **Connect your Agent.** Add SaveSlot to the Agent you use, and give it access to this Slot.
2. **Add what you make.** Tell your Agent each product, its making cost, price and how many are
   ready, or share your product sheet.
3. **Track orders to shipping.** Send new orders with the buyer’s custom request. Tell your Agent as
   work moves on, and it updates the progress.

## What this template does not do

- Stock here does not change quantities on Etsy, Shopify or other shops.
- Materials are not tracked unless you add a Materials table.
