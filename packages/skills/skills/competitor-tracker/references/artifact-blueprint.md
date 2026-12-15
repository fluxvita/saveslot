# Live Artifact Blueprint — Competitive Radar

Read this file only when the user asks for a live dashboard, overview page, or visual report (and SaveSlot Artifact pages are available).

Once the Slot has competitors, changes, and `changes_summary` attached, build a live **Competitive Radar** Artifact (`spec_version: 1`) with:

- **Parameters**: `tier_filter` (`choice`: All Tiers / Primary / Secondary / Emerging / Niche) and `activity_window` (`date_range`).
- **Blocks (12-col Bento)**:
  1. Row 1 (`full`): 4-KPI `stats` strip with deltas (`Active Rivals`, `Verified Changes (90d)`, `Unverified Rumors`, `Stale Battlecards (>90d)`).
  2. Row 2 (`two_thirds` + `third`): `stacked_bar` chart from `changes_summary` splitting `Confirmed` vs `Unverified Rumor` by type + `goals` (`Battlecard Freshness %`, `Tier-1 30d Verified %`, `Rumor Triage Rate %`, `Stale Cards Cap` `down_good`).
  3. Row 3 (`half` + `half`): Monday-aligned 16-week competitive move `calendar` heatmap + `donut` chart of tracked rivals by pricing model (`Seat`, `Usage`, `Flat`, `Freemium`, `Open Source`).
  4. Row 4 (`full`): `spans` timeline of major rival launches, pricing shifts, and sunset windows across `Pricing / Packaging`, `Product Launch`, and `M&A / Sunset`.
  5. Row 5 (`two_thirds` + `third`): 1 compact `Battlecards & Freshness` `table` with colored enum pills (`Stale (>90d)`, `Never Verified`, `Fresh`, `Acquired`) + zero-digit dynamic `insight` brief.
  6. Row 6 (`full`): Scope `callout` noting that `changes_summary` includes archived rivals unless joined to `competitors.status`, stale counts check `active` rivals only, and active theses count `holding` / `revised` rows only.
