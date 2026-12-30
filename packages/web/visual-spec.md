# SaveSlot · Web Viewer Visual Specification

> **Look only.** This document specifies the visual design, typography, tokens, layout, and six-state presentation implemented by `@fluxvita/saveslot-web`. It is not part of the Agent or server contract. Block fields, binding shapes, validation rules, shared data semantics, and Agent writing guidance live in [`docs/spec/12-artifacts/02-blocks.md`](../../docs/spec/12-artifacts/02-blocks.md) and [`docs/spec/12-artifacts/03-evaluation.md`](../../docs/spec/12-artifacts/03-evaluation.md). Security headers and CSP live in [`docs/spec/13-web-viewer/01-origins.md`](../../docs/spec/13-web-viewer/01-origins.md). For the chart library selection and trade-offs, see [`artifact-chart-library.md`](../../docs/zh-CN/process/decisions/artifact-chart-library.md) (Chinese).

## 1. Visual Language

The viewer uses a single fixed aesthetic—**Frameless Live Document + Dawn Warm Mist**—in Light and Dark modes. Specs are unaware of themes or colors, and there is no style switcher or per-Artifact theme override.

- **Frameless sections**: data blocks sit directly on the page canvas separated by `1px` top hairlines (`--ssui-line-1`) and generous spacing (`row-gap: 32px; column-gap: 44px`), rather than heavy nested box shadows.
- **Pages of data are plain** (§3.4); what follows is the look of Artifacts and of signing in.
- **Dawn Warm Mist canvas**: a pure-CSS dual-radial atmospheric wash over `#FAF8F5` (Light) or `#121214` (Dark). No remote images, icons, or web fonts are loaded.
- **Single frosted highlight surface**: the frosted vellum card (`.ss-insight-card`) is reserved for `insight` blocks so agent prose reads as visually distinct from raw queried data.
- **Quiet top chrome**: a sticky single-row header (`min-height: 52px`, frosted `--ssui-chrome` backdrop blur) with breadcrumb (`saveslot / <Artifact title>`), language toggle, Light/Dark toggle, and a `···` overflow menu for secondary actions (revisions, health, layout, delete).
- **Strict CSP & plain-text rendering**: zero inline scripts, zero `<style>` tags, zero HTML string tooltips, and zero `dangerouslySetInnerHTML`. Every user and query string renders as plain text; Canvas tooltips escape ECharts rich-text delimiters (`{`, `|`, `}`).

---

## 2. Layout Grid and Breakpoints

Source: `src/styles/viewer.css`, `packages/ui/src/styles/blocks.css`, `packages/ui/src/blocks/ArtifactBlocks.tsx`.

| Area | Desktop (`> 768px`) | Narrow / Phone (`≤ 768px`, tested at `390px`) |
|---|---|---|
| Stage container (`.wv-main`) | `max-width: min(1360px, 92vw)` (`--ssui-stage-max`), padding `18px 28px 56px` | `max-width: 100%`, padding `14px 14px 44px` (`≤ 640px`), `overflow-x: hidden` on `html, body` |
| Block grid (`.ss-bento`) | 12-column CSS Grid (`row-gap: 32px`, `column-gap: 44px`) | Single column (`span 12`, `row-gap: 26px`, `column-gap: 0`) |
| Width mapping | `full` → 12 cols, `two_thirds` → 8 cols, `half` → 6 cols, `third` → 4 cols | All widths collapse to 12 cols (`100%`) |
| Page title (`.wv-detail-title`) | `30px` / `650` / `-0.032em` tracking | `24px` (`≤ 640px`), wraps cleanly |
| Horizontal scroll guarantee | Zero page-level overflow | Zero page-level horizontal scroll at `390px`; wide tables and long calendars scroll only inside their own block container |

