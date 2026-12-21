# Live Artifact Blueprint — Project Engineering Cockpit

Read this file only when the user asks for a live dashboard, overview page, or visual report (and SaveSlot Artifact pages are available).

Once `task_brief` and `decision_brief` are attached, build a live **Project Engineering Cockpit** Artifact (`spec_version: 1`) with:

- **Parameters**: `activity_window` (`date_range` for handoffs and milestones) and `task_focus` (`choice`: `open`, `attention`, `high_priority`).
- **Layout & Blocks** (zero-table visual cockpit, 12-column Bento grid):
  1. **Row 1 (`full`)**: 4-KPI `stats` strip with deltas (`Active Decisions`, `Open Tasks`, `Needs Review`, `Verified Handoffs`).
  2. **Row 2 (`two_thirds` + `third`)**: `stacked_bar` chart (`Decisions & Tasks by Area`) + `goals` (`Milestone Completion`, `Verified Handoff Rate`, `Zero Unreviewed Conflicts` `down_good`, `Active Temp Hacks Cap` `down_good`).
  3. **Row 3 (`two_thirds` + `third`)**: 16-week `calendar` heatmap (`Engineering Session & Handoff Cadence`, Monday-aligned) + `donut` chart (`Open Work by Area`).
  4. **Row 4 (`half` + `half`)**: `spans` (`Active Workstreams & Temp Hack Expiry Windows` across `Project Milestone`, `Migration Window`, `Temp Hack Expiry`) + `bar` chart (`Open & Blocked Tasks by Module` with `highlight_column` terracotta bottleneck alert).
  5. **Row 5 (`two_thirds` + `third`) + Row 6 (`full`)**: 4-lane `board` (`Blocked`, `Needs Review`, `In Progress`, `Up Next`), `insight` (`Session & Architecture Brief`, zero literal digits), and `callout` (`info`) explaining exclusions of session hacks, proposed/superseded/deprecated rules, and done/cancelled tasks from active counts.
