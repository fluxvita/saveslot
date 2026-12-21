# Live Artifact Blueprint — Creator Partnerships

Read this file only when the user asks for a live dashboard, overview page, or visual report (and SaveSlot Artifact pages are available).

Once the Slot has creators, collaborations, and Phase-3 ROI summaries attached, build a live **Creator Partnerships** Artifact (`spec_version: 1`) with:

- **Parameters**: `currency` (`choice`, never mix currencies) and `comp_scope` (`choice`, all models vs specific comp model).
- **Layout & Blocks** (zero-table executive ROI dashboard, 12-column bento grid):
  1. **Row 1 (`third` + `two_thirds`)**: `hero` (`Attributed Campaign Revenue`) + `goals` (`Q4 Campaign Pacing & Efficiency` — budget deployed, GMV target, live deliverables, blended CPM cap `down_good`).
  2. **Row 2 (`full`)**: 4-KPI `stats` strip with `delta_column` (`True Total Spend`, `Verified Views`, `Blended CPM`, `Ghosted Seeding Cost`).
  3. **Row 3 (`two_thirds` + `third`)**: `scatter` quadrant (`Creator Spend vs. Verified Views`, `highlight_column` terracotta top-ROI stars + breakout reach `band`) + `donut` chart (`Spend Mix by Collaboration Type`, isolating ghosted seeding).
  4. **Row 4 (`half` + `half`)**: `bar` chart (`Effective CPM by Platform`, `highlight_column` terracotta over-cap alert + target CPM `band`) + `funnel` (`Outreach to Repeat-Winner Funnel`).
  5. **Row 5 (`two_thirds` + `third`) + Row 6 (`full`)**: 4-lane `board` (`Deliverables & Follow-Up Board`), `insight` (`Campaign ROI Brief`, zero literal digits), and `callout` (`info`) documenting single-currency scope, ghosted seeding retention, unsettled affiliate exclusion, and blank-not-zero views.
