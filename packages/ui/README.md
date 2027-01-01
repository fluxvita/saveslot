# @fluxvita/saveslot-ui

The Artifact components of SaveSlot. The web viewer renders Artifacts with them, and so can a deployer's console.

- `ArtifactView`: the parameter bar with the data's time and its refresh, then the blocks; `ArtifactBlocks`, the blocks alone.
- `openedAtFirst` and `onOpenedChange`, optional, on `ArtifactBlocks`: the IDs of the blocks the person opened (all rows of a table, the whole of a text), for a host that shows the Artifact anew to have them open again.
- `onOpenPendingItem`, optional, on both: the ID of a pending item chosen in a block's data marks, for the host to open. Without it, the IDs are plain text.
- `ParamsBar` and `Freshness`, with `paramsShown` and `currentParams` (the parameters shown and their current values).
- `LayoutEditor`: the display part of a Spec only; it emits the `artifact.update` to send.
- `getStrings`, `buildEChartsTheme`, `isParamDecl`.
- The types their properties take, from the contract and the Spec: `ArtifactEvaluation`, `SharedEvaluation` (an Artifact another account shares), `ShownEvaluation` (either), `ParamValue`, `ParamDecl`, `ArtifactPatchOp`. A host imports them from the root entry; it need not depend on the packages they come from.
- Entry points besides the root: `./i18n` (texts and value formatting), `./chart-theme`, `./icons`, `./layout-patch` (the editor's JSON Patch builders), `./version` (`UI_VERSION`, the package's version), and `./styles.css`.

Their styles are in `@fluxvita/saveslot-ui/styles.css`: the theme's custom properties (`--ssui-*`), the blocks', and the controls'.

They take contract data (an Artifact's Spec and its evaluation) as properties and emit events. They do not fetch, hold no credential, have no router, and read or write no storage; the host fetches with its own credentials over `/v1`.

## What they guarantee a host page

Held by tests in a real browser (`src/guarantees.browser.test.ts`) and a check of the sources (`src/no-html.test.ts`):

- User content (anything a Spec, an evaluation or a record holds) never becomes HTML. It is shown as text, or set through the DOM in one of these attributes only: `title`, `aria-label`, `value`, `placeholder`. While a number changes, the digits and signs it had are in `data-old`, one character each. User content is never in `id`, `name`, `href`, `src`, `style` or any other attribute, and is never read as a link, Markdown or a URL.
- The components work under a content security policy with `script-src 'self'`, `style-src 'self'`, no `eval`, and Trusted Types required with no policy allowed, and cause no violation. Styles are set through the CSSOM only. There is no server-side rendering.
- They load only their own files, make no request, read or write no cookie, Web Storage or IndexedDB, send no message to another window, open no window and navigate nowhere.
- A `locale` they do not have gives English's texts, with no error.

The host keeps its side: it serves the page with such a policy, shows no data it gave the components through an HTML interface, and passes only contract data.

## Installing and versions

```sh
npm install @fluxvita/saveslot-ui react react-dom
```

React and react-dom (19.3.1 or later on the 19 line) are peer dependencies, at the version the host chooses; ECharts comes with the package, at the exact version its browser tests ran on, and is loaded only when a chart is drawn. ESM only. Import `@fluxvita/saveslot-ui/styles.css` once in the host page. A TypeScript host also installs `@types/react` and `@types/react-dom`, which the declarations refer to. `engines` names the Node versions SaveSlot itself runs on; a package manager set to enforce it refuses the package on another version.

The stylesheet also reaches the page around the components: it sets `color-scheme: light` on `:root` (`dark` where `data-theme` is `dark`), and a few of its classes have no prefix (`.num`, `.c-4`, `.c-6`, `.c-8`, `.c-12`, `.td-main`, `.td-null`, `.td-good`, `.td-warn`, `.td-bad`). A host with classes of these names keeps them apart.

The package is released with SaveSlot, at SaveSlot's version. Install the version of the service the page talks to, or a newer one: what a newer service saves or returns shows as a placeholder in older components, and the rest renders. The layout editor edits only when the components and the service are the same minor version, and is read-only otherwise; give it the service's version (`serviceVersion`), as `GET /ready` gives it. The components' properties and events may change with SaveSlot's minor versions before 1.0, as the changelog says; from 1.0 they follow semantic versioning.

## Theme

`theme` (`light` or `dark`) sets the charts' colours, which the custom properties do not change. The rest takes its colours from the nearest `data-theme` attribute, which the host sets to the same value on the page's root or on an element around the components; without one they are light. A host may override these custom properties, and only these, after importing the stylesheet:

- Text: `--ssui-ink`, `--ssui-ink-2`, `--ssui-ink-3`, `--ssui-ink-4`.
- Surfaces and lines: `--ssui-bg`, `--ssui-card`, `--ssui-row`, `--ssui-row-hover`, `--ssui-well`, `--ssui-glass`, `--ssui-glass-border`, `--ssui-line-1`, `--ssui-line-2`, `--ssui-line-3`, `--ssui-card-shadow`.
- Accents: `--ssui-blue`, `--ssui-blue-soft`, `--ssui-mint`, `--ssui-orange`, `--ssui-amber`, `--ssui-amber-ink`.
- What new data changed, tinted for a moment: `--ssui-arrival`.
- States: `--ssui-good`, `--ssui-good-bg`, `--ssui-bad`, `--ssui-bad-bg`, `--ssui-warn`, `--ssui-warn-bg`, `--ssui-flat`, `--ssui-lamp-ok`, `--ssui-lamp-warn`, `--ssui-lamp-bad`, `--ssui-lamp-unk`.
- Fonts and corners: `--ssui-sans`, `--ssui-mono`, `--ssui-radius-card`.

The stylesheet's other `--ssui-*` properties are the viewer's or the components' own and may change in any version.
