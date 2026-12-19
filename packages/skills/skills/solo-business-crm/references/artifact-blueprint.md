# Live Artifact Blueprint — Solo Pipeline & Follow-up Radar

Read this file only when the user asks for a live dashboard, overview page, or visual report (and SaveSlot Artifact pages are available).

Once the Slot has active deals and `pipeline_summary` + `deal_radar` are attached, build a live **Solo Pipeline & Follow-up Radar** Artifact (`spec_version: 1`) with:

- **Parameters**: `currency` (`choice`, never mix currencies without FX) and `ball_owner` (`choice`: `all` / `me` / `them`).
- **Layout & Blocks** (zero-table visual CRM cockpit, 12-column Bento grid):
  1. **Row 1 (`third` + `two_thirds`)**: `hero` (`Monthly Retainer Base`) + `goals` (Quarterly Won Revenue, Retainer Floor, Proposal Win Rate, Cold Deals Cap `down_good`).
  2. **Row 2 (`full`)**: 4-KPI `stats` strip with deltas (`Open Pipeline Value`, `Active Retainer Clients`, `Overdue Actions`, `Cold Deals >14d`).
  3. **Row 3 (`two_thirds` + `third`)**: 6-month `area` chart (`Won Revenue` vs. `Retainer Base` + target floor `band`) + `donut` chart (`Revenue by Engagement Type`: `Monthly Retainer`, `Fixed Project`, `Capped Hourly`, `Advisory`).
  4. **Row 4 (`half` + `half`)**: 5-stage `funnel` (`Lead -> Discovery -> Proposal -> Negotiation -> Won`) + `spans` (`Active Client Engagements & Retainer Renewal Windows` across `Retainer Term`, `Fixed SOW`, `Renewal Window`).
  5. **Row 5 (`two_thirds` + `third`) + Row 6 (`full`)**: 4-lane `board` (`Discovery`, `Proposal Sent`, `Negotiating`, `Closing`), `insight` (`Weekly Pipeline Brief`, zero literal digits), and `callout` (`info`) documenting primary-currency scope, uncapped hourly exclusion from money sums, and paused/lost exclusion.
