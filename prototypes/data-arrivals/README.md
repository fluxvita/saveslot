# Prototype: new data arriving on an open page

For #2084. A page to try and code to read, not a part of the product: this branch is not merged, and is deleted once the feature is built. The look is open; what is here is the logic. All data is made up, and the page's own text is in Chinese.

## To open it

Open `demo.html` in a browser; nothing has to be built or served. The buttons at the top bring new data, and so do the keys 1 to 5: a row more, a cell changed, a row less, four results within 0.2 s, and the same result again. The others stand for a page in the background, for reduced motion and for the dark theme.

- `arrival.js`: what does not know the page's data, and can be taken over.
- `arrival.css`: the marks. Their color is one value, `--arr-tint`, so that a style can set it (#1700).
- `demo.js`: how a number, a line and a table use the two. The line is SVG drawn by hand, for the demo only.
- `tokens.css`: a copy of `packages/ui/src/styles/tokens.css`.

## The rules, and where they are

| Rule | Code |
|---|---|
| Shown and marked only when the page is looked at; results close together are one; none begins while another moves | `createGate` |
| Compared with what is on the screen, not with the result before: what changed and changed back is no change | `createGate` hands over the latest only, each block compares |
| The rows of a table have no ID, and still a changed cell is found | `matchRows`: equal rows first, then those in the same order with half of their cells in common |
| The text is the new number from the first moment. The old characters are drawn and are no text: they are not copied, found or read aloud | `swapText` |
| Nothing jumps where the person is | `wouldMove`, `anchors`: a row that would move or remove that place waits, while cells change at once |
| A screen reader is told once | `show` in `demo.js`: one sentence for the whole arrival |

## Choices that can be changed

- While rows wait, a button beside the table's title says how many, and shows them at once. It is needed because the total above is the new one already.
- Waiting ends. A pointer that has been still for 5 s no longer counts, and the focus counts for 30 s after the last key or click on the page. Both are in `AT_IT`.
- Results within 0.25 s are shown as one. More than 12 rows coming or going at once are not played one by one: the table is replaced and marked.
- With reduced motion, a row that went leaves nothing to see, so the title says how many went, for 4 s.

## When it is built

- A browser sends pointer events when the page moves under a pointer that is still. Whether it moved is judged by its place on the screen; without that, waiting never ends.
- The rows' keys are made of their content today (`contentKeys`), so a changed cell is another row to React. `matchRows` has to come first.
- Only for data that arrives by itself. Opening the page or choosing a parameter shows the result without marks.
- A `tr` cannot have its height animated: each cell has a box inside.
- The charts are ECharts. Its own update animation should do for the shape, and the ring around a new point would be drawn apart; this was not tried.

## Not covered

- Tried in Chromium only: not in Safari or Firefox, on a phone, or with a screen reader.
- Not shown: rows folded behind "Show more", a table that scrolls sideways, and a long press on a touch screen.