Container-width breakpoints used inside individual blocks:
- **Cartesian charts** (`ChartBlocks.tsx`): `clientWidth < 440px` switches multi-series legend to left-aligned (`top: 0; left: 0`), expands `grid.top` from `38` to `54`, and wraps 4+ character labels when forcing all short category ticks (`≤ 7` categories).
- **Spans** (`DataBlocks.tsx`): `containerWidth < 460px` switches each row from side-by-side (`110px–168px` label + track) to stacked (full-width label above track).

---

## 3. Design Tokens (Light & Dark)

Source: `packages/ui/src/styles/tokens.css`, `packages/ui/src/blocks/chart-theme.ts`.

### 3.1 Surfaces, Hairlines, and Ink

| Role | CSS Token | Light (`#FAF8F5`) | Dark (`#121214`) |
|---|---|---|---|
| Page canvas | `--ssui-bg` | `#faf8f5` + warm peach/sky CSS radial mist | `#121214` + subdued amber/cobalt CSS radial mist |
| Top bar chrome | `--ssui-chrome` | `rgba(252, 250, 247, 0.54)` + `blur(12px)` | `rgba(19, 19, 22, 0.56)` + `blur(12px)` |
| Elevated surface (menus, inputs, board cards) | `--ssui-card` | `#ffffff` | `#1b1b1e` |
| Subtle surface (empty boxes, cards, columns) | `--ssui-row` | `#f7f5f1` | `rgba(255, 255, 255, 0.04)` |
| Track / well background | `--ssui-well` | `rgba(55, 53, 47, 0.08)` | `rgba(255, 255, 255, 0.09)` |
| Hairline (section top, table rows) | `--ssui-line-1` | `rgba(55, 53, 47, 0.065)` | `rgba(255, 255, 255, 0.065)` |
| Structural hairline (table header, KPI strip top) | `--ssui-line-2` | `rgba(55, 53, 47, 0.105)` | `rgba(255, 255, 255, 0.10)` |
| Primary ink | `--ssui-ink` | `#1f1f1d` | `#efefea` |
| Secondary ink (body, table cells) | `--ssui-ink-2` | `#4a4945` | `#c2c0b8` |
| Muted ink (labels, axes, subtitles) | `--ssui-ink-3` | `#787774` | `#8e8d87` |
| Faint ink (notes, nulls, timestamps) | `--ssui-ink-4` | `#a2a09a` | `#62615c` |

### 3.2 Editorial Data Palette and Semantic Tones

| Role | Light | Dark | Usage |
|---|---|---|---|
| Series 1–6 (`PALETTES`) | `#2E3A46`, `#5D7791`, `#528B77`, `#C68B53`, `#BA6A63`, `#8D949E` | `#D5DCE4`, `#86A8CA`, `#6FB79D`, `#DDA26B`, `#D6857E`, `#8E96A4` | Line, area, bar, stacked bar, donut, scatter, funnel, spans |
| Ranked bar ramp (`hbar`) | `#2F3A45` at opacity `0.94 → 0.34` | `#CBD4DF` at opacity `0.94 → 0.34` | Top 6 ranked horizontal bars |
| Highlight accent | `#C95D3A` | `#E28362` | `highlight_column` points/bars, over-budget `goals` bar |
| Merged "Other" slice/bar | `#D6D8DC` | `#3A3D44` | 7th+ category merge in `donut` and `hbar` |
| Reference band fill / stroke | `rgba(82,139,119,0.10)` / `0.48` | `rgba(111,183,157,0.12)` / `0.52` | Constant `markArea` and per-row varying `band` |
| Semantic `good` / bg | `#287a56` / `rgba(40,122,86,0.09)` | `#52c794` / `rgba(82,199,148,0.12)` | Positive polarity delta, met goal, `good` table tone, `success` callout |
| Semantic `warn` / bg | `#b66724` / `rgba(182,103,36,0.10)` | `#e59a54` / `rgba(229,154,84,0.12)` | `warn` table tone, `warning` callout, stale insight pill, response-size notice |
| Semantic `bad` / bg | `#c4453b` / `rgba(196,69,59,0.09)` | `#eb7369` / `rgba(235,115,105,0.12)` | Negative polarity delta, over-budget goal, `bad` table tone, query error box |
| Semantic `flat` | `#787774` | `#8e8d87` | Neutral polarity delta or zero change |
| Canvas tooltip (`richText`) | `#1C1D20` bg / `#FFFFFF` ink | `#F3F4F6` bg / `#15161A` ink | Inverted high-contrast Canvas tooltip (`confine: true`) |
| Calendar heatmap (`lv-1`..`lv-4`) | `rgba(73,150,254, 0.24 / 0.46 / 0.72 / 0.96)` | `rgba(92,162,255, 0.22 / 0.44 / 0.68 / 0.94)` | Quantile intensity scale; `lv-0` uses `--ssui-well`; missing/null uses dashed `--ssui-line-2` outline |

