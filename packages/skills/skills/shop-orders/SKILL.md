---
name: shop-orders
description: >-
  Records products with price, cost and stock, and orders with buyer, items, payment and shipping
  status. Use when the user mentions a new order, a payment or shipment, restocking or a stock
  count, or asks what to ship, what is unpaid or what to reorder.
license: Apache-2.0
---

# Shop Order Book

Two tables for chat sales: your products with stock, and your orders with payment and shipping. Your
Agent picks out what to ship, who to chase and what to restock.

Who it is for: Sellers taking orders through Instagram, WhatsApp, WeChat and other chats.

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

- [Products and stock](references/table-schemas/products_and_stock.json): One row per product, with
  the stock last counted.
- [Orders](references/table-schemas/orders.json): One row per order.

## How to keep it

### Products by name

Keep one row per product. In an order, write the product exactly as it is named in Products. An
order with several products takes one row per product, with the same buyer and date. Keep buyer
names as written and never merge buyers by a similar nickname alone.

### Stock from orders

Left in stock = stock counted − quantities ordered after the count date, excluding cancelled orders.
Calculate it; never type it in. After a recount, replace the count and date. For a restock, set the
count to what is left plus what arrived, dated today.

### Today from orders

Work out today from the orders: unpaid orders need a payment check, paid but unshipped orders need
shipping, and products at or below Restock at need restocking. Do not create a to-do table.

### Record only what is clear

From screenshots or chats, record only what the order needs. Mark unclear items or amounts as To
confirm. Do not store full addresses unless asked.

## Guiding the person

Speak the person's language, plainly, and keep each message short. These are the steps they take; do
the obvious parts without asking.

1. **Connect your Agent.** Add SaveSlot to the Agent you use, and give it access to this Slot.
2. **List your products.** Send your Agent your product list or photos with prices and how many you
   have. It records each product and the date you counted.
3. **Record orders, watch stock.** Tell your Agent about each sale or send a chat screenshot. It
   records the order, and what is left in stock is worked out from your orders.

## What this template does not do

- Recording a payment does not collect it, and recording a shipment does not book a courier.
- Stock here does not sync with your shop or chat apps.
