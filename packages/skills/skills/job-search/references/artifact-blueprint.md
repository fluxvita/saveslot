# Live Artifact Blueprint — Job Search Pipeline

Read this file only when the user asks for a live dashboard, overview page, or visual report (and SaveSlot Artifact pages are available).

Once the Slot has applications, interviews, and Phase-3 radars (`search_funnel`, `search_radar`) attached, build a live **Job Search Pipeline** Artifact (`spec_version: 1`) with:

- **Parameters**: `window` (`date_range`), `work_mode` (`choice`: `all` / `remote` / `hybrid` / `onsite` / `flexible`), and `currency` (`choice`, single currency for offer base).
- **Layout & Blocks** (zero-table visual dashboard, 12-column bento grid):
  1. **Row 1 (`third` + `two_thirds`)**: `hero` (`Top Active Offer Base`) + `goals` (`Weekly Applications`, `Warm Referral Share`, `Active Interview Loops`, `Stale Apps Cap` with `down_good`).
  2. **Row 2 (`full`)**: 4-KPI `stats` strip with deltas (`Active Applications`, `Historical Interview Rate %`, `Upcoming Rounds 7d`, `Stale >14d`).
  3. **Row 3 (`half` + `half`)**: Historical-reach `funnel` via `EXISTS(interviews)` (`Applied` -> `Screened` -> `Tech Loop` -> `Final` -> `Offer`) + `donut` (`Applications by Channel`: Referral, Recruiter Inbound, Direct, Job Board, Cold Outreach).
  4. **Row 4 (`half` + `half`)**: 16-week Monday-aligned `calendar` (`Application & Interview Cadence`) + `spans` (`Active Role Timelines`: `Offer Window`, `Final Loop`, `Screening`).
  5. **Row 5 (`two_thirds` + `third`) + Row 6 (`full`)**: 4-lane `board` (`Applied`, `Screening`, `Interviewing`, `Offer`), `insight` (`Pipeline Brief`, zero literal digits), and `callout` (`info`) documenting `search_funnel` current-status snapshot vs SQL `EXISTS` historical reach, annual cash base only in `offer_base`, and `saved` exclusion from stale alerts.