### 3.3 Typography

- **Sans**: `-apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", Roboto, sans-serif` (`14px` base, `line-height: 1.5`).
- **Mono**: `ui-monospace, "SF Mono", Menlo, Monaco, Consolas, monospace` (used for pending item IDs in `MarksBanner` and CLI commands).
- **Tabular figures**: all numbers apply `.num` (`font-variant-numeric: tabular-nums`) so columns, KPIs, totals, and durations align vertically.

---

### 3.4 Pages of Data

Every page after signing in is `.wv-shell.is-data`. The viewer is there to show Artifacts: they come first, and what stands behind them (the data, what waits for the person, the connections, the read audit) after them, in words a person uses. IDs, versions and scopes are folded under "Technical details".

- **One width, one left edge**: from `901px` a rail of `232px` has the navigation (the Artifacts by title, the data, pending items; at its foot connections, the read audit and the person). Every page stands beside it, with the same edges (`40px`, at most `1440px` in all). No page sets a width of its own; a page read in one column keeps the left edge. Up to `900px` the rail is a bar at the top.

- **Canvas**: `#fafafa` in Light, `--ssui-bg` in Dark, with nothing behind the data: no mist, no pattern, no drafting rails. Boxes are `--ssui-card` with a `1px` hairline and no shadow; only what lies over the page (menus) has one.
- **Ink**: `#191c21` / `#3f4650` / `#58616b` / `#6b7280`. The main button is ink with light text. Amber marks the open record, and nothing that is pressed.
- **Type**: `12` (labels, headings of columns), `13` (values, controls), `14` (texts to read, `24px` lines), `16` and `22px` (the name of a page, a table or a record).
- **Corners**: `10px` (`--wv-r`) for boxes and controls, `6px` (`--wv-r-s`) inside them, and fully round.
- **Spacing**: multiples of `4px`; `2px` between what belongs together.

#### A table of records

| Part | Look |
|---|---|
| Above it | Two lines. The path, the name, "About this table" (kind, size, description) and the tabs; then the filters, the number of records, the pages and "Display" (records a page, columns). |
| Box | As wide as every page, and as high as it has left (`≥ 641px`): the box scrolls, the page does not. A side with columns out of sight fades. |
| Row | One line, `34px`; what does not fit ends in an ellipsis. Only a row with marks is higher, since every mark is shown. Heading and first column stay in place. |
| By mouse | The edge of a column's heading sets its width (`64` to `960px`; a double click fits it to its content), and from then on all widths stay fixed. A heading dragged further than `5px` takes its column to where the line stands; Escape gives up. The first column stays first. By keyboard on a heading: Shift with an arrow moves it, with Alt too it sets the width. Kept on this device; "Display" puts it back. |
| Title | First, `600`. The fields of the external key are last. |
| Kind (`.wv-kind`) | An `enum`, or a short text with a few values that repeat: a round tag with a dot, one of six colors, none of them red, orange or amber, which would read as something wrong. What starts with a digit is an amount or a date and not a kind. The words say it; a color only finds the same one again and has no meaning of its own. |
| Number | Right-aligned, tabular, the unit in `12px` muted. |
| Address | The site only (`01-origins.md` §4). |
| Long text | Muted, `300px`. |
| No value | A faint dash. |
| `≤ 640px` | Cards with the title and four fields: the required ones first, the external key last. A record without a page of its own (of a derived or a linked table) has every field on its card. |

