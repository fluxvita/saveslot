# @fluxvita/saveslot-ui

## 0.7.3

### Patch Changes

- d9f2cc8: On a phone, a table of an Artifact whose columns fit once their labels take two lines is no longer scrolled sideways where the browser's font is a wide one.
- Updated dependencies [ae972cd]
- Updated dependencies [213162f]
- Updated dependencies [b01ef47]
- Updated dependencies [d093e92]
- Updated dependencies [ebe2f90]
- Updated dependencies [49c3b37]
  - @fluxvita/saveslot-contract@0.7.3
  - @fluxvita/saveslot-artifact@0.7.3

## 0.7.2

### Patch Changes

- f255782: In the layout editor, moving a card to the top or the bottom with the keyboard keeps the focus on that card, on its other move button. It used to be lost, and the next Tab started from the top.
- d315cbb: An Artifact's table in a narrow block (768 px or less, as on a phone) keeps its first three columns in sight. Long text takes two lines and opens when pressed; numbers and dates are never cut. Before, a table of four or more columns cut off its third on a phone.
- Updated dependencies [4893375]
- Updated dependencies [59b7f52]
  - @fluxvita/saveslot-contract@0.7.2
  - @fluxvita/saveslot-artifact@0.7.2

## 0.7.1

### Patch Changes

- 99c49f9: An Artifact is shared in one dialog of the web viewer, and what is done there takes effect at once: add a person by email address, or let anyone with the link see it; copy the link or reset it; remove a person; see what changed when it is paused, and resume it. Nobody accepts an invitation any more, and nothing has to be confirmed a second time. The page of an Artifact says who can see it, the list marks the public ones, and `/artifacts/{id}#share` opens the dialog.
  
  On the command line, `saveslot artifact share` now opens that dialog instead of making an invitation: an agent can run a command too, so a command gives access to nobody. It takes `--print` in place of `--yes`, and exits with 4 on a server without the web viewer: such a deployment can no longer add shares, only list and remove them. `saveslot artifact unpublish` is new, `saveslot artifact unshare` takes a share only, and `saveslot artifact share-confirm` is gone. The client has `artifacts.unpublish`, and no longer `artifacts.invite` and `artifacts.confirmShare`; the types of an invitation to an Artifact are gone from the contract; `artifact.shares` still has `invitations`, always empty, for the command line of 0.7.0. An invitation or a confirmation of one still waiting from before the upgrade is listed by `saveslot approve`, and can only be rejected.
- 99c49f9: Server mode: what is shared opens on a page of its own, `/s/`, for anyone with the link of a public Artifact and, once signed in, for the people it was shared with. The page runs in a sandbox: it cannot reach the visitor's session or act for them. The former page `/shared/…` is gone.
- Updated dependencies [99c49f9]
- Updated dependencies [99c49f9]
- Updated dependencies [99c49f9]
- Updated dependencies [99c49f9]
- Updated dependencies [99c49f9]
  - @fluxvita/saveslot-artifact@0.7.1
  - @fluxvita/saveslot-contract@0.7.1

## 0.7.0

### Minor Changes

- a9dc705: In an Artifact's table, a `text` cell that `tone_column` colors is now shown as a tag, with a dot before it, the way an enum value is. It was bold text in that color. So a state the query words with `CASE` ("Overdue") looks like one read from an enum field. This changes saved pages, and pages of others that use `@fluxvita/saveslot-ui`. The same as before: a cell without a tone, an empty cell, a cell of any other type, and the first column when `bar_column` draws a bar behind it. A tag too long for its cell now ends in an ellipsis.
  
  The writing guidance an agent reads (`artifact_blocks`) changes where following it made a page worse: the width of a calendar goes by its number of weeks; the first N rows are asked for with `LIMIT` in the SQL, not with `max_rows`, which marks the block as showing only a part; `tone_column` takes `good`, `warn` and `bad` only, and color is not to be the only sign of a state. New in it: how to put numbers from several sources in one `stats`, and what a funnel counts.
