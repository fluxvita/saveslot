# Live Artifact Blueprint — Bills & Subscriptions

Read this file only when the user asks for a live dashboard, overview page, or visual report (and SaveSlot Artifact pages are available).

Once the Slot has recurring items (and `burn_summary` is attached), build a live **Bills & Subscriptions** Artifact (`spec_version: 1`) with:

- **Parameters**: `currency` (`choice`, never mix currencies without an exchange rate) and `window` (`date_range`).
- **Layout & Blocks** (12-column bento grid):
  1. **Row 1 (`third` + `two_thirds`)**: `hero` (`Monthly Personal Burn`) + `goals` (`Monthly Budget & Risk Caps` — personal burn vs budget, software cap, trial risk cap with `down_good` polarity).
  2. **Row 2 (`full`)**: 4-KPI `stats` strip with `delta_column` + `polarity` (`Gross Card Outflow`, `Annual Run Rate`, `Act-By Next 14d`, `Trial Risk`).
  3. **Row 3 (`two_thirds` + `third`)**: Dual-series `area` chart (`My Share` vs `Gross Card Outflow` over 6 months + target budget `band`) + `donut` chart (`Personal Burn by Category`).
  4. **Row 4 (`half` + `half`)**: `calendar` heatmap (`Charge & Renewal Density` across 16 weeks) + `spans` Gantt bars (`Trial, Promo & Notice Windows`).
  5. **Row 5 (`two_thirds` + `third`) + Row 6 (`full`)**: Compact `table` (`Upcoming Decisions & Act-By Queue` with `tone_column` enum pills + `bar_column`), `insight` (`Cashflow Brief`, `based_on` summary KPIs, zero literal digits), and `callout` (`info`) stating fixed active plans only (excludes variable bills, free trials, and credit-card transfers).