#### A record beside its table

From `1024px` on a click on a row opens it beside the table (`clamp(400px, 36vw, 560px)`), in `200ms`, or at once where the person asked for less motion. The table keeps its columns, and the row a tint and an amber edge. Up and Down go to the next record, Escape closes it and gives the focus back to its row. From the top: the name, the marks, the short values two to a line, the long texts one under another (folded after 8 lines when long), then the external key, the ID and the names of the empty fields. Below `1024px` a click opens the record's page.

## 4. Shared Six-State Presentation Rules

Every block participates in the same six visual states (`packages/ui/src/blocks/StateParts.tsx`, `packages/ui/src/blocks/ArtifactBlocks.tsx`):

| State | Visual treatment |
|---|---|
| **Normal** | Frameless `.ss-card` section (`border-top: 1px solid var(--ssui-line-1)`, `padding: 22px 0 4px`) with `15px` 600 title (when present), block visualization, optional `MarksBanner` (status lamp + count breakdown + up to 5 mono item tags + `+N`), and optional `12px` `--ssui-ink-4` `note` footer. |
| **Empty** | Zero-row query renders `.ss-empty-compact` (`--ssui-row` bg, `1px solid var(--ssui-line-1)`, `9px` radius, `12.5px` `--ssui-ink-3` text: "No record yet"). Individual `null` scalar values render muted (`--ssui-ink-4`) with the same label rather than `0`. |
| **Error** | Query failure (`failed`), timeout (`skipped`), removed slot (`source_removed`), or scalar multi-row mismatch (`binding_shape`) replaces **only that block's body** with `.ss-empty-compact` + status lamp (`bad` red lamp for errors/removed; `unk` slate lamp for skipped timeout) and error code/reason. Other blocks on the page keep rendering normally. Unknown future block types render a neutral `.ss-empty-compact` notice (`Update required (unknown block: <type>)`, per [`01-spec-format.md`](../../docs/spec/12-artifacts/01-spec-format.md) §7) while preserving `width`, `title`, and `note`. |
| **Truncated** | When `truncated: true`: section header displays a neutral pill badge (`.ss-badge.neutral`); `table` and `timeline` footers show the "Showing first N…" caption; if `truncated_by === "response_size"`, a `ResponseSizeNotice` with a `warn` lamp appears below the body. **`donut` never draws partial proportions**—it replaces the chart with `.ss-empty-compact` explaining that proportions cannot be shown in full. |
| **Narrow (`390px`)** | Grid collapses to single column (`≤ 768px`), stage horizontal padding tightens to `14px` (`≤ 640px`), KPI strips switch to 2 columns with odd-last full span, wide tables scroll inside `.ss-tbl-wrap` with a sticky 1st column and right fade hint, `board` switches to column-selector tabs, `spans` stacks labels above tracks, and `calendar` scrolls inside `.ss-cal-cols-wrap`. Whole-page horizontal overflow stays `0px`. |
| **Dark** | Activated via `[data-theme="dark"]` on `<html>`. All tokens swap cleanly without layout shift; ECharts instances re-register `ss-editorial-dark`, redraw with lifted dark palette and inverted `#F3F4F6` Canvas tooltip, and `insight` softens to dark translucent glass (`rgba(255,255,255,0.045)`). |

---

## 5. Block-by-Block Six-State Matrix

### 5.1 Core Blocks (11)

