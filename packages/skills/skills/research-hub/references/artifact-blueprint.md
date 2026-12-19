# Live Artifact Blueprint — Research Hub

Read this file only when the user asks for a live dashboard, overview page, or visual report (and SaveSlot Artifact pages are available).

Once `research_topics`, `sources`, `findings`, and derived `topic_evidence_summary` are active, build a **Research Hub** Artifact (`spec_version: 1`) with:

- **Parameters**: `topic_status` (`choice`: Active Topics, All Topics, Paused, Completed) and `activity_window` (`date_range`, driving rolling activity deltas).
- **Blocks** (12-column Bento, 1 compact alert table):
  1. Row 1 (`third` + `two_thirds`): `hero` (`Primary-Backed Findings`) + `goals` (`Sources Read Rate`, `Primary Evidence Ratio`, `Disputed Claims Resolved`, `Retracted & Unread Alerts Cap` with `down_good`).
  2. Row 2 (`full`): 4-KPI `stats` strip with deltas (`Active Research Topics`, `Sources Read`, `Disputed Findings`, `Integrity Alerts`).
  3. Row 3 (`two_thirds` + `third`): `stacked_bar` chart (`Evidence Health by Topic`: Primary Supported / Weak-Unlinked / Disputed / Open Hypotheses) + `donut` chart (`Sources by Type`).
  4. Row 4 (`half` + `half`): 14-week Monday-aligned `calendar` heatmap (`Research & Reading Cadence`) + `bar` chart (`Findings by Evidence Type` with terracotta `highlight_column` on `Secondary Citation` and `Anecdotal` unverified claims).
  5. Row 5 (`two_thirds` + `third`): 1 compact `Integrity & Dispute Alerts` `table` (`findings LEFT JOIN sources` with colored `•` enum pills: `Retracted Source`, `Unread Primary`, `Disputed`, `Secondary Cite`) + zero-digit dynamic `insight` brief.
  6. Row 6 (`full`): Scope `callout` documenting the single-table blind spot of `topic_evidence_summary` (orphan findings and unjoined `sources.reading`/`credibility`) covered by cross-table `LEFT JOIN` alerts.