- e470589: Small corrections to how the blocks of an Artifact are shown. Saved pages change without a change to them:
  
  - `calendar`: the first and the last date are written above it, and on a narrow screen a side with more weeks out of sight fades. Where the reader scrolled it stays when the width of the screen changes; it went back to the latest week.
  - `insight`: the text folds after 11 lines, not 2, in a block that is not a whole row wide, and after 5 on a phone.
  - `stats`: each item has its label, value and foot from top to bottom, whether it has a foot or not, and the values of a row are level. In a block of width `third` the second row starts where the first does.
  - `chart` of kind `line` or `area`: when no series has two points with a value, the points are listed with their values and the reference band, under them "Not enough data for a trend". Before, it was an almost empty chart.
  - `chart` of kind `area`: the fill is darker, so that it is told from a line chart.
  
  For a page that embeds `@fluxvita/saveslot-ui`: in the exported type `UiStrings`, `chartTooFew` and `chartBand` are new. The class names `is-plain`, `has-foot` and `ss-kpi-inner` are gone.
- 0764f51: A chart of an Artifact whose horizontal axis is a date or an instant places the values by their real distance, so that a gap in the records can be seen. Before, `line`, `area`, `bar` and `stacked_bar` gave each row the same step, whether a day or a month lay between two of them.
  
  What changes on saved pages, without a change to them:
  
  - Dates that are not evenly spaced are no longer drawn so. Bars over dates are as wide as the smallest distance allows. Where they would be too thin to see, or two rows have the same date, they are evenly spaced as before, and a note below the chart says why. This is judged at the width the chart has, so it can differ between a phone and a wide screen. Bars over instants stay evenly spaced.
  - A chart over time runs from the earliest to the latest, also when its query sorts the other way.
  - A row without a date is not drawn, and a note says how many there are. When no row has one, the chart shows "No record yet".
  - On an axis of instants the ticks are at midnights or whole hours in the slot's time zone, in a `scatter` too.
  - A line over time with more than 60 rows shows its highlighted points, and those with no line on either side.
  - The name of a reference band (`band`) is above the chart, beside a small swatch of its color, no longer in the chart, where it could cover a value. This is so for every chart, over time or not.
  - Where several rows of a line have the same time, hovering lists each of them.
  
  For a page that embeds `@fluxvita/saveslot-ui`: in the exported type `UiStrings`, `chartUndatedRows` and `chartEvenBars` are new.
- 70a5997: An Artifact says when the tables it uses last changed, beside the time it was queried: "Tables used last changed Dec 26, 21:04". The evaluation (`ArtifactEvaluation`) carries it as `tables_changed_at`. It is optional: absent when the Artifact reads linked tables only, whose changes SaveSlot does not record. A change of the tables gives a new `etag` also where the results are the same.
  
  For a page that embeds `@fluxvita/saveslot-ui`: in the exported type `UiStrings`, `tablesChanged` is new.
- 09b9d8e: A `goals` block of an Artifact can show a value that is to come down to a target, such as a weight or a debt: `polarity_column` takes `down_to` for such a row, and the new optional `start_column` gives the value when the goal was set. The row says how much is left ("0.7 kg to go") or "Reached", and with a start its bar shows how much of the way is done. Before, a weight goal could only be written as `down_good`, which means a ceiling: it showed a full bar and "Over 101%" until the goal was reached. A page that has a goal written that way stays as it is until its query says `down_to`; the page cannot tell which of the two was meant.
  
  What changes on saved pages:
  
  - A ceiling that is passed says by how much ("Over by ¥65"), not as a share of the ceiling ("Over 119%"). With a ceiling of 0 it now says so too; before, it said nothing.
  - A row whose progress cannot be computed (no current value, no target, a target of 0) has no bar. It had an empty one, which reads as no progress yet.
  
  For a page that embeds `@fluxvita/saveslot-ui`: upgrade the package before a page uses `down_to`. An older one draws such a row as a share of the target. In the exported type `UiStrings`, `goalOver` takes the amount as text instead of a number of percent, and `goalLeft`, `goalReached` and `percentagePoints` are new.
