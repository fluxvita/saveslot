# Live Artifact Blueprint — Industry Intelligence Radar

Read this file only when the user asks for a live dashboard, overview page, or visual report (and SaveSlot Artifact pages are available).

Once the Slot has watchlist subjects, signals, and insights (with `signals_inbox` and `watchlist_radar` attached), build a zero-table **Industry Intelligence Radar** Artifact (`spec_version: 1`) with:

- **Parameters**: `signal_window` (`date_range`) and `importance_filter` (`choice`: All / High only / High & Medium).
- **Blocks (Zero-Table 12-col Bento)**:
  1. Row 1 (`full`): 4-KPI `stats` strip with deltas (`Active Watchlist`, `New Signals to Triage`, `High-Impact Unverified`, `Overdue / Failed Checks`).
  2. Row 2 (`two_thirds` + `third`): `area` chart of weekly confirmed signals vs unverified rumors with a signal-noise `band` + `goals` (`Inbox Triage Rate %`, `Primary-Verified Share %`, `Watchlist On-Schedule %`, `Failed Checks Cap` `down_good`).
  3. Row 3 (`two_thirds` + `third`): Monday-aligned 16-week signal density `calendar` heatmap + `donut` chart of active signals by event type (`Regulation`, `Product Launch`, `Funding/M&A`, `Tech Standard`, `Pricing`, `Rumor`).
  4. Row 4 (`half` + `half`): `spans` of regulatory deadlines and ecosystem milestones (`Regulation Effective`, `Standard Rollout`, `Market Shift`) + `bar` chart from `watchlist_radar` showing overdue/failed checks by domain with terracotta `highlight_column` on failed domains.
  5. Row 5 (`two_thirds` + `third`): 4-lane `Signal Triage Board` (`New`, `Needs Verification`, `Reviewed`, `Acted`) + zero-digit dynamic `insight` brief.
  6. Row 6 (`full`): Scope `callout` noting excluded `ignored` noise rows, excluded `paused`/`retired` watchlist items, and manual/scheduled Agent refresh boundaries.
