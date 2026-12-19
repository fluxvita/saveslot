# Live Artifact Blueprint — Shop Orders & Fulfillment

Read this file only when the seller asks for a live dashboard, overview page, or visual report (and SaveSlot Artifact pages are available).

Once the Slot has orders, products, and Phase-3 radars (`monthly_sales`, `fulfillment_radar`) attached, build a zero-table **Shop Orders & Fulfillment** Artifact (`spec_version: 1`) with:

- **Parameters**: `currency` (`choice`, single-currency filter) and `channel` (`choice`: All Channels, Instagram, WhatsApp, TikTok, WeChat, Pop-up, Website).
- **Blocks** (12-column Bento, zero tables):
  1. Row 1 (`third` + `two_thirds`): `hero` (`Monthly Cash Collected`) + `goals` (`Monthly Sales Target`, `On-Time Dispatch %`, `Tracking Coverage %`, `Low-Stock SKUs Cap` with `down_good`).
  2. Row 2 (`full`): 4-KPI `stats` strip with deltas (`Ready to Fulfill Lines`, `Uncollected Balance`, `Overdue 3+ Days`, `Missing Tracking`).
  3. Row 3 (`two_thirds` + `third`): `area` chart (`Weekly Gross Booked vs. Cash Collected` across 8 weeks with target band) + `donut` chart (`Sales Share by Channel`).
  4. Row 4 (`half` + `half`): 14-week Monday-aligned `calendar` heatmap (`Daily Order Volume`) + `bar` chart (`Remaining Stock by SKU` with terracotta low-stock `highlight_column` and safety stock `band`, deducting linked non-cancelled orders dated strictly after `counted_on`).
  5. Row 5 (`two_thirds` + `third`): 4-lane `board` (`Awaiting Payment`, `Ready to Ship`, `Ready for Pickup`, `In Transit`) + zero-digit dynamic `insight` brief.
  6. Row 6 (`full`): Scope `callout` documenting single-currency boundaries, linked post-`counted_on` stock math, manual inspection before recounting returns, and exclusion of cancelled/returned/unpriced lines.