- 35b88ce: In server mode, an Artifact can be shared in the web viewer. Its menu has "Sharing": what the other account would see, the invitations and the shares, each with what can be done about it. Inviting, confirming and resuming are asked for there and confirmed outside the page. A line above the Artifact says when a share is paused, was ended by a restore, or waits for you, and the dialog that deletes the Artifact says with how many accounts it is shared.
  
  "Shared with me", from the list of Artifacts, shows what others share with you. It checks every five minutes while it is in front, and takes away at once what you can no longer see.
  
  `shared.evaluate` also gives `from`, the name the person who shares gave themselves. The web components take the evaluation of a shared Artifact as well as your own.
- 0447033: The instants in an Artifact's blocks, and in the records, history and pending items of the web viewer, are now shown in the time zone of the slot the data is in. Before, a block showed them in the time zone of the reader's device, so the same Artifact read differently on two devices, and a time line could put an entry on another day than the one the data counts it in. When the two time zones are not the same, a line before the content names both. Dates are not converted, as before, and what is not the slot's content (when an item was opened, a deadline, when a source was recorded, the moment of the evaluation) stays in the device's time zone; a deadline then names it.
  
  A value whose text names its time zone (`2026-12-12T11:10:00+01:00[Europe/Paris]`, as the service gives a `zoned_datetime` field) was shown with the hour of the time zone it was written in. It is now converted like any other.
  
  For a page that embeds `@fluxvita/saveslot-ui`: the time zone is the `timezone` of the evaluation it passes. An evaluation without one, from an earlier version of the service, is shown in the device's time zone, as before.

### Patch Changes

- Updated dependencies [a9dc705]
- Updated dependencies [c69036f]
- Updated dependencies [8d6fa48]
- Updated dependencies [63901b8]
- Updated dependencies [f54a3f8]
- Updated dependencies [4d9ff4a]
- Updated dependencies [47398bd]
- Updated dependencies [3073c91]
- Updated dependencies [70a5997]
- Updated dependencies [f3f59ef]
- Updated dependencies [09b9d8e]
- Updated dependencies [e152382]
- Updated dependencies [3a0f5ae]
- Updated dependencies [c3b94f3]
- Updated dependencies [7038233]
- Updated dependencies [0e028f4]
- Updated dependencies [b12c717]
- Updated dependencies [5c7b1d3]
- Updated dependencies [4dab32a]
- Updated dependencies [2492a01]
- Updated dependencies [fb3f694]
- Updated dependencies [28947e6]
- Updated dependencies [487afce]
- Updated dependencies [35b88ce]
- Updated dependencies [3f29ca1]
- Updated dependencies [e745430]
- Updated dependencies [c3b8823]
- Updated dependencies [351ed97]
  - @fluxvita/saveslot-artifact@0.7.0
  - @fluxvita/saveslot-contract@0.7.0

## 0.7.0-rc.1

### Patch Changes

- Updated dependencies [e152382]
- Updated dependencies [28947e6]
- Updated dependencies [e745430]
- Updated dependencies [351ed97]
  - @fluxvita/saveslot-contract@0.7.0-rc.1
  - @fluxvita/saveslot-artifact@0.7.0-rc.1

## 0.7.0-rc.0

### Minor Changes

- a9dc705: In an Artifact's table, a `text` cell that `tone_column` colors is now shown as a tag, with a dot before it, the way an enum value is. It was bold text in that color. So a state the query words with `CASE` ("Overdue") looks like one read from an enum field. This changes saved pages, and pages of others that use `@fluxvita/saveslot-ui`. The same as before: a cell without a tone, an empty cell, a cell of any other type, and the first column when `bar_column` draws a bar behind it. A tag too long for its cell now ends in an ellipsis.
  
  The writing guidance an agent reads (`artifact_blocks`) changes where following it made a page worse: the width of a calendar goes by its number of weeks; the first N rows are asked for with `LIMIT` in the SQL, not with `max_rows`, which marks the block as showing only a part; `tone_column` takes `good`, `warn` and `bad` only, and color is not to be the only sign of a state. New in it: how to put numbers from several sources in one `stats`, and what a funnel counts.
