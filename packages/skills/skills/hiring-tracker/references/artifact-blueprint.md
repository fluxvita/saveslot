# Live Artifact Blueprint — Hiring Pipeline

Read this file only when the user asks for a live dashboard, overview page, or visual report (and SaveSlot Artifact pages are available).

Once the Slot has roles, candidates, and interviews (with `hiring_funnel` and `hiring_radar` attached), build a zero-table **Hiring Pipeline** Artifact (`spec_version: 1`) with:

- **Parameters**: `role_status` (`choice`: `open` vs `all`) and `activity_window` (`date_range`).
- **Blocks (Zero-Table 12-col Bento)**:
  1. Row 1 (`third` + `two_thirds`): `hero` (`Open Seats Remaining`) + `goals` (`Headcount Fill Progress %`, `Scorecard Completion %`, `48h Feedback SLA %`, `Paused-Role Orphans Cap` `down_good`).
  2. Row 2 (`full`): 4-KPI `stats` strip with deltas (`Active Candidates`, `Waiting on Us`, `Missing Scorecards`, `Offer Deadlines (7d)`).
  3. Row 3 (`half` + `half`): 5-stage `funnel` using SQL `EXISTS(interviews)` (`Applied` -> `Screened` -> `Interviewed` -> `Offer` -> `Hired`) + `bar` chart from `hiring_funnel` (`Active` vs `Hired` by source channel with `highlight_column` on the top source).
  4. Row 4 (`half` + `half`): `spans` of active candidate loops and offer deadlines (`Offer Deadline`, `Final Loop`, `Role Paused Alert`) + single-series `hbar` chart separating `We rejected:` from `Candidate withdrew:` reasons.
  5. Row 5 (`two_thirds` + `third`): 4-lane `Active Stage & Waiting-on-Us Board` (`Applied`, `Screening`, `Interviewing`, `Offer`, always surfacing paused-role orphans) + zero-digit dynamic `insight` brief.
  6. Row 6 (`full`): Scope `callout` documenting `hiring_funnel` current snapshot vs SQL `EXISTS` historical reach, live-computed role fill progress, and unaggregated text compensation bands.
