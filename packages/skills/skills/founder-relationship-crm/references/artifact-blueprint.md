# Live Artifact Blueprint — Founder Raise & Relationship Desk

Read this file only when the user asks for a live dashboard, overview page, or visual report (and SaveSlot Artifact pages are available).

Once `opportunities`, `introductions`, and both derived tables (`fundraising_summary` and `opportunity_radar`) are active, build a zero-table **Founder Raise & Relationship Desk** Artifact (`spec_version: 1`) with:

- **Parameters**: `currency` (`choice`, single-currency filter) and `activity_window` (`date_range`, driving rolling activity deltas without hiding active deals).
- **Blocks** (12-column Bento, zero tables):
  1. Row 1 (`third` + `two_thirds`): `hero` (`Committed + Closed Capital`, signed and wired only) + `goals` (`Seed Round Target`, `Soft-Circled Coverage`, `Warm Intro Conversion`, `Overdue Follow-ups Cap` with `down_good`).
  2. Row 2 (`full`): 4-KPI `stats` strip with deltas (`Active Investors`, `Data Rooms Active`, `Pending Warm Intros`, `Overdue on Me`).
  3. Row 3 (`half` + `half`): 5-stage `funnel` (`Identified -> Warm Intro -> Partner Meeting -> Diligence -> Committed`) + `donut` chart (`Pipeline Capital by Investor Type`).
  4. Row 4 (`half` + `half`): `spans` timeline (`Diligence & Partner Loop Windows` across `Final Diligence`, `Partner Loop`, `Warm Intro`) + `bar` chart (`Active Pipeline Value by Stage` with terracotta `highlight_column` on stages holding overdue founder-owned actions).
  5. Row 5 (`two_thirds` + `third`): 4-lane `board` (`Intro Pending`, `Partner Loop`, `Diligence`, `Committed`) + zero-digit dynamic `insight` brief.
  6. Row 6 (`full`): Scope `callout` documenting single-currency fundraising boundaries, exclusion of partnerships/hiring/passed deals, separation of verbal `soft_circled` from signed commits, and independent promises stored in `tasks`.