- e470589: Small corrections to how the blocks of an Artifact are shown. Saved pages change without a change to them:
  
  - `calendar`: the first and the last date are written above it, and on a narrow screen a side with more weeks out of sight fades. Where the reader scrolled it stays when the width of the screen changes; it went back to the latest week.
  - `insight`: the text folds after 11 lines, not 2, in a block that is not a whole row wide, and after 5 on a phone.
  - `stats`: each item has its label, value and foot from top to bottom, whether it has a foot or not, and the values of a row are level. In a block of width `third` the second row starts where the first does.
  - `chart` of kind `line` or `area`: when no series has two points with a value, the points are listed with their values and the reference band, under them "Not enough data for a trend". Before, it was an almost empty chart.
  - `chart` of kind `area`: the fill is darker, so that it is told from a line chart.
  
  For a page that embeds `@fluxvita/saveslot-ui`: in the exported type `UiStrings`, `chartTooFew` and `chartBand` are new. The class names `is-plain`, `has-foot` and `ss-kpi-inner` are gone.
- 0764f51: A chart of an Artifact whose horizontal axis is a date or an instant places the values by their real distance, so that a gap in the records can be seen. Before, `line`, `area`, `bar` and `stacked_bar` gave each row the same step, whether a day or a month lay between two of them.
  
  What changes on saved pages, without a change to them:
  
  - Dates that are not evenly spaced are no longer drawn so. Bars over dates are as wide as the smallest distance allows. Where they would be too thin to see, or two rows have the same date, they are evenly spaced as before, and a note below the chart says why. This is judged at the width the chart has, so it can differ between a phone and a wide screen. Bars over instants stay evenly spaced.
  - A chart over time runs from the earliest to the latest, also when its query sorts the other way.
  - A row without a date is not drawn, and a note says how many there are. When no row has one, the chart shows "No record yet".
  - On an axis of instants the ticks are at midnights or whole hours in the slot's time zone, in a `scatter` too.
  - A line over time with more than 60 rows shows its highlighted points, and those with no line on either side.
  - The name of a reference band (`band`) is above the chart, beside a small swatch of its color, no longer in the chart, where it could cover a value. This is so for every chart, over time or not.
  - Where several rows of a line have the same time, hovering lists each of them.
  
  For a page that embeds `@fluxvita/saveslot-ui`: in the exported type `UiStrings`, `chartUndatedRows` and `chartEvenBars` are new.
- 70a5997: An Artifact says when the tables it uses last changed, beside the time it was queried: "Tables used last changed Dec 26, 21:04". The evaluation (`ArtifactEvaluation`) carries it as `tables_changed_at`. It is optional: absent when the Artifact reads linked tables only, whose changes SaveSlot does not record. A change of the tables gives a new `etag` also where the results are the same.
  
  For a page that embeds `@fluxvita/saveslot-ui`: in the exported type `UiStrings`, `tablesChanged` is new.
- 09b9d8e: A `goals` block of an Artifact can show a value that is to come down to a target, such as a weight or a debt: `polarity_column` takes `down_to` for such a row, and the new optional `start_column` gives the value when the goal was set. The row says how much is left ("0.7 kg to go") or "Reached", and with a start its bar shows how much of the way is done. Before, a weight goal could only be written as `down_good`, which means a ceiling: it showed a full bar and "Over 101%" until the goal was reached. A page that has a goal written that way stays as it is until its query says `down_to`; the page cannot tell which of the two was meant.
  
  What changes on saved pages:
  
  - A ceiling that is passed says by how much ("Over by ¥65"), not as a share of the ceiling ("Over 119%"). With a ceiling of 0 it now says so too; before, it said nothing.
  - A row whose progress cannot be computed (no current value, no target, a target of 0) has no bar. It had an empty one, which reads as no progress yet.
  
  For a page that embeds `@fluxvita/saveslot-ui`: upgrade the package before a page uses `down_to`. An older one draws such a row as a share of the target. In the exported type `UiStrings`, `goalOver` takes the amount as text instead of a number of percent, and `goalLeft`, `goalReached` and `percentagePoints` are new.
