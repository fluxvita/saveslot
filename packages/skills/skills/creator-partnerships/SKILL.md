---
name: creator-partnerships
description: >-
  Brand-side influencer tracker for paid collabs, seeding, fees, product/shipping costs, usage
  rights, views, promo sales and ROI. Use to log or audit brand partnerships; skip creator-side
  sponsorship tracking (use content-studio) or generic outreach advice.
license: Apache-2.0
---

# Creator Partnerships

Brand-side ledger for influencer collaborations and seeding campaigns: reusable `influencers`,
one-row-per-deal `collaborations`, and automatic ROI/pipeline radars. Built for in-house influencer
marketers, DTC founders, and freelance managers (use `content-studio` for creator-side sponsorships).

## Conversation style (read first)

- **Silent compliance**: Apply deduplication, payout, seeding, and attribution rules quietly. Never
  lecture the marketer on table mechanics, field names, or edge cases not hit.
- **Zero-friction capture**: If a message has enough to write, write it immediately. Give a link
  only when a tool result includes one for it; never build a SaveSlot address yourself. Otherwise
  name the table it went into. Ask only when a required fact is genuinely ambiguous — never ask for
  optional columns.
- **Conditional caveats only**: Mention rollup exclusions or distortions (in-flight/ghosted spend,
  uncaptured metrics, mixed currencies, unsettled affiliates, shared codes) only when actual data
  contains them.

## Start with the first useful record

1. Reuse an existing Slot whose `memory` description names this Skill; ask only if multiple fit.
2. Otherwise create a Slot with only [memory.json](references/table-schemas/memory.json). Replace
   `<Skill URL>` with this `SKILL.md` address (or `creator-partnerships` if loaded locally without
   a URL). Set time zone when known (ask only if unknown).
3. Create only the tables needed (`influencers`, `collaborations`) and write the record in the same
   turn.

## Tables (create progressively)

Keep exact table names, field names, types, enums, and `together` groups; describe them in the
user's language.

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

- **Phase 1 (Day 1)**: [influencers.json](references/table-schemas/influencers.json) (one row per
  creator account) and [collaborations.json](references/table-schemas/collaborations.json) (one row
  per campaign deal; update status/metrics in place; new row per new campaign).
- **Phase 3 (5+ collabs or first ROI / CPM / follow-up audit)**: Read-only derived rollups
  [campaign_roi.json](references/table-schemas/campaign_roi.json) (`time_dependency: none`) and
  [pipeline_health.json](references/table-schemas/pipeline_health.json) (`time_dependency: now`).
  Never write to them directly.
- **Expand only when asked**: Add `content_posts` or `affiliate_payouts` child tables only for
  post-by-post multi-post retainers or recurring affiliate payout runs.

## Core rules

### Creator identity, deals, payouts, and metrics

Read `influencers` first and reuse existing rows — match by `profile_link` or normalized `platform`
enum + `handle` (`"IG"` -> `instagram`, `"TT"` -> `tiktok`, `"XHS"` -> `xiaohongshu`; lowercase
standard names on older free-text Slots). A repeat booking for a new campaign is always a **new
row** in `collaborations`, never an overwrite.

| Situation | Write rule |
| :--- | :--- |
| **Talent manager / agency** | Keep creator's own `handle` and `platform` in `influencers`, manager contact in `contact`, full brand cash outflow in `fee`, agency terms in `basis`. |
| **Quote / negotiating** | In `prospect`, `contacted`, or `negotiating`, leave `fee` blank and put ask/counter-offer in `basis`. Fill `fee` only when confirmed (`agreed` or later). |
| **Paid / Gifted / Hybrid** | Cash paid in `fee`, sample COGS in `product_cost`, outbound shipping in `shipping_cost` (bound to `currency`). Pure seeding (`comp_model: gifted`): leave `fee` blank, `payment: not_applicable`. |
| **Affiliate-only (`affiliate`)** | Leave upfront `fee` blank, `payment: unpaid` (or `not_applicable` if zero sales); note commission rate in `basis`. Never enter guessed estimates — write only the **settled payout** into `fee` once approved (`payment: paid` when settled). Still log `product_cost`/`shipping_cost` if samples shipped. |
| **Ghosted seeding box** | Creator got a gifted/hybrid kit and stopped replying: set `status: ghosted`, **keep `product_cost` and `shipping_cost` intact**. Never mark `declined` so sunk kits stay in `total_spend`/`effective_cpm` and rebooking flags Do Not Rebook. |
| **Live post without stats** | Log `views`, `engagements`, `clicks`, `attributed_revenue` with `metrics_as_of`. Leave unpulled metrics `NULL` — never write `0`. |
| **Ephemeral 24h Story-only** | Views expired uncaptured, no deliverables left: `status: completed`, keep `views` blank (never `0`), clear `next_follow_up`, note `"Ephemeral Story only — views expired uncaptured"` in `basis` (`missing_metrics_count` still counts `posted`/`completed` rows with `views IS NULL`). |
| **Shared / overlapping code** | Populate `attributed_revenue` only from a creator-unique code/UTM scoped to that collab's window. For shared/overlapping codes, leave `attributed_revenue` blank (never duplicate store-wide sales) and note the code in `basis`. |

### Pipeline checks, unstructured notes, and rollup scope

- **Evidence-based status**: Advance `prospect` -> `contacted` -> `negotiating` -> `agreed` ->
  `in_production` -> `posted` -> `completed` (or `paused`, `declined`, `ghosted`) only from real
  evidence.
- **Re-read unstructured fields**: Check `collaborations.basis` and `influencers.notes` when (1)
  shortlisting for rebooking (exclusivity conflicts, agency terms, communication quirks), (2)
  reviewing `usage_rights_until` within 14 days (confirm Spark Ads, Meta whitelisting, or raw UGC
  buyout scope and renewal fees before ad spend breaches), and (3) settling invoices or closing
  affiliate/hybrid campaigns (commission rates, deposit splits, shared-code caveats).
- **Rollup scope accuracy**: `campaign_roi` sums `agreed`, `in_production`, `posted`, `completed`,
  `paused`, and `ghosted` per `currency` (never sum across currencies without an FX rate), excluding
  `prospect`/`contacted`/`negotiating`/`declined` and unsettled `affiliate` fees (`fee` blank).
  In-flight, `ghosted`, and `missing_metrics_count` rows temporarily raise `effective_cpm` and lower
  `roas` until live stats land. Surface a caveat only when relevant rows exist.

## Optional dashboard

When the user asks for a visual dashboard or overview page, read
[artifact-blueprint.md](references/artifact-blueprint.md).

## What this template does not do

- Does not read Instagram, TikTok, or YouTube DMs, pull live views, sync e-commerce orders, pay
  invoices, pause ads, or verify ad-disclosure/contract compliance; not a creator-side ledger
  (`content-studio`).
