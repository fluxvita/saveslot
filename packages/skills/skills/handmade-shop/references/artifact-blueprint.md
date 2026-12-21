# Live Artifact Blueprint — Handmade Studio Workbench

Read this file only when the user asks for a live dashboard, overview page, or visual report (and SaveSlot Artifact pages are available).

Once the Slot has products, orders, and Phase-3 radars (`production_queue`, `monthly_shop_summary`) attached, build a live **Handmade Studio Workbench** Artifact (`spec_version: 1`) with:

- **Parameters**: `period` (`date_range`) and `currency` (`choice`, single currency only).
- **Layout & Blocks** (zero-table visual dashboard, 12-column bento grid):
  1. **Row 1 (`third` + `two_thirds`)**: `hero` (`Monthly Net After Fees`) + `goals` (`Monthly Revenue Target`, `Bench Hours Load` `down_good`, `On-Time Ship Rate`, `Low-Stock Alerts Cap` `down_good`).
  2. **Row 2 (`full`)**: 4-KPI `stats` strip with deltas (`Gross Sales`, `Remaining Bench Hours`, `Custom Orders In Queue`, `Uncollected Deposits`).
  3. **Row 3 (`two_thirds` + `third`)**: 8-week dual-series `area` chart (`Weekly Revenue` vs `Platform & Shipping Fees` + weekly target `band`) + `donut` (`Revenue by Craft Product Line` — 5 handmade lines).
  4. **Row 4 (`half` + `half`)**: `spans` (`Custom Order Production Windows`: order date to ship-by across `Rush Custom`, `Standard Custom`, `Batch Run`) + `bar` (`Bench Hours by Production Stage` with `highlight_column` terracotta alert on the bottleneck stage).
  5. **Row 5 (`two_thirds` + `third`) + Row 6 (`full`)**: 4-lane `board` (`Spec Confirm`, `Making`, `Finishing`, `Ready to Ship`), `insight` (`Studio Workbench Brief`, zero literal digits), and `callout` (`info`) documenting single-currency isolation, net before raw materials/packaging, unestimated bespoke hours exclusion, and forfeited deposits kept separate from `monthly_shop_summary`.