- 35b88ce: In server mode, an Artifact can be shared in the web viewer. Its menu has "Sharing": what the other account would see, the invitations and the shares, each with what can be done about it. Inviting, confirming and resuming are asked for there and confirmed outside the page. A line above the Artifact says when a share is paused, was ended by a restore, or waits for you, and the dialog that deletes the Artifact says with how many accounts it is shared.
  
  "Shared with me", from the list of Artifacts, shows what others share with you. It checks every five minutes while it is in front, and takes away at once what you can no longer see.
  
  `shared.evaluate` also gives `from`, the name the person who shares gave themselves. The web components take the evaluation of a shared Artifact as well as your own.
- 0447033: The instants in an Artifact's blocks, and in the records, history and pending items of the web viewer, are now shown in the time zone of the slot the data is in. Before, a block showed them in the time zone of the reader's device, so the same Artifact read differently on two devices, and a time line could put an entry on another day than the one the data counts it in. When the two time zones are not the same, a line before the content names both. Dates are not converted, as before, and what is not the slot's content (when an item was opened, a deadline, when a source was recorded, the moment of the evaluation) stays in the device's time zone; a deadline then names it.
  
  A value whose text names its time zone (`2026-12-12T11:10:00+01:00[Europe/Paris]`, as the service gives a `zoned_datetime` field) was shown with the hour of the time zone it was written in. It is now converted like any other.
  
  For a page that embeds `@fluxvita/saveslot-ui`: the time zone is the `timezone` of the evaluation it passes. An evaluation without one, from an earlier version of the service, is shown in the device's time zone, as before.

### Patch Changes

- Updated dependencies [a9dc705]
- Updated dependencies [c69036f]
- Updated dependencies [8d6fa48]
- Updated dependencies [63901b8]
- Updated dependencies [f54a3f8]
- Updated dependencies [4d9ff4a]
- Updated dependencies [47398bd]
- Updated dependencies [3073c91]
- Updated dependencies [70a5997]
- Updated dependencies [f3f59ef]
- Updated dependencies [09b9d8e]
- Updated dependencies [3a0f5ae]
- Updated dependencies [c3b94f3]
- Updated dependencies [7038233]
- Updated dependencies [0e028f4]
- Updated dependencies [b12c717]
- Updated dependencies [5c7b1d3]
- Updated dependencies [4dab32a]
- Updated dependencies [2492a01]
- Updated dependencies [fb3f694]
- Updated dependencies [487afce]
- Updated dependencies [35b88ce]
- Updated dependencies [3f29ca1]
- Updated dependencies [c3b8823]
  - @fluxvita/saveslot-artifact@0.7.0-rc.0
  - @fluxvita/saveslot-contract@0.7.0-rc.0

## 0.6.2

### Patch Changes

- 634ffde: A time read from a `zoned_datetime` field is shown as a time in an Artifact's tables, cards, lists, timelines, boards and texts: in the time zone of the reader's device, with its year (`Dec 18, 2026, 14:59`). Before, these blocks showed its UTC text (`2026-12-18T06:59:04.000Z`), which reads as the local time. Hovering over it in a table or on a board gives it to the second, with the time zone. Dates are calendar days and do not change with the reader. The query's result is unchanged: the column's type is still `unknown`, and the zone the value was written with is not in it.
- 66d6885: A table cell of an Artifact is drawn in the color of its tone again: with `tone_column`, `good`, `warn` and `bad` only made the text bold. The block catalog and the JSON Schema of the table block now name the three values.
  
  The time at the head of an Artifact page reads "Queried …" instead of "Data as of …". It is when the queries ran; the data may have been written long before.
