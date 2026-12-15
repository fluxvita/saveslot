# Live Artifact Blueprint — Resale Profit Book

Read this file only when the user asks for a live dashboard, overview page, or visual report (and SaveSlot Artifact pages are available).

Once `monthly_profit` and `inventory_health` are attached, build a live **Resale Profit Book** Artifact (`spec_version: 1`) with:

- **Parameters**: `period` (`date_range`) and `currency` (`choice`, never mix currencies without an exchange rate).
- **Layout & Blocks** (12-column visual Bento grid):
  1. **Row 1 (`third` + `two_thirds`)**: `hero` (`YTD Net Profit`) + `goals` (Monthly Profit Target, Sell-Through Rate, Inventory Cost Cap `down_good`, Missing Cost Cap `down_good`).
  2. **Row 2 (`full`)**: 4-KPI `stats` strip with `delta_column` and polarity (`Gross Sold Revenue`, `Avg Margin %`, `Active Inventory Cost`, `Missing Cost Items`).
  3. **Row 3 (`two_thirds` + `third`)**: 6-month `area` chart (`Gross Revenue` vs. `Net Profit` + target profit `band`) + `donut` chart (`Net Profit by Platform`).
  4. **Row 4 (`half` + `half`)**: `scatter` chart (`Days to Sell` vs. `Net Profit` with `highlight_column` terracotta fast-flip wins + profit `band`) + 14-week `calendar` heatmap (`Listing & Sale Activity`, Monday-aligned).
  5. **Row 5 (`two_thirds` + `third`) + Row 6 (`full`)**: 1 compact `triage_table` (colored enum pills + `bar_column` for missing-cost sales, returns, and stale stock), `insight` (`Profitability Brief`, zero literal digits), and `callout` (`info`) documenting single-currency scope, missing-cost profit skew, excluded write-offs/supplies/sales tax, and cross-year return behavior.
