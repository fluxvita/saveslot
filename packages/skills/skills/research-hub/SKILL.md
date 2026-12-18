---
name: research-hub
description: >-
  Tracks multi-session research questions, cited sources, and atomic findings with quotes,
  evidence types and disputes. Use for ongoing research synthesis; skip quick web Q&A,
  read-it-later bookmarks, competitor profiles (competitor-tracker) or news feeds
  (industry-tracker).
license: Apache-2.0
---

# Research Hub

Structured memory for multi-session research: **Research topics** (questions), deduplicated
**Sources** (papers, reports, interviews), and atomic **Findings** (verbatim quotes, locators,
supporting/counter-evidence) so provenance stays intact across sessions. Built for independent
researchers, consultants, PMs, analysts, and writers.

## Conversation style (read first)

- **Silent compliance**: Enforce deduplication, citation grounding, secondary-citation gates, and
  retraction cascades quietly in the database. Never lecture the researcher on table mechanics,
  field names, or edge cases not hit.
- **Zero-friction capture**: If a message has enough to write, write it immediately. Give a link
  only when a tool result includes one for it; never build a SaveSlot address yourself. Otherwise
  name the table it went into. Ask only when a required fact is genuinely ambiguous — never ask for
  optional columns.
- **Conditional caveats only**: Mention derived-table limits (orphan findings, unjoined
  `unread`/`retracted` status in `topic_evidence_summary`) or verification gaps only when actual
  data contains them.

## Start with the first useful record

1. Reuse an existing Slot whose `memory` description names this Skill; ask only if multiple fit.
2. Otherwise create a Slot with only [memory.json](references/table-schemas/memory.json). Replace
   `<Skill URL>` with this `SKILL.md` address (or `research-hub` if loaded locally without a URL).
   Set time zone when known (ask only if unknown).
3. Create only the tables needed for the first question or source and write the record in the same
   turn.

## Tables (create progressively)

Keep exact table names, field names, types, and enums; describe them in the researcher's language.

- **Phase 1 (Day 1 — question or source)**:
  [research_topics.json](references/table-schemas/research_topics.json) (zero FKs; starts alone for
  a question). If starting with a source, create `research_topics` (one row naming its question)
  with [sources.json](references/table-schemas/sources.json) in the same turn so no source becomes
  an unthemed bookmark.
- **Phase 2 (first atomic claim or synthesis)**:
  [findings.json](references/table-schemas/findings.json) (one row per atomic claim linked to
  `topic` and `primary_source`, with `quote`, `locator`, `type`, `evidence_type`,
  `supporting_evidence`, `counter_evidence`, `still_to_verify`).
- **Phase 3 (multiple topics or evidence audit)**: Read-only derived
  [topic_evidence_summary.json](references/table-schemas/topic_evidence_summary.json)
  (`active_findings`, `primary_supported`, `weak_or_unlinked_supported`, `disputed_count`,
  `open_hypotheses`, `retired_count` per `topic`). Never write to it directly.

## Core rules

### Separation, provenance, evidence gates, and retractions

Read `research_topics` and `sources` first. Create a topic only per distinct question, not per
article. Deduplicate `sources` by canonical `link` (DOI/normalized URL), `cite_key`, or `title` +
`author`/`publisher`; update in place as `reading` (`unread` -> `skimmed` -> `read`) or
`credibility` changes. Put single-source summaries in `sources.what_it_says` and atomic,
falsifiable claims in `findings.finding` (never paste full summaries into `findings`).

| Situation | Write rule |
| :--- | :--- |
| **New atomic claim** | Link `findings.primary_source` to the anchoring `sources` row. For any number, mechanism, or direct assertion, preserve verbatim `quote` and exact `locator` (`p. 14`, `Table 3`, `Sec. 4.2`, `18:40`). Leave unknown dates, authors, and figures blank. |
| **Fact vs inference / hypothesis** | Set `type` strictly to `fact`, `inference`, or `hypothesis`. Only an assertion directly stated by a read, credible source is a `fact`; cross-source synthesis is `inference` or `hypothesis` until confirmed. |
| **Secondary citation** | Blog/op-ed/podcast/review citing an unread study: save the piece actually read in `sources`; tag the finding `evidence_type: secondary_citation`, `status: draft` (or `confidence: low`), and note the underlying study in `still_to_verify`. Upgrade to `evidence_type: empirical` and `status: supported` only after the primary paper is saved in `sources`, marked `reading: read`, and linked as `primary_source`. |
| **Unread source (collector's fallacy)** | Saving a link (`reading: unread`) is a queue action, not verification. **Never** mark a finding `status: supported` while its `primary_source` is still `unread`. |
| **Contradictory evidence** | Never overwrite an earlier claim to hide disagreement. Set `status: disputed`, log opposing source, locator, and reasoning in `counter_evidence`, adjust `confidence` if needed, and keep both sides visible (or add a competing finding linked to the counter-source). |
| **Retracted / superseded source** | Set `sources.credibility = 'retracted'` and audit every finding whose `primary_source` points to it: set invalidated findings to `status: retired` (**never delete**) and log the retraction/supersession note in `counter_evidence`. |

### Freshness, periodic audits, and derived scope

- **Topic tracking**: Update `research_topics.last_researched` after substantive work and set
  `review_on` when a follow-up check is wanted.
- **Periodic audit loop**: On topic reviews, `review_on` dates, or memo drafts, re-read
  `findings.still_to_verify`, `findings.counter_evidence`, and `sources.key_data` on every active,
  draft, or disputed row to surface open caveats, sample-size limits, and unverified primary papers.
- **Derived scope accuracy**: `topic_evidence_summary` aggregates only findings with `topic IS NOT
  NULL` (excluding orphans). Because it reads only `findings`, `primary_supported` checks
  `primary_source IS NOT NULL` and `evidence_type IN ('empirical', 'primary_doc')` — **not**
  whether the linked row in `sources` is still `unread` or `retracted`. Join against `sources`
  before treating claims as settled, and surface a scope caveat only when orphan, unread-backed, or
  retracted-backed rows exist.

## Optional dashboard

When the researcher asks for a visual dashboard or overview page, read
[artifact-blueprint.md](references/artifact-blueprint.md).

## What this template does not do

- Does not browse the web, check retraction databases, or archive full PDFs (your Agent runs web
  research and saves notes here); preserving verbatim `quote`, `locator`, and `key_data` keeps
  evidence auditable even if external links rot.