- 8b12372: Deleting sources and cancelling some of those deletions now gives the same state whatever order it was done in. Before, where a conflict had been settled by taking a candidate that partly repeated the value already there, the order could change which write a day was recorded as coming from, and later writes to that row could be refused with an internal error.
  
  Where the value chosen in a conflict reaches further once a source is deleted, over a value somebody gave there later or over days somebody revoked, the preview and the receipt now list each such stretch with the value before (`null` for revoked days) and after (`now_overridden`), on the command line, over MCP and in the viewer. A deletion that put a pending write in effect could be impossible to cancel only because the sources of that write came out in another order; it can be cancelled now.
  
  **When upgrading:** a deletion confirmed before the upgrade and still pending can make such a row wait. A write to it, or another deletion that touches it, is refused with `pending_deletion_target`, which names the deletion and says when it is due. Nothing has to be done: the row takes writes again once the deletion is carried out, at most 24 hours after it was confirmed, or once it is cancelled. Other rows are not affected. After a backup from before the upgrade is restored, a deletion the restore confirms again has seven days from then.
- Updated dependencies [0143fdd]
- Updated dependencies [c36def6]
- Updated dependencies [38ffdd4]
- Updated dependencies [cf3c191]
- Updated dependencies [acd8637]
- Updated dependencies [14f3d80]
- Updated dependencies [05a8a00]
- Updated dependencies [a360904]
- Updated dependencies [b5d8bb4]
- Updated dependencies [9d02edb]
- Updated dependencies [96cc9e8]
- Updated dependencies [66d6885]
- Updated dependencies [8b12372]
- Updated dependencies [f4d3e52]
  - @fluxvita/saveslot-contract@0.6.2
  - @fluxvita/saveslot-artifact@0.6.2

## 0.6.1

### Patch Changes

- 7fe8338: The data marks under an Artifact's block now open the pending items behind them. In the web viewer, each item ID in the line is a button to that item's page; before, it was text only. `ArtifactView` and `ArtifactBlocks` have a new optional event for it, `onOpenPendingItem`, with the item's ID; a host that does not take it sees the IDs as text, as before.
- 4f6739a: The parameter bar no longer offers a date range preset it does not know (one a newer service saved) as an option with no text. When such a preset is the range shown, the list gives its dates.
- ba994e8: A chart whose file does not load (a connection cut, or a page still open after an upgrade) says so in its own card. Before, the whole page went blank, the host page included when it had no error boundary of its own.
- 42c4605: A block that reads a linked table has one more line below it when the evaluation carries `linked`: the table, the range that was read (named as the default window when the read gave no range), and how many parts the provider left out. A host page passes nothing new.
- Updated dependencies [7050288]
- Updated dependencies [ed52aa9]
- Updated dependencies [8386bf3]
- Updated dependencies [dccbcf8]
- Updated dependencies [e9f8394]
- Updated dependencies [aa664cd]
- Updated dependencies [10cc08d]
- Updated dependencies [20754c5]
- Updated dependencies [01e91ba]
  - @fluxvita/saveslot-contract@0.6.1
  - @fluxvita/saveslot-artifact@0.6.1

## 0.6.0

### Minor Changes