| Block | Normal | Empty (0 rows / `null`) | Error (`failed` / `skipped` / `source_removed` / multi-row) | Truncated | Narrow (`390px`) | Dark |
|---|---|---|---|---|---|---|
| **`hero`** | Horizontal flex header: `18px` 600 title + optional `13px` muted note on left; optional right-aligned headline metric (`34px` tabular numeral + `0.56em` muted unit) under its `12px` label. | Without `query`: unaffected. With `query` returning 0 rows: right value slot shows `.ss-empty-compact`. Scalar `null` value renders in muted `15px` `--ssui-ink-4`. | Query error / `source_removed` / `skipped` / `> 1` rows (`binding_shape`): title & note stay visible; right value slot shows `.ss-empty-compact` (`bad` or `unk` lamp). | Shows `ResponseSizeNotice` when `truncated_by === "response_size"`. | Flex wraps (`flex-wrap: wrap`); value block drops cleanly below title with zero clipping. | `--ssui-ink` title & numeral, `--ssui-ink-3` note/unit on `#121214` canvas. |
| **`section`** | Borderless editorial divider (`padding-top: 10px`): `14px` 600 `--ssui-ink-2` heading + optional flush-right `12px` `--ssui-ink-4` note. | N/A (no query). | N/A (no query). | N/A (no query). | Heading and note wrap cleanly (`flex-wrap: wrap`). | `--ssui-ink-2` heading, `--ssui-ink-4` note. |
| **`stats`** | Frameless metric strip separated by `1px` `--ssui-line-2` top hairline and vertical `--ssui-line-1` dividers (`1–4` equal columns). `KpiValue` auto-fits via `ResizeObserver` (`34px` → `24px` `is-long` → `19px` `is-xlong`, or `20px`→`15px` inside `third` width) without ellipsis. Label, value and footer are three rows the items share (`subgrid`): values are level also beside a label of two lines, and an item without a footer leaves that row empty. In `third` the items are two to a row, each row starting at the block's edge. Optional footer shows polarity-colored delta (`▲`/`▼`/`—`) and context or target line. | 0 rows: replaces strip with `.ss-card` + `.ss-empty-compact`. Individual `null` cell: renders muted `15px` `--ssui-ink-4` ("No record yet") while sibling metrics stay normal. | Query error / `skipped` / `source_removed` / `> 1` rows: replaces strip with `.ss-card` + `StateBox` preserving block title & note. | Shows `ResponseSizeNotice` if `truncated_by === "response_size"`. | `≤ 640px`: switches to 2-column grid with horizontal hairlines; an odd last item spans full width (`grid-column: 1 / -1`); base numeral steps to `24px` → `17px`. | Vertical/horizontal hairlines soften to `rgba(255,255,255,0.065–0.10)`; polarity deltas use dark-mode `--ssui-good`/`--ssui-bad`. |
| **`chart` (`line`, `area`, `bar`, `stacked_bar`, `scatter`)** | Lazy-loaded ECharts 6 Canvas (`min-height: 228px`). Soft dashed Y gridlines (`--ssui-line-1`), Wilkinson-snapped Y axis for `line`/`area` (and for `bar`/`stacked_bar` with a `band`), `null` gap breaks per `02-blocks.md §3`, dates and instants placed by their real distance (ticks at dates with data, thinned from the first on; bars evenly spaced where they have no room, with a `12px` `--ssui-ink-4` note below the canvas, and another when rows have no date), optional translucent `band` (constant `markArea` or per-row dashed area; its name with a small swatch in a line of its own above the canvas, right-aligned, left-aligned below `440px`, wrapping when long, never over the data), terracotta `highlight_column` emphasis, Canvas `richText` tooltip on hover. `area` adds vertical gradient fill (`0.18` at the line in light, `0.24` in dark, to `0`); `line` stays unshaded. | 0 rows: `.ss-empty-compact` (ECharts chunk not initialized). `line`/`area` with no series of two points: no canvas, the points as a list (`.ss-few`: date, series with its color, value `18px` 600), the `band` with them, and a `12px` note. Sparse `null` points break lines cleanly without filling zero (`02-blocks.md §3`). | Query error / `skipped` / `source_removed`: `StateBox` replaces chart body; section title & note remain. | Header shows neutral truncation badge; `ResponseSizeNotice` if cut by response size; chart plots returned rows faithfully. | Container `< 440px`: multi-series legend aligns left (`top: 0`, `grid.top: 54`, `min-height: 255px`); short categorical X labels wrap to 2 lines; long axes auto-hide overlaps (`hideOverlap: true`); tooltip stays confined (`confine: true`). | Re-mounts ECharts theme `ss-editorial-dark` with lifted dark series palette, translucent dark band, and `#F3F4F6` / `#15161A` Canvas tooltip. |
| **`chart` (`hbar`)** | Native React/CSS ranked list (no ECharts loaded). Sorted descending with `NULLS LAST`; top 6 rows use stepped slate opacity ramp (`0.94 → 0.34`), 7th+ merge into muted "Other (N)" row; `highlight_column` tints value and bar in terracotta. Label and right-aligned value sit above a `5px` rounded pill track so text never clips. | 0 rows: `.ss-empty-compact`. Null values show muted text with `0%` bar fill. | `StateBox` replaces list body. | Header shows neutral truncation badge; renders returned rows. | Stacked label/value row wraps long category names gracefully; track fills `100%` width with zero overflow. | Stepped `#CBD4DF` bar ramp, `#3A3D44` Other bar, `#E28362` highlight. |
| **`chart` (`donut`)** | Lazy-loaded ECharts 6 Canvas ring (`185px` height, `68%–86%` radius, `padAngle: 2`) with centered total figure + native aligned legend table below (`swatch + name + value + %`). Top 6 descending slices + merged "Other (N)". | 0 rows or no non-negative values (`02-blocks.md §3`): `.ss-empty-compact` ("No record yet"). | `StateBox` replaces donut body. | **Refuses to render ring**: displays `.ss-empty-compact` ("Too much data to show proportions in full") + header truncation badge. | Single-column centered ring + full-width legend rows with `ellipsis` on long category names. | Dark series palette + `#3A3D44` Other slice + inverted Canvas tooltip. |
| **`table`** | Full-width borderless horizontal-rule table (`1–8` cols). Numeric columns right-align with tabular numerals; `enum` columns render dot-prefixed `.ss-pill`; `tone_column` applies `good`/`warn`/`bad` color, and renders a colored `text` cell as the same pill (except in column 1 over a bar); a pill too long for its cell ends in an ellipsis; `bar_column` draws a subtle `2.5px` baseline proportional underline under column 1. Shows first 10 rows with inline expand/collapse toggle (`ss-fold-btn`). | 0 rows: `.ss-empty-compact`. `null` cells render muted `--ssui-ink-4`. | `StateBox` replaces table body. | Header shows truncation badge; footer changes total caption to "Showing first N…" alongside expand button; `ResponseSizeNotice` if response-size cut. | `≤ 640px`: tables with `> 3` cols scroll inside `.ss-tbl-wrap` (`min-width: 480px`), keeping col 1 sticky (`max-width: 132px`, opaque `--ssui-bg` backing), adding a right-edge fade mask (`24px`) and swipe hint in footer. Zero page scroll. | Row hover uses `rgba(255,255,255,0.04)`; sticky col uses `#121214` backing; tone pills use dark semantic tokens. |
| **`cards`** | Responsive auto-fit grid (`minmax(210px, 1fr)`, `10px` gap) of subtle tinted cards (`--ssui-row`, `10px` radius, `1px` `--ssui-line-1` border): `13px` 600 title, muted subtitle, up to 4 label/value field rows. Folds after 12 cards with expand toggle. | 0 rows: `.ss-empty-compact`. | `StateBox` replaces grid. | Header shows truncation badge; footer shows total & fold toggle when `> 12` rows. | Auto-fits to single column at `390px`; field values wrap (`word-break: break-word`). | Dark translucent `--ssui-row` card fill with subtle white hairline border. |
| **`list`** | Clean vertical stack of single-row items separated by `--ssui-line-1`: truncated primary label on left, right-aligned tabular secondary value (`--ssui-ink-3`). Folds after 20 rows. | 0 rows: `.ss-empty-compact`. | `StateBox` replaces list. | Header shows truncation badge; fold footer when `> 20` rows. | Primary text truncates with ellipsis (`min-width: 0`); secondary value stays `white-space: nowrap` without overflowing. | `--ssui-ink` primary, `--ssui-ink-3` secondary, subtle dark row dividers. |
| **`timeline`** | Entries ordered ascending by `time_column` (earliest first, null timestamps last, per `02-blocks.md §5`) and grouped by local date under muted date-count headings, connected by a `1.5px` vertical rail with `7px` slate dots. On full-width desktop with `≥ 6` entries, flows into a balanced 2-column CSS column layout (`column-gap: 28px`, `break-inside: avoid`). Folds after 30 rows. | 0 rows: `.ss-empty-compact`. | `StateBox` replaces timeline. | Header shows truncation badge; footer shows "Showing first N…" and expand toggle when `> 30` rows. | `≤ 768px`: collapses to 1 column (`column-count: 1`). | `--ssui-blue` (`#D5DCE4`) rail dots ringed by `--ssui-card` halo on dark rail. |
| **`text`** | Frameless `.ss-card` with optional title and `14px` / `1.7` line-height plain text (`white-space: pre-wrap`), interpolating scalar `{{query.column}}` inline. | Missing/empty referenced scalar renders "No record yet" inline; `text` without references renders verbatim. | Failed/skipped/multi-row referenced scalar resolves inline to localized unavailable text without crashing surrounding prose; `MarksBanner` aggregates marks from referenced queries. | Shows `ResponseSizeNotice` if any referenced query was cut by response size. | Single-column full-width prose; wraps cleanly at `390px`. | `--ssui-ink-2` (`#C2C0B8`) editorial reading contrast. |
| **`callout`** | Rounded notice box (`14px` radius, `13px 16px` padding, `1px` `--ssui-line-2` border) tinted by `tone`: `info` (`--ssui-blue-soft`), `success` (`--ssui-good-bg`), `warning` (`--ssui-warn-bg` + `--ssui-warn` ink). Supports `{{query.column}}` interpolation. | Same inline scalar empty fallback as `text`. | Same inline scalar error fallback as `text`, plus `MarksBanner` for referenced queries. | Shows `ResponseSizeNotice` if any referenced query was cut by response size. | Full-width box with comfortable `13px 16px` padding. | Dark-mode soft tinted backgrounds (`0.11–0.12` alpha) preserve text legibility. |
| **`insight`** | Soft frosted vellum card (`.ss-insight-card`, `16px` radius, `blur(16px)`, subtle shadow) with sparkle icon header, optional amber "Data updated" pill when `blocks_meta[id].stale === true`, interpolated plain-text reading, and muted metadata footer (`written_at` + `based_on` query names). The text folds after 2 lines at `full` width, after 11 in a narrower block, and after 5 at any width `≤ 768px`; "Expand" shows only when it is cut. | Same inline scalar empty fallback as `text`. | Same inline scalar error fallback as `text`; `MarksBanner` merges all `based_on` + body-referenced queries. | Shows `ResponseSizeNotice` if any `based_on` or body-referenced query was cut by response size. | Full-width vellum card; header pill wraps cleanly; metadata wraps across lines. | Translucent charcoal glass (`rgba(255,255,255,0.045)`, `rgba(255,255,255,0.08)` border, deep subtle shadow). |

