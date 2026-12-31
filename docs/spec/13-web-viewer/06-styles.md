# SaveSlot · Web viewer · 06 Styles

English · [简体中文](../../zh-CN/spec/13-web-viewer/06-styles.md)

A **style** is one look for the content of an Artifact: its colours, shapes and type. The person viewing it switches between styles. The project itself brings only the default one; others are contributed. **Light and dark** (`theme`) is a separate matter: every style has a light and a dark version, and the two are switched on their own, as before.

- **A style is not in the Spec.** An Agent does not know which one the viewer chose and cannot set it; switching makes no revision.
- **A style changes the look only**: not the structure, texts, order or data of the blocks, and it loads nothing from outside.
- **Where it applies**: the parameter bar and the blocks of an Artifact. Not the viewer's navigation, lists or layout editor, and not the host page's own parts.

## 1. `style.json`

A style is one `style.json`, holding declarative values only. It has no stylesheet, script, image or address, so whoever wrote it, it cannot change the structure, hide data or bring in anything from outside.

```json
{
  "format": 1,
  "id": "plain-square",
  "name": { "en": "Plain square", "zh-CN": "方正" },
  "light": { "surface": { "page": "#FFFFFF", "card": "#FFFFFF" }, "…": {} },
  "dark": { "surface": { "page": "#0A0A0A", "card": "#111111" }, "…": {} },
  "shape": { "radius": { "card": 0 }, "border": { "card": 2 } },
  "type": { "title": { "family": "serif", "weight": 700 } }
}
```

The example leaves out most keys. `id` is 1 to 32 lower-case letters, digits and `-`, starting with a letter; `default` is kept for the default look. `name` has at least `en`, each at most 24 characters; it is shown in the language of the interface, in `en` where that one is missing.

**Colours**, one set each in `light` and `dark`, all of them required unless marked optional:

| Group | Keys |
|---|---|
| `surface` | `page`, `card`, `inner` (a secondary surface in a card), `row`, `row_hover`, `well` (tracks and empty slots); `dot`: the colour of the dot pattern, required when `pattern` is `dot-grain`, otherwise optional |
| `text` | `strong`, `normal`, `soft`, `faint` |
| `line` | `soft`, `normal`, `strong`; `border` (the colour of `shape.border` and of the outline of bars) and `rule` (the lines under titles and table headers), both optional, `line.normal` standing in for each |
| `accent` | `main`, `soft` |
| `state` | `good`, `bad`, `warn`, `flat`, each with `text`, `back`, `lamp` |
| `chart` | `series` (6), `primary` (for a single series), `highlight`, `other`, `band` |
| `calendar` | 4 levels, from weak to strong |
| `stat_cards` | Optional; 1 to 4 backgrounds that the stat cards take in turn |
| `stat_edge` | Optional; 1 to 4 colours that the top edges of the stat cards take in turn, `accent.main` standing in |
| `shadow` | The colour of shadows |

A colour is written `#RRGGBB` or `#RRGGBBAA` only. `surface` (except `well` and `dot`), `text`, `stat_cards`, `accent.main`, the `series`, `primary` and `highlight` of `chart` and the `text` of `state` cannot be transparent: over different backgrounds their contrast would not be certain.

**Text takes its colour from three places only**: the four of `text`, the `text` of `state`, and black or white on a filled colour. The colours of `accent` and `chart` are not used for text, nor for text that can be clicked: they are checked as graphics only, and could be unreadable as text.

**Text on a filled colour** (a button on `accent.main`, the text in a bar of a `series` colour) has no key: the components take pure black or pure white, whichever has the higher contrast. On any opaque colour one of the two is at least 4.5, so it cannot be filled in wrongly.

**Shapes**, shared by light and dark, optional:

| Key | Values |
|---|---|
| `radius` | `card`, `inner`, `control`, `bar`, `tag`, `cell`, each 0 to 24 pixels or `"full"` |
| `border` | `card`, `inner`, `control`, `bar`, `tag`, each 0 to 3 pixels. The border of a `tag` has the colour of the tag's own text |
| `rule` | `title` (the line under the title of a block or a section), `table_head` (the line under a table's header), each 0 to 3 pixels |
| `dash` | `divider` (the lines between table rows, list rows and stats, and the grid lines of charts), `control`, `tag` (the borders of these two), each `solid` or `dashed` |
| `stat_edge` | 0 to 4 pixels: the width of the top edge of stat cards; 0 draws none |
| `pattern` | `none`, `dot-grain`: fine dots on the page surface |
| `shadow` | `{ "kind": "none" }`; `{ "kind": "soft", "size": 1 to 24 }`; `{ "kind": "offset", "size": 1 to 8 }` (a hard shadow, not blurred, offset to the lower right) |
| `bar_height` | 4 to 14 pixels: the bars of progress and of funnels |
| `chart` | `line`: `smooth`, `straight`; `legend`, the icon of the legend: `circle`, `rect`, `round_rect`; `axis`, a boolean: whether the line of a category or time axis is drawn; `bar_outline`, 0 to 2 pixels: the outline of bars |

The pixels of lines and borders may end in .5.

- **Dashes that mean something do not follow the style**: a day without data in a calendar, an empty bar of a funnel and the reference band of a chart are dashed in every style. `dash` does not reach them.
- **The dot pattern is drawn on the page surface only**, by the components' root element; the backgrounds of cards, tables and charts cover it. The components set the size and the spacing of the dots; a style gives the colour only, and how faint it is with the colour's transparency.
- **A bar that is too thin has no outline**: none is drawn where the bar is less than 4 times as wide as the outline, as mostly the outline would be seen and not the bar's colour.

**Type**, shared by light and dark, optional:

| Key | Values |
|---|---|
| `family` of `title`, `number`, `text` | `sans`, `serif`, `mono`: the system's fonts of that class; no font file is loaded |
| `weight` of `title`, `number` | Whole hundreds from 400 to 900 |
| `spacing` of `title`, `number` | -0.05 to 0.1, in units of the font size |
| `case` of `title` | `none`, `upper`; `italic` is a boolean. For titles only, never for a value or a unit: "mg" and "Mg" are different things |
| `scale` of `title`, `number`, `text` | A multiple of the default size: 0.85 to 1.25 for `title` and `number`, 0.95 to 1.05 for `text`. Small text follows `text` at a fixed ratio |

Digits have equal widths whatever the class, so that columns of numbers line up.

Only the class of a font is promised, not its shapes: Chinese in a serif or a monospaced font falls back to different fonts on different systems, and some have none.

- **Charts take theirs from here too.** A chart is drawn on a canvas and cannot read a stylesheet; the components derive its colours and fonts from the same style and keep no second copy.
- **An unknown key, a value out of range, a missing colour** each make the file invalid, and the whole style is not used (§2).

**New keys and older files**: a file whose `format` is 1 is read this way for good. Adding a key raises `format` by one; a file carries **the lowest number that has all its keys**, so one that uses nothing new keeps the older number and older components read it. A colour added later is optional, and its definition names the older key **of the same style** that stands in for it: a colour of the default look could be unreadable on another background. A shape or a type key added later falls back on the default look. A file with a higher `format` than the components know is not used, and the reason is "newer format", apart from an invalid file: the way out is to upgrade the components.

## 2. Where styles come from, and how they are used

| Source | Who reviews it |
|---|---|
| Accepted into this repository, released with the component package | A pull request, by §3 |
| Passed to the components by a host page at run time, in the same format | The host itself |

- **The components** take one style: the `id` of an accepted one, or the content of a `style.json`. A part offered to hosts lists the styles to choose from and emits an event when one is chosen; the components do not store the choice.
- **It is checked at run time too.** When what was passed is invalid, or no style has the `id`, the default look is used as a whole, never half of each, and the host's overridden custom properties apply as they do with it. An event carries the key and a reason code, not the value; it is sent once for each style passed, not on every render.
- **When what is passed has the `id` of an accepted style**, the content passed is used.
- **Contrast**: a style whose contrast is too low (§3) is still shown, with a warning in the event only: the host answers for its own page.
- **With custom properties a host overrides**: while the default look is chosen, a host can override the properties the package's documentation lists, as before. Once another style is chosen, all of it is used and the host's overrides do not apply: mixed, they could give colours that cannot be read. The style's values are set on the components' own root element, so an override on any element around it does not win; a test with a host's override on an outer element holds this.
- **The viewer** keeps the choice in the browser, for all Artifacts, as it does light and dark. The switch is in the Artifact's header, and is not shown while there is only one style. When the chosen one is no longer there, the default look is shown.
- **What others see** is their own choice, not that of whoever made or shared the Artifact.

## 3. What an accepted style has to pass

One command checks a style. A contributor runs it locally, and CI runs the same one. Colour difference is CIEDE2000; colour vision deficiencies are simulated with the matrices of Machado et al. (2009), for protanopia, deuteranopia and tritanopia at full severity. The default look goes through the same table: nothing refused, warnings allowed.

| What is checked | When it fails |
|---|---|
| `style.json` is valid | Refused |
| **Contrast of text**: the four of `text` and the `text` of `state`, on every background they can be on, at least 4.5 in light and in dark | Refused |
| **Dot pattern**: with `pattern` at `dot-grain`, `dot` laid over `page` counts as one more background; text and graphics drawn directly on the page surface have to meet what their own row asks, against `page` and against it | As in their own row |
| **Contrast of graphics**: the `series`, `primary` and `highlight` of `chart` and the `lamp` of `state` against `card`; `primary` at the weakest step of a ranking's bars (34%) | Below 2 refused; below 3 a warning, decided by the reviewer from the preview |
| **States can be told apart**: the colour difference between each two of `good`, `bad` and `warn`, for `text` and for `lamp` | Below 10 refused; below 5 with a deficiency simulated, a warning. The blocks never show a state by colour alone; this guards against misreading |
| **Charts and calendars can be told apart**: any two of `series`; neighbouring levels of `calendar`, laid over `card` | `series` below 10 and `calendar` below 5, a warning; neighbours in `series` below 10 with a deficiency simulated, a warning |
| **The content fits**: compared with the default look drawing the same data, at both widths there is no additional horizontal scrolling and no additional text cut, and no blocks overlap | Refused. The components shorten long names on purpose, so what counts is what is additional |

- **Lines and borders are not checked for contrast**: `line` and `stat_edge` separate and decorate, and never carry a meaning alone.
- **Transparent colours** (such as the `back` of `state`) are laid over each opaque background they can be on, and the result is checked. **Text in charts** is drawn on a canvas, where the page cannot tell whether it is cut or lies over a shape; the reviewer looks at the preview.
- **Preview**: the same command draws every block in each of its states (with data, empty, failed, truncated, updating, not kept), in light and dark, 1440 and 390 pixels wide, with Chinese and with Chinese, English and digits mixed, on one page that names the system it was drawn on. The contributor adds it to the pull request, and the reviewer judges the look by it.
- **When the components change, every style is compared again**: a pull request that changes them draws each style before and after the change on the same machine and compares the two. No reference images are kept: fonts are rendered differently on different machines, and stored images would keep failing.
- **One that breaks and that nobody repairs** is taken out of the package, with a changeset. Whoever had chosen it sees the default look.

The mechanism itself is tested with a style that is not released: every optional key given, square corners, thick borders, dashes, the dot pattern, hard shadows, titles in a serif font, weight 900 and the largest scale, looked at 390 pixels wide. The components' own tests hold in addition that the default look renders the same with and without this style.
