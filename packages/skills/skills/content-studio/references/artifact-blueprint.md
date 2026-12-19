# Live Artifact Blueprint — Creator Studio

Read this file only when the user asks for a live dashboard, overview page, or visual report (and SaveSlot Artifact pages are available).

Once the Slot has content, publications, deals, and Phase-3 derived summaries attached, build a live **Creator Studio** Artifact (`spec_version: 1`) with:

- **Parameters**: `currency` (`choice`, never mix deal currencies) and `window` (`date_range`).
- **Layout & Blocks** (zero-table visual dashboard, 12-column bento grid):
  1. **Row 1 (`full`)**: 4-KPI `stats` strip with `delta_column` / `target_column` (`30d Total Views`, `Monthly Sponsor Revenue`, `Receivables Unpaid`, `Published Pieces`).
  2. **Row 2 (`two_thirds` + `third`)**: 12-week dual-series `area` chart (`Total Views` vs `Organic Reach` + weekly target `band`) + `goals` (`Q4 Studio Targets`).
  3. **Row 3 (`two_thirds` + `third`)**: 16-week `calendar` heatmap (`Publishing & Shoot Cadence`) + `donut` chart (`Views Share by Platform`).
  4. **Row 4 (`half` + `half`)**: `spans` Gantt bars (`Brand Usage Rights & Exclusivity Windows`) + `bar` chart (`Recent Piece Performance` with `highlight_column` terracotta viral breakout bars + threshold `band`).
  5. **Row 5 (`two_thirds` + `third`) + Row 6 (`full`)**: 5-lane `board` (`Active Production Pipeline`), `insight` (`Studio Brief`, zero literal digits), and `callout` (`info`) documenting single-currency scope, deposit balance conventions, and UGC exclusion from public views.
