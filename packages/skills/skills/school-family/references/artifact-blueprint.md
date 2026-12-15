# Live Artifact Blueprint — Family School Week Hub

Read this file only when the user asks for a live dashboard, overview page, or visual report (and SaveSlot Artifact pages are available).

Once the Slot has upcoming events, action items, optional programs, and Phase-3 radars (`action_radar`, `week_events_radar`) attached, build a live **Family School Week Hub** Artifact (`spec_version: 1`) with:

- **Parameters**: `horizon` (`choice`: `3` / `7` / `14` / `30` days) and `child_filter` (`choice`: `all` or specific child, always keeping `child = 'All'` whole-school events visible).
- **Layout & Blocks** (12-column bento grid):
  1. **Row 1 (`full`)**: 4-KPI `stats` strip with deltas/targets (`Events Next 7d`, `Unassigned Pickups`, `Unpaid School Fees`, `Active Programs`).
  2. **Row 2 (`two_thirds` + `third`)**: 16-week Monday-aligned `calendar` heatmap (`School, Sports & Family Activity Density`) + `donut` (`Events & Activities by Child` + `"All"` whole-school).
  3. **Row 3 (`half` + `half`)**: `spans` (`Breaks, Camps, Field Trips & Activity Terms` across `School Break`, `Field Trip / Early Out`, `Term Enrollment`) + `bar` (`Fees & Dues by Category` with `highlight_column` terracotta alert on unpaid/overdue categories).
  4. **Row 4 (`full`)**: 3 crisp `cards` (`Family Snapshot Cards` for each child + Whole School `"All"` showing weekly events, pickup defaults, and next fee/deadline).
  5. **Row 5 (`two_thirds` + `third`) + Row 6 (`full`)**: 1 compact `table` (`Urgent Pickup & Deadline Triage` with colored `•` enum pills highlighting `Unassigned Pickup` on early dismissal), `insight` (`Sunday Sync Brief`, zero literal digits), and `callout` (`info`) documenting `"All"` whole-school inclusion, USD school `action_items` fee scope, and SQL same-time multi-child collision checks.
