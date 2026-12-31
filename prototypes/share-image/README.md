# Prototype: an Artifact as a picture, and its preview

For #2085. A page to try and code to read, not a part of the product: this branch is not merged, and is deleted once the feature is built. The look is open. All data is made up, and the page's own text is in Chinese.

## To open it

Check the branch out and open `demo.html` in a browser; nothing has to be built or served. It uses the viewer's own style sheets from `packages/`, so it has to stay in the repository. The dark bar at the top is the demo's: what the page has, whether it is public, and the viewer's theme.

- `picture.js`: the drawing. It gets numbers and charts, knows nothing of the page, and can be taken over.
- `demo.js`: the preview: what is chosen, the places over the picture, saving and copying.
- `preview.css`: only what the viewer has no class for. The segmented choice looks like the tabs of today; there is no such component yet.
- `demo-code.js`: the modules of one QR code, of a made-up address. An encoder is still to be chosen.

## The rules, and where they are

| Rule | Code |
|---|---|
| A layout the page has no data for is not offered; where one is left, there is no choice of layout | `layoutsFor`, `begin` |
| The page picks first: the overview where it has three numbers and two charts, else the large number, with its first blocks | `begin` |
| Each number or chart on the picture can be another one of the page. A place with nothing else to hold is no button | `placeSlots`, `choose` |
| One that is on the picture already changes places, so nothing is there twice | `put` |
| A choice stays when the layout, the shape or the colors change | one order of ids for all layouts |
| What is saved and copied is the canvas of the preview. The signs that something can be changed are elements over it and are never in the picture | `placeSlots`, `png` |
| Against last year, the number is made from the line's own points, so the two cannot disagree | `drawPicture`, layout `compare` |
| A page that is not public has no code | `draw` |

## Choices that can be changed

- The list of what a place can hold takes the place of the settings beside the picture, and on a phone is below it. The picture stays in sight, and each choice is on it at once. Escape or the button goes back, with the focus on the place.
- 1080 × 1440 and 1600 × 1000 pixels. The strip at the foot is 208 high because of the code: an address with a token makes 37 modules a side, and with fewer than 4 pixels for each it was not read from a picture made smaller.
- A long title takes two lines (three in landscape beside the numbers) and is then cut; names are cut in one line; a large number is made smaller until it fits.
- A ranked chart has six rows at the most and says how many more there are. A line does not begin at zero, so its lowest and highest are named at the side.

## When it is built

- The charts are drawn here by hand on the canvas, to try the layouts. The page's charts are ECharts: whether the picture takes them from there or draws its own is open. Those of the page have labels for a wide block, which are too small in a picture.
- The kinds here are bars, a line and ranked bars, each with one series. Several series, stacks and the other kinds need a drawing or have to be left out of the list.
- `drawPicture` gives where every text is (`texts`), so that a test can check that none covers another.
- Text is drawn with the system's fonts, so a picture is not the same to the pixel on two systems.
- Only the owner can make a picture for now; the demo has no other person in it.
- The places over the numbers have to be at least 44 pixels high on a phone; here they are 32. The whole of a number, with its name and unit, can be the place, not only the sign.
- The sign lies over the end of a name that is long. Look at the page with long names (in the demo's first menu) at the width of a phone again.

## Checked, and not

In Chromium: every layout, shape, number and chart of the four sets of data, 2,314 pictures, with no text over another or outside; the code read back from the twelve pictures made 45% as large; saving and copying; the sizes 1000 × 800 and 390 × 780.

Not tried: Safari and Firefox, a real phone (nor its camera on the code), the share sheet, a screen reader, and the interface in English.
