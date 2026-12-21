---
name: content-studio
description: >-
  Tracks a creator's own inspirations, drafts, multi-platform posts, performance stats, and inbound
  brand deals with invoices, usage rights and exclusivity. Use when logging your content or
  sponsorships; skip brand-side creator outreach, one-off copywriting or general freelance CRM.
license: Apache-2.0
---

# Creator Hub

One workspace for an individual social or UGC creator (YouTube, TikTok, Instagram, X, LinkedIn,
Xiaohongshu, newsletters, podcasts): tracks inspirations, drafts, multi-platform posts with honest
snapshots, and inbound brand deals with invoices, Net terms, usage rights, and exclusivity locks
(use a brand partnerships template for brand-side outreach).

## Conversation style (read first)

- **Silent compliance**: Apply deal-accounting, stats-hygiene, and rights rules quietly in the
  database. Never lecture the creator about table mechanics, field names, or edge cases they did not
  hit.
- **Zero-friction capture**: If a message has enough to write (idea, draft, post, or brand deal),
  write it immediately. Give a link only when a tool result includes one for it; never build a
  SaveSlot address yourself. Otherwise name the table it went into. Ask only when a required fact is
  genuinely ambiguous — never interrogate for optional columns.
- **Conditional caveats only**: Mention a summary exclusion (full-fee `deposit` receivables,
  excluded barter/prospect deals, separate currencies, or manual snapshot stats) only when actual
  data contains it.

## Start with the first useful record

1. Reuse an existing Slot whose `memory` description names this Skill; ask only if multiple fit.
2. Otherwise create a Slot with only [memory.json](references/table-schemas/memory.json). Replace
   `<Skill URL>` with this `SKILL.md` address (or `content-studio` if loaded locally without a URL).
   Set time zone when known (ask only if unknown); note gross vs. net agency fee convention in
   `memory` once established.
3. Create only the single table needed right now and write the record in the same turn.

## Tables (create progressively)

Keep exact table names, field names, types, enums, and `together` groups; describe them in the
creator's language.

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

- **Phase 1 (Day 1 — zero-blocker start)**:
  - [content.json](references/table-schemas/content.json) (one row per piece; omit optional
    `brand_deal` ref if `brand_deals` doesn't exist yet).
  - [inspirations.json](references/table-schemas/inspirations.json) (event log, `found: date`; omit
    optional `became` ref if `content` doesn't exist yet).
- **Phase 2 (first multi-platform post or brand deal)**:
  - [publications.json](references/table-schemas/publications.json) (one row per platform post,
    `content -> content`).
  - [brand_deals.json](references/table-schemas/brand_deals.json) (inbound brand/agency deal; if
    `content` already exists, append optional `content.brand_deal` in one schema draft `auto`).
- **Phase 3 (3+ active pieces or 2+ deals / overview)**: Add read-only derived
  [content_pipeline.json](references/table-schemas/content_pipeline.json) and
  [deal_receivables.json](references/table-schemas/deal_receivables.json). Never write directly.

## Core rules

### Content, posts, deals, invoices, and rights

| Situation | Write rule |
| :--- | :--- |
| **Inspirations vs. adopting** | Keep spotted ideas in `inspirations` (cap scans at 5 fitting rows/day, keep `inspirations.source_link`, merge duplicate event reports). Create a `content` row only when adopted, link `became`, and set `inspirations.status = 'used'` (never `"adopted"`). |
| **Cross-posts, clips & bundles** | One `content` → N `publications` (one per platform); distinct clips with separate workflows get separate `content` rows. One `brand_deals` → N `content` rows (never duplicate `brand_deals` per deliverable). Off-channel `format = 'ugc_asset'` deliverables get **no** `publications` row. |
| **Planned vs. live stats** | Set `published` and `post_link` only after confirmed live. Leave `views`, `engagement`, and `stats_as_of` blank (`NULL`) when unposted or unreported — never `0`. Update numbers in place and stamp `stats_as_of` on each refresh. |
| **Agency cut & barter** | Put featured advertiser in `brand` (for exclusivity) and billing agency/manager in `agency_payer` (blank if direct). Store creator's **net receivable** in `fee` (or gross consistently if invoicing gross; note in `memory`) and log gross + commission % in `source`. Leave `fee` blank (or confirmed `0`) for gifted/barter/affiliate deals and log terms in `source`. |
| **Deposits & Net terms** | Keep full fee in `fee`; on partial deposit set `payment = 'deposit'` and log deposit amount, date, and balance in `source`. Never write `"overdue"` in `payment` — log `unpaid`/`invoiced`/`deposit`/`paid`/`refunded` + `invoice_sent`/`payment_due` so `deal_receivables` computes overdue dynamically. |
| **Usage rights & exclusivity** | Leave `usage_rights_until` blank for `organic_only`/`perpetual` (never fake dates). For `paid_ads`/`whitelisting`, set exact `usage_rights_until`, note start trigger (live date vs. first ad spend) in `source`, and flag `usage_expiring_14d` to pitch extensions. Record both `exclusivity_until` and `exclusivity_scope`. |

### Draft handoff, conflict checks, and summary accuracy

- **Brand review & handoff**: Move client-review pieces to `status = 'in_review'`. Before continuing
  any piece, read `hook`, `draft`, `assets`, `next_step` (plus `brand_deals.deliverables` and
  `source` for mandatory points/revision caps), preserve creator voice, and update `next_step`.
  Never mark an Agent-written draft `ready` until confirmed.
- **Invoicing & exclusivity checks**: Re-read `brand_deals.source` on `deposit` deals before
  invoicing a balance or quoting `unpaid_delivered_value` to subtract collected deposits. Check
  active locks (`exclusivity_until >= saveslot_today()`) and `source` before quoting competing pitches.
- **Summary accuracy**: `deal_receivables.paid_value` counts fully `paid` deals only (partial
  deposits excluded until settled); on `deposit` deals, `unpaid_delivered_value` and
  `overdue_payment_value` sum full `fee` (check `source` for remaining balance). `contracted_value`
  includes `signed`/`delivering`/`delivered` only (excludes `prospect`/`negotiating`/`cancelled`/
  blank-`fee` barter) per currency. `content_pipeline` excludes `published`/`archived`; reach in
  `publications` is manual snapshots excluding `NULL`-view posts and `ugc_asset` deliverables.
  Surface a caveat only if relevant rows exist.

## Optional dashboard

When the creator asks for a visual dashboard or overview page, read
[artifact-blueprint.md](references/artifact-blueprint.md).

## What this template does not do

- Does not publish, schedule posts, or pull live platform analytics; daily inspiration capture needs
  a scheduled browsing Agent. Add `deliverables` or `payments` sub-tables only if asked.
