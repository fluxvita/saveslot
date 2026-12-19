---
name: resale-profit
description: >-
  Records items bought to resell, with purchase price, sale price, fees and dates, so each item's
  profit can be worked out. Use when the user mentions buying something to flip, listing or selling
  an item, fees paid, or asks what they have earned.
license: Apache-2.0
---

# Resale Profit Book

One table, one row per item: what you paid, what it sold for and the fees. Profit is calculated for
you, and items that sit too long stand out.

Who it is for: Individual resellers on eBay, Xianyu, Facebook Marketplace and similar platforms.

## Start with the first useful record

1. Look for an existing Slot made from this template before you create one: its `memory` table's
   description names this Skill. A Slot made earlier may already hold the tables below; use them when
   they fit, and ask which Slot only if more than one could be meant.
2. If no Slot fits, create one with only the `memory` table from
   [memory.json](references/table-schemas/memory.json). Replace `<Skill URL>` in its description with
   the address you read this Skill from (its `SKILL.md`) so SaveSlot can recognize the template. Give
   it the person's time zone when you know it; ask where they are only when you do not.
3. When the person already said something to record, make the table it needs from the references
   below and record it in this turn. Give the record's `open` link. If they said nothing yet, ask what
   they want to record first.

## Tables

Make a table when the person first needs it, not all at once. Take each one as written: its name,
field names, types, units and time. Leave out fields the person does not need, and add a table or
field only when they ask for one. Describe tables and fields in the person's language.

Each table and field in the references has a display name, `label`, in Chinese and English: the
name people see in the web viewer and in Artifacts, while agents and requests use `name`. Keep them,
adding the person's language when it is neither, and give a table or field you add one in their
language (and in English when they mix the two). A display name resolves nothing and helps no
matching: when the person calls a table by a word of their own, put that word in its `aliases` too.
Up to 4 languages, each at most 40 characters on one line without spaces around it; no two tables,
and no two fields of one table, may show the same name in one language. Every agent of this person
reads display names, so write no private words in them. When you change a table, send its `label`
back as `slot_definition` gave it: one left out is removed. A refusal `label_invalid` names the
entry and the rule it breaks: fix that entry and send the document again. The rest is in the
built-in guide (`skill_read slot-document`).

- [Items](references/table-schemas/items.json): One row per item, from buying it to selling it.

## How to keep it

### One item, one row

One physical item per row. Split a bundle into rows and note how its cost was shared.

### Calculate profit

Profit = sold for − purchase price − fees, always calculated, never written by hand. With a missing
purchase price or fee, show known profit or To fill in; never guess.

### Sold means sold

Mark an item Sold only with a sale price and date. An asking price is not a sale price.

### No order table

Do not keep a separate orders table. Leave out buyer details unless the seller asks.

## Guiding the person

Speak the person's language, plainly, and keep each message short. These are the steps they take; do
the obvious parts without asking.

1. **Connect your Agent.** Add SaveSlot to the Agent you use, and give it access to this Slot.
2. **Log what you bought.** Tell your Agent what you bought and what you paid, or share your
   existing spreadsheet. Bundles are split into separate items.
3. **Add the sale, see the profit.** When something sells, tell your Agent the price and fees. It
   marks the item sold and calculates the profit.

## What this template does not do

- Profit comes from the numbers you record; it is not a tax or accounting record.
- Listing and delisting still happen on each platform.
