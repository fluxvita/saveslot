# @fluxvita/saveslot-ui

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