- 596507a: The theme's custom properties are renamed from `--ss-*` to `--ssui-*`, so a host page's own properties of the old names (a console's `--ss-row` or `--ss-ink`) and the components' no longer override each other. A host that overrides the theme renames its overrides the same way (`--ss-ink` becomes `--ssui-ink`). The types the components' properties take (`ArtifactEvaluation`, `ParamValue`, `ParamDecl`, `ArtifactPatchOp`) are exported from the package's root entry.
- 5c697e1: `@fluxvita/saveslot-ui`, the Artifact components the web viewer renders with, is published, in the fixed group at saveslot's version, so a deployer's console can render Artifacts with the same components. It ships ESM only, with its declarations and `styles.css`; React and react-dom are peer dependencies, and ECharts is a dependency at the exact version the browser tests ran on. Unlike the other packages besides `@fluxvita/saveslot`, it is not internal: its components' properties and events may change with the fixed group's minor versions before 1.0, written in a changeset, and follow semantic versioning from 1.0.

### Patch Changes

- e5462c8: Artifact tables now freeze the first column only when the table scrolls horizontally, using opaque `--ssui-bg` and `--ssui-row-hover` surfaces with a subtle edge divider so scrolled columns never bleed through on desktop or mobile. The stage width (`--ssui-stage-max`) also widens responsively to `min(1360px, 92vw)` on desktop viewports while keeping prose blocks within a comfortable reading line width (`76ch`).
- Updated dependencies [2b37113]
- Updated dependencies [36bb91e]
- Updated dependencies [0824d6e]
- Updated dependencies [dc991f3]
- Updated dependencies [765d384]
- Updated dependencies [6a451c6]
- Updated dependencies [4a2fe2f]
- Updated dependencies [ba96502]
- Updated dependencies [36156ed]
- Updated dependencies [3473ff6]
- Updated dependencies [4a6bd37]
- Updated dependencies [3d896d8]
- Updated dependencies [485a7ba]
- Updated dependencies [3fcf2c6]
- Updated dependencies [8027344]
- Updated dependencies [1398447]
- Updated dependencies [49a981c]
- Updated dependencies [64923e3]
- Updated dependencies [7af4cf7]
- Updated dependencies [743f942]
- Updated dependencies [ea77697]
- Updated dependencies [9c83dae]
- Updated dependencies [2dc58f9]
- Updated dependencies [6a3285d]
- Updated dependencies [1390a00]
- Updated dependencies [2471c46]
- Updated dependencies [d528f56]
- Updated dependencies [c74ea3d]
- Updated dependencies [15d3c43]
  - @fluxvita/saveslot-contract@0.6.0
  - @fluxvita/saveslot-artifact@0.6.0

## 0.6.0-rc.0

### Minor Changes

- 5c697e1: `@fluxvita/saveslot-ui`, the Artifact components the web viewer renders with, is published, in the fixed group at saveslot's version, so a deployer's console can render Artifacts with the same components. It ships ESM only, with its declarations and `styles.css`; React and react-dom are peer dependencies, and ECharts is a dependency at the exact version the browser tests ran on. Unlike the other packages besides `@fluxvita/saveslot`, it is not internal: its components' properties and events may change with the fixed group's minor versions before 1.0, written in a changeset, and follow semantic versioning from 1.0.

### Patch Changes

- e5462c8: Artifact tables now freeze the first column only when the table scrolls horizontally, using opaque `--ss-bg` and `--ss-row-hover` surfaces with a subtle edge divider so scrolled columns never bleed through on desktop or mobile. The stage width (`--ss-stage-max`) also widens responsively to `min(1360px, 92vw)` on desktop viewports while keeping prose blocks within a comfortable reading line width (`76ch`).
- Updated dependencies [2b37113]
- Updated dependencies [36bb91e]
- Updated dependencies [0824d6e]
- Updated dependencies [dc991f3]
- Updated dependencies [765d384]
- Updated dependencies [6a451c6]
- Updated dependencies [4a2fe2f]
- Updated dependencies [ba96502]
- Updated dependencies [36156ed]
- Updated dependencies [3473ff6]
- Updated dependencies [4a6bd37]
- Updated dependencies [3d896d8]
- Updated dependencies [485a7ba]
- Updated dependencies [3fcf2c6]
- Updated dependencies [8027344]
- Updated dependencies [1398447]
- Updated dependencies [49a981c]
- Updated dependencies [64923e3]
- Updated dependencies [7af4cf7]
- Updated dependencies [743f942]
- Updated dependencies [ea77697]
- Updated dependencies [9c83dae]
- Updated dependencies [2dc58f9]
- Updated dependencies [6a3285d]
- Updated dependencies [1390a00]
- Updated dependencies [2471c46]
- Updated dependencies [d528f56]
- Updated dependencies [c74ea3d]
- Updated dependencies [15d3c43]
  - @fluxvita/saveslot-contract@0.6.0-rc.0
  - @fluxvita/saveslot-artifact@0.6.0-rc.0