### 5.2 Graduated Blocks (`02-blocks.md §5.1`, 5 Blocks)

| Block | Normal | Empty (0 rows / `null`) | Error | Truncated | Narrow (`390px`) | Dark |
|---|---|---|---|---|---|---|
| **`goals`** | Responsive grid (`minmax(220px, 1fr)`, `20px 28px` gap). Each goal displays name + polarity-colored `%` (or by how much a `down_good` ceiling is passed, "Over by ¥44"; for `down_to`, what is left, "0.7 kg to go", without color, or "Reached"), a `5px` rounded progress bar (`--ssui-blue` neutral, `--ssui-mint` met, `--ssui-orange` over-limit), and `current / target` caption. | 0 rows: `.ss-empty-compact`. `null` current or target renders muted "No record yet", with no badge and no bar. No track is drawn where there is no bar: a `down_to` row without a start, a target of 0 to reach. | `StateBox` replaces grid. | Header shows truncation badge; renders returned goals. | Single column at `390px`; goal labels and figures align cleanly without clipping. | Lifted `--ssui-mint` (`#5EB894`), `--ssui-orange` (`#E28362`), and dark track well. |
| **`calendar`** | Native week-column heatmap with top-right 5-step intensity legend (`Less … More`), the first and last date in the reader's language at its left, left Mon/Wed/Fri/Sun labels, month headers (skipping adjacent collisions `< 2` weeks apart), and auto-sized cells (`10px–18px`, gap `2px–3px`). Quantile scale (`q25/q50/q80`) colors positive days; `0` uses `--ssui-well`; `null` or missing days render dashed `--ssui-line-2` empty outlines. | 0 rows: `.ss-empty-compact`. Missing dates inside range draw dashed empty cells (never filled as `0`). | `StateBox` replaces calendar. | Header shows truncation badge; renders returned date span. | Wide multi-month spans scroll horizontally inside `.ss-cal-cols-wrap` and auto-scroll right to the most recent week; a side with weeks out of sight fades over `28px` (no fade at the end of the scroll); outer block never overflows `390px`. | Dark blue alpha ramp (`rgba(92,162,255, 0.22–0.94)`), dashed dark outlines for missing days. |
| **`board`** | Read-only column grid (`1–5` columns, `--ssui-row` lanes with count badges and `--ssui-card` item cards showing 2-line clamped title, value, and meta). Shows 3 cards per column by default with per-column expand toggle. Declared empty `groups` lanes show centered "No record yet". | 0 rows overall: `.ss-empty-compact`. Empty individual group lane: centered `.ss-empty-compact` inside lane. | `StateBox` replaces board. | Header shows truncation badge; renders returned rows into lanes. | `≤ 640px`: hides side-by-side grid and renders top stage-selector tabs (`Group (N)`); tapping a tab shows that single full-width column. | Dark `--ssui-row` lanes and `#1B1B1E` cards with crisp contrast. |
| **`spans`** | Horizontal Gantt-style stage tracks with top stage color legend, row label + segmented rounded bars scaled between earliest start and latest end (or `evaluation.at` for `null` ongoing end dates), and bottom min/max date axis. Inline stage label renders only when measured segment width fits; clicking any row toggles an inline detail panel listing dates and day durations. | 0 rows: `.ss-empty-compact`. | `StateBox` replaces spans. | Header shows truncation badge; renders returned spans. | Container `< 460px`: switches row layout to stacked (`.is-stacked`) with full wrapping label above the full-width track; inline detail panel wraps cleanly. | Dark editorial palette colors for stages with high-contrast `#15161A` segment text over dark `--ssui-well` tracks. |
| **`funnel`** | Native centered vertical stage stack (no ECharts loaded): colored rounded bars (`32px–50px` height, `28%–100%` proportional width, series palette) showing stage name + formatted count. Zero/null stages degrade to a compact centered hairline indicator (`--ssui-line-3`) with muted caption. | 0 rows: `.ss-empty-compact`. | `StateBox` replaces funnel. | Header shows truncation badge; renders returned stages. | Centered proportional bars scale cleanly within `390px` padding; zero-value labels stay legible. | Dark editorial series fills with high-contrast `#15161A` bar labels. |

### 5.3 Unknown Block Fallback

Per [`01-spec-format.md`](../../docs/spec/12-artifacts/01-spec-format.md) §7, when a Spec contains a block `type` not yet implemented by this viewer build, `ArtifactBlocks.tsx` renders a frameless `.ss-card` preserving `width`, `title`, and `note`, with a neutral `.ss-empty-compact` placeholder showing `"Update required (unknown block: <type>)"` (localized in Chinese as `"这个区块需要更新（未知类型：<type>）"`). Sibling blocks and page layout remain unaffected in Light and Dark modes at `1440px` and `390px`.
